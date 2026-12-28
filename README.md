# plugin-memory

Tenon 的内置记忆插件，默认关闭，按项目打开。在项目设置里打开后，这个项目的所有对话都能用。新建 Domo（Super Agent）时自动为它打开，其他对话不受影响。CLI 也能只给一个对话打开。

```sh
tenon plugin enable memory
tenon session plugins "$SESSION_ID" --plugin memory
tenon plugin enable memory --all-sessions true
```

最后一条是单独的开关，对这台电脑上的所有对话生效，停用插件时复位。已配对的电脑也能远程启停。绑定后，宿主为对话提供三个 MCP 工具。模型决定什么时候调用。插件没有开场提示、自动摘要、目录注入、后台模型或全局记忆。Super Agent 更换上下文时例外，它自己的记忆会按最近修改在前带进新的上下文，最多约 4,000 token，放不下的用工具读取。

## 使用

| 工具 | 参数 | 返回内容 |
| --- | --- | --- |
| `memory_list` | 无必填参数 | 当前范围全部条目的 `id` 和 `content` |
| `memory_search` | `keyword` | 按字面量逐行匹配，返回 `id` 和命中的 `lines` |
| `memory_item` | `op`、`id` | `read` 返回条目，`create`、`update`、`delete` 返回操作和 ID |

新增和更新必须提供 `content`。新增已有 ID 或更新不存在的 ID 会报错。读取和删除只需操作与 ID。搜索区分大小写，按 `grep -F` 的方式匹配单行，不执行外部命令。

三个工具都接受可选的 `projectId`。普通对话使用当前项目。Super Agent 省略项目时使用自己的私有记忆，指定负责的项目后使用该项目的共享记忆。Super Agent 的话题可以列出、搜索和读取它的私有记忆，不能修改。宿主确认作用域和会话身份，模型不能指定其他 Super Agent 的 ID 或文件路径。

## 存储

每个条目是一个 JSON 文件，保留原始 ID 和正文。宿主提供的 `$TENON_HOME/plugin-data/memory/` 下，`projects/` 按项目隔离，`agents/` 按 Super Agent 会话隔离。路径使用 ID 的固定摘要，便于处理带目录分隔符或大小写差异的 ID。插件不在项目目录中创建文件。执行 `tenon plugin disable memory` 后停止提供工具，已存文件保留。

## 开发验证

使用 Node 24 和 pnpm。按 `protocol/`、`daemon/`、`plugins/memory/`、`plugins/super-agent/` 布局检出，先构建协议包。插件仓中执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

全部内置插件都安装依赖后，在 daemon 中执行 `pnpm build:bundled` 组装内置插件，再运行 `pnpm exec vitest run test/builtins.test.ts` 验证实际进程、启停、重启和跨会话隔离。
