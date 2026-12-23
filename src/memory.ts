import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ContextCollect, ContextCollectResult, PluginScope, ToolCall } from "@tenonade/protocol/plugin-rpc";

type Entry = { id: string; content: string };

// 稳定映射避免大小写不敏感的文件系统、路径分隔符和超长 ID 互相干扰。原 ID 保留在 JSON 中。
function key(id: string) {
  return createHash("sha256").update(JSON.stringify(id)).digest("hex");
}

function read(file: string): Entry {
  const item = JSON.parse(readFileSync(file, "utf8"));
  if (typeof item.id !== "string" || typeof item.content !== "string") throw new Error("Invalid memory file");
  return item;
}

function location(dataDir: string, sessionId: string, scope: PluginScope, projectId?: string) {
  return scope.coordinator && projectId === undefined ? join(dataDir, "agents", key(sessionId))
    : join(dataDir, "projects", key(projectId ?? scope.projectId));
}

function files(dir: string) {
  return existsSync(dir) ? readdirSync(dir).filter(file => file.endsWith(".json")).map(file => join(dir, file)) : [];
}

// 更换上下文时带上会话默认范围内的记忆，最近改过的在前。内核按预算截取。
export function collect(dataDir: string, { sessionId, scope, maxTokens }: ContextCollect["params"]): ContextCollectResult {
  if (!scope) throw new Error("Missing memory scope");
  const all = files(location(dataDir, sessionId, scope)).map(file => ({ file, time: statSync(file).mtimeMs }))
    .sort((a, b) => b.time - a.time);
  const entries: string[] = [];
  // 每条至少占一个 token，四倍字符数之外的内容不可能放得下。
  for (let left = maxTokens * 4; left > 0 && entries.length < all.length;) {
    const { id, content } = read(all[entries.length].file);
    entries.push(`${id}: ${content}`);
    left -= content.length;
  }
  return { title: "Your memory", entries, omitted: all.length - entries.length, more: "Read the rest with memory_list or memory_search." };
}

export function memory(dataDir: string, { name, sessionId, scope, arguments: args }: ToolCall["params"]) {
  if (!scope) throw new Error("Missing memory scope");
  const { projectId, id, op, content, keyword } = args;
  if (projectId !== undefined && (typeof projectId !== "string" || !scope.projectIds.includes(projectId))) {
    throw new Error("Project outside memory scope");
  }
  const dir = location(dataDir, sessionId, scope, projectId);
  if (name === "memory_list" || name === "memory_search") {
    if (name === "memory_search" && (typeof keyword !== "string" || !keyword || /[\r\n]/.test(keyword))) {
      throw new Error("Expected a single-line keyword");
    }
    const entries = files(dir).map(read).sort((a, b) => a.id.localeCompare(b.id));
    if (typeof keyword !== "string") return entries;
    // grep -F 的逐行字面量匹配，不执行模型提供的命令、选项或正则。
    return entries.flatMap(({ id, content }) => {
      const lines = content.split(/\r?\n/).filter(line => line.includes(keyword));
      return lines.length ? [{ id, lines }] : [];
    });
  }
  if (scope.readOnly && op !== "read") throw new Error("Topics can only read memory. The main conversation updates it");
  if (name !== "memory_item" || typeof id !== "string" || !id.trim()) throw new Error("Expected a memory ID");
  const file = join(dir, key(id) + ".json");
  if (op === "create" && existsSync(file)) throw new Error("Memory already exists");
  if (op !== "create" && !existsSync(file)) throw new Error("Memory not found");
  if (op === "read" || op === "delete") {
    if (content !== undefined) throw new Error("Unexpected content");
    if (op === "read") return read(file);
    unlinkSync(file);
  } else {
    if ((op !== "create" && op !== "update") || typeof content !== "string" || !content) {
      throw new Error("Expected content for create or update");
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temp = join(dir, randomUUID() + ".tmp");
    writeFileSync(temp, JSON.stringify({ id, content }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    renameSync(temp, file);
  }
  return { id, op };
}
