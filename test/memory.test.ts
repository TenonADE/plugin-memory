import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { decodePluginManifest } from "@tenonade/protocol/plugin-manifest";
import type { PluginToolArguments } from "@tenonade/protocol/plugin-rpc";
import { memory } from "../src/memory.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "tenon-memory-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return (sessionId = "s", projectId = "p", coordinator = false) =>
    (name: string, args: PluginToolArguments = {}) =>
      memory(dir, { sessionId, name, arguments: args, projectRoot: "/unused",
        scope: { projectId, coordinator, projectIds: coordinator ? ["p", "other"] : [projectId] } });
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
