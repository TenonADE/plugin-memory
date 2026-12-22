import { createInterface } from "node:readline";
import { decodePluginRpc, type PluginRpcRequest, type PluginRpcResult } from "@tenonade/protocol/plugin-rpc";
import { collect, memory } from "./memory.ts";

let dataDir: string;
function handle(request: PluginRpcRequest): PluginRpcResult {
  switch (request.method) {
    case "initialize":
      dataDir = request.params.dataDir;
      return null;
    case "session.bound":
    case "shutdown":
      return null;
    case "tool.call":
      return { type: "PluginToolResult", text: JSON.stringify(memory(dataDir, request.params)) };
    case "context.collect":
      return collect(dataDir, request.params);
    default:
      throw new Error("Unsupported method");
  }
}

// 一个插件进程串行完成单条操作，多个会话同时新增同一 ID 时只有第一条能写入。
for await (const line of createInterface({ input: process.stdin })) {
  const request = decodePluginRpc(JSON.parse(line));
  if (!("method" in request && "id" in request)) continue;
  const header = { jsonrpc: "2.0", id: request.id };
  try {
    const response = JSON.stringify({ ...header, result: handle(request) });
    if (Buffer.byteLength(response) > 1024 * 1024 - 1024) throw new Error("Result too large. Narrow your search or read one ID.");
    process.stdout.write(response + "\n");
  } catch (error) {
    process.stdout.write(JSON.stringify({ ...header, error: { code: -32000, message: (error as Error).message } }) + "\n");
  }
}
