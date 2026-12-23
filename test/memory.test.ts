import assert from "node:assert/strict";
import { globSync, mkdtempSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { decodePluginManifest } from "@tenonade/protocol/plugin-manifest";
import type { PluginToolArguments } from "@tenonade/protocol/plugin-rpc";
import { collect, memory } from "../src/memory.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "tenon-memory-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return (sessionId = "s", projectId = "p", coordinator = false, readOnly?: true) =>
    (name: string, args: PluginToolArguments = {}) =>
      memory(dir, { sessionId, name, arguments: args, projectRoot: "/unused",
        scope: { readOnly, projectId, coordinator, projectIds: coordinator ? ["p", "other"] : [projectId] } });
}

test("只有三项英文工具定义，操作都要求 ID，不注入提示", () => {
  const { contributes } = decodePluginManifest(JSON.parse(readFileSync("tenon-plugin.json", "utf8")));
  assert.equal(contributes.session?.instructions, undefined);
  const tools = contributes.session!.tools!;
  assert.deepEqual(tools.map(t => t.name), ["memory_list", "memory_search", "memory_item"]);
  assert.deepEqual(tools[2].inputSchema.required, ["op", "id"]);
  assert.doesNotMatch(JSON.stringify(tools), /\p{Script=Han}/u);
});

test("ID 原样保留，新增不覆盖，修改不新增，grep 只按字面量返回匹配行", t => {
  const call = setup(t)();
  const id = "../../#跨目录";
  const item = "memory_item";
  const content = "a.*b\nabc\n第二行 a.*b\n";
  assert.deepEqual(call("memory_list"), []);
  call(item, { id, op: "create", content });
  assert.throws(() => call(item, { id, op: "create", content: "overwrite" }), /already exists/);
  assert.throws(() => call(item, { id: "other", op: "update", content }), /not found/);
  assert.deepEqual(call("memory_list"), [{ id, content }]);
  assert.deepEqual(call("memory_search", { keyword: "a.*b" }), [{ id, lines: ["a.*b", "第二行 a.*b"] }]);
  call(item, { id, op: "update", content: "changed" });
  assert.deepEqual(call(item, { id, op: "read" }), { id, content: "changed" });
  assert.throws(() => call(item, { op: "delete" }), /ID/);
  call(item, { id, op: "delete" });
  assert.deepEqual(call("memory_list"), []);
});

test("话题以主对话的身份读取私有记忆，增改删都被拒绝", t => {
  const session = setup(t);
  const main = session("lead", "p", true);
  const topic = session("lead", "p", true, true);
  main("memory_item", { id: "a", op: "create", content: "private" });
  assert.deepEqual(topic("memory_list"), [{ id: "a", content: "private" }]);
  assert.deepEqual(topic("memory_search", { keyword: "priv" }), [{ id: "a", lines: ["private"] }]);
  assert.deepEqual(topic("memory_item", { id: "a", op: "read" }), { id: "a", content: "private" });
  const changes: PluginToolArguments[] = [{ id: "b", op: "create", content: "x" }, { id: "a", op: "update", content: "x" }, { id: "a", op: "delete" }];
  for (const args of changes) {
    assert.throws(() => topic("memory_item", args), /only read memory/);
  }
  assert.deepEqual(main("memory_list"), [{ id: "a", content: "private" }]);
});

test("项目共享，Super Agent 私有记忆仅按会话读取，不能伪造作用域", t => {
  const session = setup(t);
  const agent = session("a", "p", true);
  const project = session("s", "other");
  const create = { id: "name", op: "create", content: "private" };
  agent("memory_item", create);
  agent("memory_item", { ...create, projectId: "other", content: "public" });
  assert.deepEqual(project("memory_list"), [{ id: "name", content: "public" }]);
  assert.deepEqual(session("a", "p", true)("memory_list"), [{ id: "name", content: "private" }]);
  assert.deepEqual(session("b", "p", true)("memory_list"), []);
  assert.deepEqual(session("s")("memory_list"), []);
  assert.throws(() => agent("memory_list", { projectId: "unbound" }), /outside/);
  assert.throws(() => project("memory_item", { ...create, projectId: "p" }), /outside/);
});

test("换上下文时提供 Super Agent 自己的记忆，最近修改在前，放不下的只报条数", t => {
  const dir = mkdtempSync(join(tmpdir(), "tenon-memory-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scope = { projectId: "p", coordinator: true, projectIds: ["p"] };
  const item = (id: string, content: string, args: PluginToolArguments = {}) =>
    memory(dir, { sessionId: "s", name: "memory_item", arguments: { op: "create", id, content, ...args }, projectRoot: "/unused", scope });
  assert.deepEqual(collect(dir, { sessionId: "s", scope, maxTokens: 100 }).entries, []);
  item("old", "x".repeat(400));
  for (const file of globSync(join(dir, "**/*.json"))) utimesSync(file, 1, 1);
  item("new", "y".repeat(400));
  item("shared", "project fact", { projectId: "p" });
  assert.deepEqual(collect(dir, { sessionId: "s", scope, maxTokens: 100 }), { title: "Your memory", omitted: 1,
    entries: ["new: " + "y".repeat(400)], more: "Read the rest with memory_list or memory_search." });
  assert.equal(collect(dir, { sessionId: "s", scope, maxTokens: 4000 }).entries.length, 2);
  assert.throws(() => collect(dir, { sessionId: "s", maxTokens: 100 }), /scope/);
});
