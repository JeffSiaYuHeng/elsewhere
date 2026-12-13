# Elsewhere — 功能与机制总览

> 版本基线：2026-12-13 部署（jsyh, Node 26.13.1）。本文记录当前实现的功能边界、运行机制、数据结构与运维流程，作为工程与产品的事实文档。代码以 `server.mjs` + `adapters/*.mjs` + `web/src` 为准。

## 1. 定位

Elsewhere 是部署在常开主机 `jsyh` 上的自托管“远程值班台”：

- 自身不实现 Agent 循环，只负责**调起外部编码 CLI**（Pi / Claude / Codex / Copilot），把它们的流式输出解析成统一事件。
- 会话、队列、权限、快照、定时任务、通知都由本服务统一持有，因此换设备、断线、重启后仍可继续监督。
- 前端是 React + Vite 的单页应用（含 PWA manifest），桌面与手机共用；通过 Tailscale Serve 提供 HTTPS。

核心价值不是“远程终端”，而是：任务无人值守运行、完成/失败时主动通知、任何设备可接管与交接。

## 2. 部署拓扑

```
手机/桌面浏览器
   │ https://jsyh.tail79d22c.ts.net:8445   (Tailscale Serve, TLS)
   ▼
Node http server  HOST=100.80.13.37  PORT=4020
   │
   ├─ 静态文件  web/dist（Vite 产物，更新无需重启）
   ├─ REST API  /api/*
   ├─ SSE       /api/sessions/:id/stream
   ├─ 子进程    pi / claude / codex / copilot（各自 cwd = 会话 cwd）
   └─ 内置浏览器 BrowserManager（Playwright，按会话隔离）
   │
   ▼
~/.pi/pi-remote/   （settings / sessions / schedules / hooks / journals / snapshots / uploads / logs）
```

- 服务单元：`systemctl --user pi-remote.service`（`Restart=on-failure`，`KillMode` 默认 `control-group`，`TimeoutStopSec` 默认 90s，无需改动）。
- `Linger=yes`：用户注销/重启后用户服务仍会启动。
- 非 HTTPS 访问会被 308 重定向到 `PUBLIC_ORIGIN`，保证麦克风与 PWA 所需的安全上下文。
- `PUBLIC_ORIGIN` 默认 `https://jsyh.tail79d22c.ts.net:8445`，通知深链与 hook URL 都基于它。

## 3. 代码结构

| 路径 | 职责 |
| --- | --- |
| `server.mjs` | 唯一 HTTP 服务：路由、SSE 事件库、会话存储、运行器、队列、权限、定时任务、Hook、通知、Git 审阅、隔离工作树、Mission Control、保留策略、关闭与恢复 |
| `server/cron.mjs` | 零依赖 5 字段 cron 解析、时区换算、下一次运行时间 |
| `server/events.mjs` | SSE 重连缺口判定（`replayReset`） |
| `server/mission.mjs` | Mission Control 快照聚合（运行中/排队/失败/计划/统计） |
| `server/worktree.mjs` | 创建、检查、移除 Git worktree（argv 调用 git） |
| `server/approvals.mjs` | 远程审批存储：待决记录、超时/取消/重启清理、0600 原子落盘、选项选择纯函数 |
| `adapters/index.mjs` | 适配器注册表；`listAdapters / getAdapter / getDefaultAdapterId` |
| `adapters/base.mjs` | 公共工具：NDJSON 行解析、二进制解析、诊断脱敏、错误分类、浏览器 MCP 环境 |
| `adapters/pi.mjs` 等 | 每个 CLI 的启动参数、流解析、usage/模型元数据、resume 与 rewind |
| `adapters/acp.mjs` | 零依赖 ACP 客户端：长驻 `copilot --acp --stdio`、`session/load` 恢复、`session/update` 映射、`request_permission` → 远程审批 |
| `snapshots.mjs` | 文件快照捕获/回退（rewind 的“还原文件改动”） |
| `browser-manager.mjs` / `browser-mcp.mjs` | 内置浏览器与给 CLI 使用的 MCP 桥 |
| `web/` | Vite 构建树（`src/` 为源码，`dist/` 为产物） |
| `test/*.test.mjs` | `node --test` 单元测试（cron / 适配器契约 / 基础工具 / SSE 缺口 / Mission 快照 / worktree 集成） |

本地镜像 `/tmp/pi-remote-sync4` 与线上 `~/apps/pi-remote` 保持同构；`web/` 仅在线上构建。

## 4. 会话模型

### 4.1 会话字段（sessions.json 中的条目）

| 字段 | 说明 |
| --- | --- |
| `id` | UUID，同时是 SSE / 快照 / 上传目录 / 日志文件的主键 |
| `title` | 首条消息截断生成；随后可由标题模型替换；手动改名后不再自动覆盖 |
| `cwd` | 会话绑定的工作目录，创建/修改时校验必须存在且为目录；隔离会话指向 worktree 路径 |
| `workspaceRoot` | 隔离会话对应的主仓库根目录（非隔离为 null） |
| `worktree` | 隔离工作树 `{path,branch,baseRef,repoRoot,createdAt,removedAt?}`；移除后 `removedAt` 存在且 cwd 回到仓库根 |
| `cli` / `model` / `thinking` | 适配器与模型档位；`thinking` ∈ off/minimal/low/medium/high（由适配器 capabilities 决定可用集） |
| `permissionMode` | `ask` / `auto` / `full`；新建默认 `ask`，旧数据缺省视为 `full` |
| `pinned` / `unread` / `archived` | 侧栏置顶、未读点、归档区 |
| `queue` | 服务端排队消息 `[{id,text,ts}]` |
| `messages` | 用户/助手消息数组，助手消息内含 blocks、logs、usage、runPhase 等 |
| `adapterState` | providerSessionId、Pi 的 sessionFile、Copilot 的 sessionId 等上游恢复信息 |
| `browserKey` | 浏览器上下文绑定键（分支会话可共用） |
| `branchedFrom` | 分支来源会话 id |
| `pendingContextTranscript` | 跨 provider 分支时一次性注入的历史摘要 |
| `scheduleId` / `hookId` | 由定时任务 / Hook 创建时标记，标题不被自动覆盖 |
| `interruptedRun` | 崩溃/部署中断标记：`{runId,prompt,startedAt,autoResumed,attempts}` |
| `runSummary` | 最近一轮的“改了什么”摘要 `{text,ts,runId,msgId}` |
| `titleGenerated` / `titleAttempts` | 标题生成状态，最多尝试 2 次 |

### 4.2 助手消息与块

助手消息（assistant message）结构：

- `runId`、`cli`、`model`、`responseModel`、`providerSessionId`
- `blocks[]`：`text` / `thinking` / `tool` 三种块。工具块含 `id,name,args,output,status,isError,durationMs`。
- `usage`：适配器原样上报的 token 用量（不估算）。
- `runPhase`：`waiting | answering | running_tool | waiting_input | completed | failed | interrupted | aborted`
- `durationMs`、`error*`、`interruptedReason`、`streaming`
- 用户消息可带 `snapBefore`（文件快照句柄）、`rewindPoint`（Pi 上游日志偏移）、`attachments`。

### 4.3 状态机

```
新建(未发送) ──send──▶ waiting ──▶ answering / running_tool / waiting_input
                                   │
                                   ├──▶ completed
                                   ├──▶ failed（spawn/exit/空响应/上游错误）
                                   ├──▶ interrupted（用户停止 / 部署重启 / 外部信号）
                                   └──▶ aborted（发送后立即被 abort 的边界情况）
completed/failed/interrupted ──run_end──▶ 队列 drain / 标题 / 摘要 / 通知 / 定时状态回写
```

## 5. 一次运行的完整生命周期

入口统一为 `startRun(session, prompt, opts)`，被消息、重试、自动恢复、定时任务、Hook 共用。

1. **占位与持久化**：生成 `runId`，创建助手消息（`waiting`），写入 `session.activeRun`，立即同步刷一次 `sessions.json`，保证进程刚启动即崩也能恢复。
2. **用户轮次**：除非 `reuseUserMsg`（retry），否则追加用户消息；标题仍为默认值时用首条消息截断生成。
3. **上下文注入**：若存在 `pendingContextTranscript`（跨 provider 分支），一次性拼接到 prompt 前。
4. **快照**：记录 Pi 的 rewind 偏移；`snapshotManager.capture` 记录工作树（用于回滚时还原文件）。
5. **启动 CLI**：`adapter.runTurn({session,prompt,emit,runToken,attachments,permissionMode})`，子进程 cwd = 会话 cwd，stderr 也解析为日志。
6. **流式归一化**：适配器把各自协议转成 `emit.thinkingStart/Delta/End`、`textStart/Delta`、`toolStart/Update/End`、`meta`、`error`、`log`；服务端生成 SSE 事件并写入会话。
7. **结束**：`finalizeRun({code,signal,spawnErr})` 决定最终 phase（见 §7.3），发送 `run_end`，然后：
   - 300ms 后 drain 服务端队列；
   - `completed` 时生成标题与“改了什么”摘要；
   - 触发通知（部署中断除外）；
   - 回写定时任务 `lastStatus`。
8. **空闲**：会话不再出现在 `activeRuns`，健康检查与并发计数释放。

## 6. SSE 协议与事件

### 6.1 连接与重放

- 端点：`GET /api/sessions/:id/stream?since=<seq>`，也接受 `Last-Event-ID`。
- 初始连接（`since=0`）只发 `connected` 帧，历史消息由 `GET /api/sessions/:id` 分页提供；客户端不会因此重复渲染。
- 重连时严格发送 `id > since` 的帧。事件 id 即该会话的单调 `seq`，所以正常断线重连既不会漏事件也不会重复。
- **缺口重建**：`connected` 携带 `oldestSeq` 与 `reset`。服务重启（seq 归零）、缓存为空或 `since` 早于最早可回放事件时 `reset:true`；客户端关闭旧连接、重新 `GET /api/sessions/:id` 拉取快照、以 `latestSeq` 作为新起点重连。避免“重启后静默丢一段流式内容”。
- 心跳：每 20s 写一行 `: ping`，防止代理超时。
- 每个会话的内存重放缓存有上限：最多 2000 条或 2MB（同时保留至少 50 条）；磁盘 journal 只记录运行边界事件，不受此限制影响。

### 6.2 事件类型

| 事件 | 关键字段 | 用途 |
| --- | --- | --- |
| `connected` | `sessionId,running,activeRunId,runPhase,latestSeq,oldestSeq,reset` | 握手、状态校准与缺口重建 |
| `run_start` | `runId,userMsg,assistantMsg,replaceAssistantId,autoResumed` | 新一次运行开始 |
| `status` | `msgId,runPhase,statusText` | 阶段文案（等待/回答/工具/等待输入） |
| `block_start` | `msgId,block,index` | 文本/思考/工具块出现 |
| `delta` | `msgId,blockIndex,field,delta` | 文本或思考增量 |
| `thinking_end` | `blockIndex,durationMs` | 思考块结束 |
| `tool_update` | `toolId,output` | 工具输出增量（已脱敏） |
| `tool_end` | `toolId,status,isError,durationMs` | 工具完成/失败 |
| `log` | `entry {ts,stream,text}` | stderr/诊断日志（已脱敏，最多 200 条/消息） |
| `run_end` | `assistantMsg,unread` | 运行结束（含最终 phase/错误/用量） |
| `session_title` | `title` | 标题生成/重命名 |
| `run_summary` | `text,msgId,runId` | 本轮“改了什么” |
| `queue_updated` | `queue[]` | 队列增删/清空 |
| `session_rewound` | `removedFrom,filesReverted,filesError` | 回滚到某条用户消息 |
| `browser_frame` | 帧数据 | 内置浏览器实时画面（不写 journal，纯临时推送） |

### 6.3 Durable journal（崩溃恢复用）

- 文件：`journals/<sessionId>.jsonl`，逐行 `{ts,event,data}`，只记录 `run_start`（含 prompt、runId、autoResumed）、`run_end`（phase/是否中断/错误/耗时）、`session_title`、`session_rewound`。
- 追加写；文件超过 4MB 时截取最后约 1MB；读取时只看最后 512KB / 600 行。
- **部署击杀时 `run_end` 不写入 journal**：重启后 `recoverInterruptedRuns()` 看到未闭合的 `run_start`，才会把任务标记为中断并自动恢复一次。

## 7. 队列、并发与权限

### 7.1 服务端队列

- 运行中再发消息：`queue` 模式 → 入队并回 `202 {queued:true}`，SSE 推 `queue_updated`；`interrupt` 模式 → 客户端先 abort 当前运行，再发送新消息。
- 队列只在 `run_end` 之后 300ms 被领取，**没有运行中插话/steering**。
- 队列持久化在 `session.queue`，刷新页面/换设备后仍存在；客户端“排队条”以服务端返回为准。
- 删除某条或清空：`DELETE /api/sessions/:id/queue[/:itemId]`。
- 全局并发上限 `maxConcurrentRuns`（1–8，默认 4）：超限时新消息返回 `429 {code:'CONCURRENCY_LIMIT'}`，调度与 Hook 也会 429/跳过，不会静默排队。
- 同一会话同时只允许一个运行；否则 `409`。

### 7.2 权限模式（不改既有行为）

| 模式 | 语义 | 各 CLI 映射 |
| --- | --- | --- |
| `ask` | 只读允许；需要确认的操作进入审批：ACP 会话 → 手机审批卡片（120s 超时拒绝）；其他 CLI → 直接失败（非交互环境无法弹窗） | Pi `--exclude-tools bash,edit,write`；Claude `--permission-mode manual --permission-prompts none`；Codex `-s read-only`；Copilot 不加 `--allow-all*`；Copilot-ACP 由客户端拦截 `session/request_permission` 并发起远程审批 |
| `auto` | 工具可自动执行，但受 CLI 自身沙箱/审批约束 | Claude `--permission-mode auto`；Codex `--approve-for-me`；Copilot `--allow-all-tools --assisted-approval`；Pi 默认 |
| `full` | 跳过审批与沙箱 | Pi 默认；Claude `--dangerously-skip-permissions`；Codex `--dangerously-bypass-approvals-and-sandbox`；Copilot `--allow-all` |

权限在启动子进程时作为参数传入；修改后从下一条消息生效（运行中的会话不允许改 cwd，权限修改也自然要到下一轮）。

### 7.3 结束分类（finalizeRun）

按顺序判定：

1. `spawnErr` → `failed`（启动失败，附分类错误）。
2. `deployStop`（部署关闭）或 `aborted` 或子进程收到 SIGTERM/SIGINT/SIGKILL，或退出码 143/130 → `interrupted`。部署场景 reason 为“服务部署，任务已中断（重启后会自动继续）”，否则“已由用户停止”。
3. 适配器已上报 error → `failed`。
4. 退出码非 0 → `failed`（错误分类见 §8.3）。
5. 退出码 0 但没有任何块 → `failed`（空响应）。
6. 其余 → `completed`。

`completed` 的 `assistantMsg` 才触发标题与摘要；`interrupted` 不置未读、不发通知（部署时）；`failed` 会通知（若开启）。

## 8. 多 CLI 适配器

### 8.1 能力矩阵

| id | 标签 | transport | 模型默认 | thinking 档位 | 附件 | resume | rewind | stop |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `pi` | Pi (2MDB) | cli-json | 读 `models.json`，缺省 `najib` | off/low/medium/high | ✅ 图片 `@path` | ✅ sessionFile | ✅ 截断日志 | cancel |
| `claude` | Claude Code | cli-stream-json | `sonnet` | 无（off） | ❌ | ✅ `--resume` | 重置上游 | cancel |
| `codex` | OpenAI Codex | cli-json | `default` | 无（off） | ❌ | ✅ `resume` | 重置上游 | cancel |
| `copilot` | GitHub Copilot | cli-json | `auto` | 无（off） | ❌ | ✅ `--session-id` | 轮换 session id | cancel |
| `copilot-acp` | Copilot (ACP) | acp | `auto`（ACP 服务端默认） | 无（off） | ❌ | ✅ `session/load` | 清空 ACP 会话 | cancel |

- `copilot-acp` 是长驻 ACP 进程（`copilot --acp --stdio`），按会话复用；能力位额外声明 `interactiveApproval: true`。模型/thinking 由 ACP 进程启动参数决定，会话内不可切换；附件不支持。
- 默认 CLI 取第一个 `isAvailable()` 的适配器；都不可用则回退 Pi。
- 所有适配器都通过 `buildBrowserEnv` 获得内置浏览器 MCP（`WB_RUN_TOKEN/WB_SESSION_ID/WB_API_BASE`）与 `workbench-browser` 技能说明。
- 新增 CLI：实现 `runTurn + capabilities` 并在 `adapters/index.mjs` 注册；服务端与 UI 自动发现。

### 8.2 输出归一化

适配器把 NDJSON/stream-json 转成统一 emit 回调；`attachJsonLines` 负责跨 chunk 拆行重组的健壮性。工具输出、stderr 在入库前统一经过 `sanitizeDiagnostics` 脱敏（Bearer、apiKey、sk- 等）。

### 8.3 错误分类

`classifyError(message, code?)` 输出 `{code,title,message}`：

- `401/403/invalid api key` → `auth_invalid`
- `429/rate limit` → `rate_limit`
- `timeout/timed out` → `timeout`
- `ECONNREFUSED/ENOTFOUND/fetch failed` → `connection_failed`
- 其他非 0 退出 → `process_error`

错误对象中不会包含原始 token；`errorDetail` 会附带脱敏后的 CLI 名称、模型与 stderr 尾部。

## 9. 会话操作

### 9.1 创建 / 修改 / 删除

- `POST /api/sessions`：校验 cwd（不存在则回退 HOME），默认 `ask` 权限；返回会话与 `latestSeq`。`isolate:true` 时先在 `~/.pi/pi-remote/worktrees/<id前8位>` 创建 `elsewhere/<id前8位>` 分支的 worktree，会话 cwd 指向该目录；非 git 目录返回 400 `NOT_GIT`。
- `PATCH /api/sessions/:id`：可改 `title/model/thinking/cwd/permissionMode/pinned/unread/archived`；改 `cwd` 会校验目录存在；
  - 运行中改 cwd 会被前端拦截（toast），服务端仍以校验为准；
  - 切换 `cli` 且会话已有消息 → `409 PROVIDER_SWITCH_INCOMPATIBLE`，除非 `force:true`；正常前端会改为“分支”或以新 provider 开新会话。
- `DELETE /api/sessions/:id`：终止运行、清理快照、上传目录、journal、浏览器上下文与内存事件库。不可恢复。

### 9.2 Retry

`POST /api/sessions/:id/retry {msgId?}`：找到目标助手消息（缺省最后一条），复用它前面的用户消息与其附件，替换该助手消息后重新运行；不新增用户消息。运行中返回 409。

### 9.3 Rewind（对话回滚 + 可选文件还原）

`POST /api/sessions/:id/rewind {msgId, revertFiles=true, requireFiles?}`：

1. 目标必须是用户消息；运行中拒绝。
2. `revertFiles` 时通过 `snapBefore` 还原工作树（新增文件删除、修改文件还原）。快照缺失则返回 `filesError`；`requireFiles:true` 时 409。
3. 上游：Pi 截断其 sessionFile 到记录偏移；Claude/Codex/Copilot 无法截断时清空 providerSessionId，下一轮开新上游。
4. 服务端删除该用户消息及其后的全部消息，推 `session_rewound`。

### 9.4 Branch（分支到另一个 CLI）

`POST /api/sessions/:id/branch {cli?,model?,thinking?,cwd?}`：复制消息（去掉快照/rewind 元数据、重生成 id），新会话带 `branchedFrom`，并生成一段最后 16 条消息的可读上下文 `pendingContextTranscript`，在下一轮一次性注入。

### 9.5 Resume（手动继续中断任务）

`POST /api/sessions/:id/resume`：仅当存在 `interruptedRun` 时可用；发送固定的“检查现状并从中断处继续”提示（显示文案为“（继续上次中断的任务）”）。

### 9.6 附件与快照

- 图片上传：`POST /api/sessions/:id/upload`，单图上限 10MB，存 `uploads/<sessionId>/`；仅 Pi 支持作为 `@path` 传给模型，其他适配器会提示不支持。
- 文件快照：每轮开始前由 `snapshotManager` 捕获会话 cwd（内部有大小/数量保护）；用于 rewind 的文件还原，不做版本控制。隔离会话捕获的是 worktree，不会触碰主工作目录。
- 保留策略：每个会话最多保留最新 20 份快照，启动与每日清理会删除更旧的；会话删除时清理上传目录。

### 9.7 隔离工作树（Git Worktree）

- 仅新建会话时可开启（CwdSheet 中的开关）；会话创建后 `workspaceRoot` 记录主仓库，`cwd` 指向 worktree。
- changes / diff / revert / 快照 / rewind 全部基于 `cwd`，因此天然只作用于隔离目录。
- `DELETE /api/sessions/:id/worktree`：
  - 不带 `confirm` 时返回 `requiresConfirm`、`dirty`、`files`、`sample`，不做修改；
  - `confirm:true` 后执行 `git worktree remove`（有未提交改动时强制），**保留分支**，并把会话 cwd 切回仓库根；
  - 运行中 409；没有 worktree 或已移除 404。
- 合并保持手动：UI 提供 `git -C <repo> merge <branch>` 复制按钮，由用户在主仓库确认冲突后执行；服务端不自动合并，避免不可逆的仓库状态变更。

## 10. 标题与运行摘要（AI 辅助，失败静默）

共用设置里的 `stt.baseUrl + stt.apiKey` 与 `titleModel`（默认 `gemini-flash-lite-latest`），调用 OpenAI 兼容 `/chat/completions`。

- **自动标题**：首轮 completed 后，用首条用户消息 + 首条成功回复生成 2–6 词标题；最多尝试 2 次；手动改过标题或 `titleGenerated` 后不再覆盖；定时/Hook 会话跳过。成功后推 `session_title`。
- **运行摘要**（`runSummary` 设置，默认开）：每轮 completed 后用最近约 6 条消息生成 1–2 句“改了什么”，存入 `session.runSummary` 并推 `run_summary`。失败只写日志，不影响运行。
- 两者都有 20s 超时，不重试、不阻塞队列。

## 11. 通知

### 11.1 触发与抑制

- 触发点：`run_end` 后（`maybeNotify`）与定时任务完成（走同一路径）；watchdog 另走 `sendSystemAlert`。
- 抑制：未配置/未启用；`deploying` 期间的部署中断；用户手动停止（默认 `interrupted` 事件关闭）；事件开关关闭；定时任务级 `notify:false`；同一 `runId` 去重；同一会话 10s 内只发一条。
- 用户停止默认不通知，避免“我自己停的还来打扰”。

### 11.2 Payload

Webhook（`POST url`，JSON）：

```json
{
  "app": "Elsewhere",
  "event": "run_end",
  "status": "completed|failed|interrupted",
  "runPhase": "completed",
  "sessionId": "…",
  "sessionTitle": "…",
  "cli": "pi",
  "model": "najib",
  "durationSec": 42,
  "preview": "（可选，≤160 字符）",
  "url": "https://jsyh.tail79d22c.ts.net:8445/#s=<sessionId>",
  "ts": 1700000000000
}
```

ntfy：`POST <url>/<topic>`，头部 `Title`、`Tags`（成功 ✅ / 中断 ⚠️ / 失败 🚨）、`Priority`（失败 high，其余 default）、`Click`（深链），正文为 preview 或 `cli model`。

- 超时 5s；任何失败只记日志，绝不影响运行。
- `GET /api/settings` 中 url 与 topic 会被掩码（`https://host/••••`、`••••xxx`）；空值表示未设置。
- 测试：`POST /api/settings/notify-test` 同步发送一条测试消息，失败返回 502 + 原因。

## 12. 定时任务（Scheduler）

### 12.1 存储与字段

`~/.pi/pi-remote/schedules.json`（原子写、0600），数组元素：

```json
{
  "id": "uuid", "name": "Nightly build", "enabled": true,
  "cron": "0 3 * * *", "timezone": "Asia/Singapore",
  "cwd": "/home/jsyh/apps/foo", "cli": "pi", "model": "najib",
  "thinking": "medium", "permissionMode": "auto",
  "prompt": "…", "notify": true,
  "lastRunAt": 0, "lastStatus": "completed", "lastSessionId": "…",
  "lastRunKey": "2026-12-13T3:0", "nextRunAt": 0,
  "createdAt": 0, "updatedAt": 0
}
```

### 12.2 调度机制

- 5 字段 cron（分 时 日 月 周），支持 `*`、`*/n`、`a`、`a-b`、`a-b/n`、逗号列表；周字段 0 与 7 都是周日；日与周同时受限时按标准 cron 的“或”语义。
- 时区：可选 IANA 名称；`Intl.DateTimeFormat` 换算，两次迭代解析 DST 偏移。
- 每 30s tick：命中当前分钟且 `lastRunKey` 不同 → 触发；或 `nextRunAt` 已过但不足 1h → catch-up 一次；超过 1h 则跳过并顺延。
- 触发时若全局并发已满或该任务上一次会话仍在运行 → 记录 `skipped (…)`，不排队。
- 新会话标题固定 `[Scheduled] <name>`，`scheduleId` 标记会阻止自动标题覆盖。
- 运行结束后回写 `lastStatus`（completed/failed/interrupted）与 `lastSessionId`；通知按 §11。

### 12.3 API

`GET/POST /api/schedules`，`PATCH/DELETE /api/schedules/:id`，`POST /api/schedules/:id/run`（立即运行；并发满 429，服务重启中 503）。`publicSchedule` 附带 `cronValid`、`nextRunAt` 与 ISO 时间。

## 13. Webhook 触发器（Hooks）

### 13.1 存储与安全

`~/.pi/pi-remote/hooks.json`（0600），元素：`{id,name,token,enabled,cwd,cli,model,thinking,permissionMode,promptTemplate,lastRunAt,createdAt}`。

- token 为 32 字节随机十六进制（64 字符），仅创建/重置时明文返回一次；列表只给 `tokenHint`（后 4 位）。
- 比较使用 `crypto.timingSafeEqual`，长度不同直接失败。

### 13.2 触发

`POST /api/hooks/:id`，`Authorization: Bearer <token>`，body 可选 `{prompt?, cwd?}`：

- token 错误/缺失 → 401；hook 禁用 → 403；cwd 不存在 → 400；并发满或 10s 内重复触发 → 429；prompt 为空 → 400。
- `promptTemplate` 中的 `{{prompt}}` 会被 body.prompt 替换；无模板时用 body.prompt。
- 成功返回 `{sessionId, runId}`，会话标题 `[Hook] <name>`，之后走正常运行/队列/通知流程。

管理 API：`GET/POST /api/hooks`、`PATCH/DELETE /api/hooks/:id`、`POST /api/hooks/:id/regenerate`（重置 token）。

## 14. Git 审阅与回退

全部通过 `execFile('git', [...])` 的 argv 数组执行，不经过 shell 字符串。

### 14.1 变更列表

`GET /api/sessions/:id/changes`：

```json
{
  "isGit": true, "cwd": "…", "branch": "master",
  "files": [{"path":"a.txt","status":"M","untracked":false,"additions":1,"deletions":0}],
  "stat": "…", "diff": "…（合并 diff，上限 200KB）"
}
```

- 非 Git 目录返回 `isGit:false`，UI 显示“不是 Git 仓库”，不报错。
- 未跟踪文件 `status:"??"`、`untracked:true`、增删为 null。
- 隔离会话的 `cwd` 是 worktree，审阅范围因此只包含该工作树。

### 14.2 单文件 diff

`GET /api/sessions/:id/changes/diff?path=…`：

- 路径必须是仓库内相对路径：拒绝绝对路径、`..` 越界；存在时再做 `realpath` 包含校验。
- tracked 文件用 `git diff HEAD -- path`；未跟踪文件只读预览，超过 1MB 直接跳过内容。

### 14.3 单文件回退

`POST /api/sessions/:id/changes/revert {path, confirm}`：

- `confirm:false` 先返回 `requiresConfirm` + 当前 diff（UI 两步确认）。
- 只允许已跟踪文件（`git checkout -- path` 语义）；未跟踪文件不会被删除。
- 不会回退整个工作树。UI 的 Rewind 才提供“整树快照还原”。

## 15. 资源治理

| 项目 | 机制 |
| --- | --- |
| SSE 内存缓存 | 每会话 ≤2000 条或 2MB，超出从最旧丢弃（至少保留 50 条）；磁盘 journal 独立 |
| 消息日志 | 每条助手消息最多 200 条 stderr/诊断日志 |
| 快照保留 | 每会话最新 20 份；启动与每日 prune，回收字节写日志 |
| 孤儿清理 | 删除已不存在会话的 journal 与 uploads 目录（启动 + 每日） |
| 并发 | `maxConcurrentRuns` 1–8，默认 4；超限 429 + toast |
| 健康 | `GET /api/health`：uptime、pid、rss、会话数、活跃运行、并发上限、磁盘、journal 体积、任务/钩子数、`deploying` |
| 看门狗 | 每小时检查：磁盘使用 >90% 或 RSS >1536MB 时通过已配置通知渠道告警；同一问题每天最多一次 |

## 16. 持久化、恢复与部署关闭

### 16.1 文件与写入

| 文件 | 内容 | 写策略 |
| --- | --- | --- |
| `sessions.json` | 全部会话与消息 | 150ms 防抖 + tmp/rename 原子替换；运行开始与关闭时同步刷盘 |
| `settings.json` | 应用设置（0600） | 同步写 |
| `approvals.json` | 远程审批审计（最近 200 条，0600） | 原子写；启动时遗留 `pending` → `expired/server_restart`，关闭时 → `cancelled/deploy` |
| `schedules.json` / `hooks.json` | 定时任务 / 钩子（0600） | 原子写 |
| `journals/<id>.jsonl` | 运行边界事件 | 追加写，超过 4MB 截断尾部 1MB |
| `snapshots/<id>/…` | 每轮文件快照 | 快照管理器，保留 20 份 |
| `uploads/<id>/…` | 图片附件 | 上传即写 |
| `logs/<id>.jsonl` | Pi 上游 transcript | 由 Pi 写入；rewind 截断 |

### 16.2 启动恢复

1. 读取 sessions.json；旧会话缺权限字段按 `full` 兼容。
2. 清掉所有 `streaming` 遗留标记，标记为 interrupted。
3. `recoverInterruptedRuns()` 根据 journal 重建 `interruptedRun`（即使 sessions.json 没来得及落盘）。
4. `scheduleAutoResume()`：1.5s 后对每个中断标记自动发一次“继续”任务（`autoResume` 开启且该标记未自动恢复过）。每个崩溃只自动恢复一次，避免重启循环烧 token。
5. 启动调度器、保留清理、看门狗。

### 16.3 部署关闭（SIGTERM/SIGINT）

1. 置 `deploying=true`，停止接受新运行（消息路由 503、调度 tick 返回、队列不 drain、通知抑制）。
2. 对每个活跃运行：写入 `session.interruptedRun` 标记，`run.proc.kill('SIGTERM')`。
3. 立即 `flushSessionsSync()` 落盘。
4. 5s 后仍在的子进程 `SIGKILL`，再次刷盘；8s 内硬退出。
5. 被杀运行在 `finalizeRun` 中判定为 `interrupted`（reason: 部署），其 `run_end` **不写 journal**，供下次启动恢复。
6. 重启后只自动恢复一次，完成后正常通知（成功通知不算误报）。

> 验收事实（2026-12-13 实测）：真实 `systemctl --user restart` 击杀中的运行 → `phase=interrupted`、原因“服务部署…”、日志仅一次 `auto-resumed`、只收到 resumed 运行的 completed 通知、无遗留子进程。

## 17. 内置浏览器

- 服务端 `BrowserManager` 用 Playwright 管理 Chromium，每个会话一个上下文（`browserKey`）。
- CLI 通过 MCP 桥 `browser-mcp.mjs` + `workbench-browser` 技能操作浏览器；桥接环境带 `WB_RUN_TOKEN`，服务端校验后映射到会话。
- 前端能力：实时画面（`browser_frame`，不落库）、截图、快照、单步动作/批量动作、页面连接状态、用户接管（takeover）与释放。
- 端点：`/api/sessions/:id/browser/{state|screenshot|snapshot|action|batch|verify|needs-verification|takeover|release|interact}`，另有 run-token 版本的 `/api/browser/run/:token/...`。

## 18. 语音、提及与附件

- **STT**：`POST /api/stt` 代理到 OpenAI 兼容 `/audio/transcriptions`（默认 2MDB whisper-large-v3-turbo），baseUrl/model/language 可在设置里改，API Key 掩码显示。录音只在前端与网关间传输。
- **@ 提及**：`GET /api/mentions?q=&cwd=` 在会话 cwd 下按名搜索文件（深度 5、最多 4000 项、跳过隐藏与常见大目录），返回相对路径供输入框插入。
- **图片**：前端压缩/预览后上传，发送时作为附件；仅 Pi 支持传入模型，其他适配器提示不支持。
- **转录导出**：`GET /api/sessions/:id/transcript` 生成 Markdown 文本。

## 19. Web UI

### 19.1 组成

| 组件 | 职责 |
| --- | --- |
| `App.tsx` | 全局状态、SSE 订阅与重连、消息发送/队列、sheet 路由、深链、快捷键、toast |
| `Sidebar.tsx` | 会话列表、按 cwd 分组、置顶项目、未读点、归档区、全文搜索、右键菜单、移动端抽屉 |
| `ChatView.tsx` | 消息流、流式块渲染、回滚/复制链接、加载更早、空态与快捷提示、滚动锚定 |
| `Composer.tsx` | 输入、`/` 命令、`@` 提及、图片、语音、模型/权限入口、发送/停止 |
| `RunDetailsPanel.tsx` | 运行状态、页面连接、本轮摘要、改动卡片、标识与权限说明 |
| `MissionControl.tsx` | 全屏任务控制台：运行中/排队/计划/失败/服务健康，5s 轮询 |
| `Sheets.tsx` | Model / Permission / Cwd / ChatMenu / ProviderSwitch / Rewind / Changes / Settings / Automations / Timeline / Worktree |
| `BrowserPanel.tsx` | 内置浏览器画面与接管 |

### 19.2 深链

- 会话：`#s=<sessionId>`（兼容旧 `#session=`）。
- 消息：`#s=<sessionId>&m=<messageId>`，打开后滚动并高亮该消息；每条用户/助手消息都有“复制链接”。

### 19.3 作用域（Workspace）UX 规则

- **新对话（未创建会话）**：工作目录选择器（输入框上方 chip + 顶栏文件夹图标）可见，可选择即将绑定的 cwd；空态不重复显示路径。
- **已有会话**：作用域已关闭。chip 与顶栏文件夹图标都隐藏；修改目录通过 kebab 菜单“更改工作目录”（显式动作）或 `/cwd` 命令。运行中改目录会被拦截。
- 发送首条消息即创建会话，作用域锁定；之后换目录属于显式修改，不是“选择器”。

### 19.4 偏好与可访问性

- 主题：深色 / 浅色 / 跟随系统（`data-theme`）。
- 语言：中 / 英，实时切换（`tr(zh,en)`）。
- 详情程度：精简（隐藏思考）/ 标准（思考摘要、工具折叠）/ 详细（全部展开）。
- 事件流通过 `aria-live` 播报关键状态；移动端安全区适配。

### 19.5 任务控制台（Mission Control）

- 顶栏 Activity 图标进入（有运行中任务时显示脉冲点），全屏覆盖层，Esc 关闭，打开时聚焦关闭按钮。
- 数据来自 `GET /api/mission-control`，每 5s 刷新一次，页面隐藏时暂停；同时每秒本地 tick 更新已运行时长。
- 分区：统计卡（运行中/排队/24h 失败/未读/会话/计划）→ 运行中（阶段、状态文案、cwd、CLI/模型/权限、耗时、队列数、自动恢复标记）→ 排队（前两条预览）→ 计划任务（启用优先、下一次时间、上次状态）→ 近 24h 失败/中断（点击定位消息）→ 服务健康（主机、RSS、磁盘、uptime、并发上限、部署中）。
- 点击任一条目直接打开对应会话；失败条目带 `m=<msgId>` 定位。

## 20. API 参考

所有接口无登录态（单用户，靠 Tailscale 网络边界）；Hook 触发用 Bearer token；浏览器 run 端点用一次性 run token。

### 20.1 系统与设置

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/`、静态资源 | SPA（`web/dist`） |
| GET | `/api/config` | 应用名、主机名、默认 CLI/模型/thinking、适配器列表、快捷目录、home、STT 开关 |
| GET | `/api/settings` | 公开设置（密钥/URL/topic 掩码） |
| PUT | `/api/settings` | 局部更新；主题、语言、详情、队列模式、并发、通知、STT、autoResume/autoTitle/runSummary/titleModel、置顶项目 |
| POST | `/api/settings/notify-test` | 发送测试通知，失败 502 |
| GET | `/api/health` | 运行与资源状态 |
| GET | `/api/mission-control` | 控制台快照：统计、运行中、排队、近 24h 失败、计划任务、服务健康 |
| GET | `/api/usage?days=7` | 用量聚合（按日/CLI/模型） |
| POST | `/api/stt` | 语音转写代理 |

### 20.2 会话

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/sessions` | 会话摘要列表（未读/置顶/归档/队列/运行态） |
| POST | `/api/sessions` | 新建（cwd/cli/model/thinking/permissionMode/isolate） |
| GET | `/api/sessions/:id?limit&before` | 分页消息 + 浏览器状态 + latestSeq |
| PATCH | `/api/sessions/:id` | 改名/模型/思考/cwd/权限/置顶/未读/归档；跨 provider 需 force |
| DELETE | `/api/sessions/:id` | 删除会话及全部附属数据 |
| GET | `/api/sessions/:id/stream?since=` | SSE |
| POST | `/api/sessions/:id/message` | 发送；运行中入队（202）或 429 |
| POST | `/api/sessions/:id/retry` | 重试指定/最后一条回复 |
| POST | `/api/sessions/:id/upload` | 上传图片 |
| POST | `/api/sessions/:id/rewind` | 回滚对话（可选还原文件） |
| POST | `/api/sessions/:id/resume` | 继续中断任务 |
| POST | `/api/sessions/:id/branch` | 分支到同/异 CLI |
| POST | `/api/sessions/:id/abort` | 停止运行（可指定 runId） |
| DELETE | `/api/sessions/:id/queue[/:itemId]` | 清空队列 / 删除一条 |
| GET | `/api/sessions/:id/timeline` | 时间线事件 |
| GET | `/api/sessions/:id/transcript` | Markdown 转录 |
| GET | `/api/sessions/:id/changes` | Git 变更汇总 |
| GET | `/api/sessions/:id/changes/diff?path=` | 单文件 diff |
| POST | `/api/sessions/:id/changes/revert` | 单文件回退（需 confirm） |
| DELETE | `/api/sessions/:id/worktree` | 检查/移除隔离工作树（需 confirm；保留分支） |

### 20.3 搜索、提及、浏览器

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/search?q=&limit=` | 全库消息搜索（每会话最多 3 条命中） |
| GET | `/api/mentions?q=&cwd=` | 文件提及候选 |
| GET | `/api/sessions/:id/browser/state` | 浏览器状态 |
| GET | `/api/sessions/:id/browser/screenshot` | 截图 |
| POST | `/api/sessions/:id/browser/snapshot` | 快照 |
| POST | `/api/sessions/:id/browser/action` | 单步动作 |
| POST | `/api/sessions/:id/browser/batch` | 批量动作 |
| POST | `/api/sessions/:id/browser/verify` | 验证流程 |
| POST | `/api/sessions/:id/browser/takeover` / `release` | 用户接管/释放 |
| POST | `/api/sessions/:id/browser/interact` | 交互事件 |
| ANY | `/api/browser/run/:token/...` | CLI 侧 run-token 版本 |

### 20.4 自动化

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET/POST | `/api/schedules` | 列表 / 新建（校验 cron 与 prompt） |
| PATCH/DELETE | `/api/schedules/:id` | 修改 / 删除 |
| POST | `/api/schedules/:id/run` | 立即运行 |
| GET/POST | `/api/hooks` | 列表 / 新建（返回一次 token） |
| PATCH/DELETE | `/api/hooks/:id` | 修改 / 删除 |
| POST | `/api/hooks/:id` | 公开触发（Bearer） |
| POST | `/api/hooks/:id/regenerate` | 重置 token |

## 21. 设置项

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `autoResume` | true | 重启后自动继续一次 |
| `autoTitle` | true | 首轮后 AI 标题 |
| `runSummary` | true | 每轮“改了什么”摘要 |
| `titleModel` | `gemini-flash-lite-latest` | 标题与摘要共用模型 |
| `queueMode` | `queue` | `queue` / `interrupt` |
| `theme` | `dark` | `dark` / `light` / `system` |
| `detailLevel` | `standard` | `compact` / `standard` / `detailed` |
| `language` | `zh` | `zh` / `en` |
| `pinnedProjects` | `[]` | 侧栏置顶的 cwd 列表 |
| `maxConcurrentRuns` | 4 | 1–8 |
| `notify` | 见下 | `{enabled,provider,url,topic,includePreview,events{success,failure,interrupted,schedule}}` |
| `stt` | 见下 | `{enabled,baseUrl,model,language,apiKey}`；apiKey 掩码 |

通知默认：`enabled:false`、`provider:'webhook'`、`events:{success:true,failure:true,interrupted:false,schedule:true}`、`includePreview:true`。
STT 默认：`enabled:true`、`baseUrl:'https://llm.onotape.one/v1'`、`model:'whisper-large-v3-turbo'`、`language:'auto'`；首次启动若为空会尝试从 `~/.pi/agent/models.json` 的 2MDB key 播种。

## 22. 构建、测试与部署

### 22.1 门禁

```bash
# 服务端
node --check server.mjs && node --check server/cron.mjs && node --check server/events.mjs && node --check server/mission.mjs && node --check server/worktree.mjs
npm test                 # node --test test/*.test.mjs：cron 8 + 适配器契约 2 + base 4 + SSE 4 + mission 3 + worktree 2
npm run test:adapters    # 仅适配器契约

# 前端
cd web && npx tsc --noEmit && npm run build
```

### 22.2 部署

```bash
# 1. 同步（本地镜像 → jsyh）
rsync -az server.mjs server/ adapters/ test/ jsyh:~/apps/pi-remote/
rsync -az src/ jsyh:~/apps/pi-remote/web/src/
# 2. 在 jsyh 上构建
cd ~/apps/pi-remote/web && npx tsc --noEmit && npm run build
# 3. 仅在改动 server/adapters 时重启（先确认无活跃运行）
curl -s http://100.80.13.37:4020/api/health -H 'x-forwarded-proto: https'
systemctl --user restart pi-remote.service
```

- 只改 `web/src` 时，构建产物直接生效，**无需重启**（静态目录）。
- 改动 `server.mjs`/适配器必须重启；重启即触发 §16.3 的部署中断语义。
- 健康检查需带 `x-forwarded-proto: https` 或直接访问 8445，否则会被 308 到 HTTPS 域名。
- 远端备份约定：`server.mjs.bak-<ts>`、`package.json.bak-<ts>`；无 sudo，全部使用 `systemctl --user`。

### 22.3 验证清单（当前基线）

- `node --check`、31 个单测（含 approvals / mission / ACP 契约）、`tsc --noEmit`、Vite build 全部通过。
- 实测：run summary SSE 与落库、Git changes/revert 三种守卫、429 并发、部署中断+单次自动恢复+无误报+无孤儿进程、ntfy 头部、定时任务 run-now 与标题、Hook 401/403/掩码、SSE 重连无重复、usage、健康检查、linger=yes。
- 2026-12-13 新增实测：SSE `connected` 的 `reset/oldestSeq` 边界（`since=0` false、`since>seq` true）；Mission Control 线上返回真实统计/失败列表；临时 git 仓库创建隔离会话 → changes 只显示 worktree → 脏文件移除探测 `requiresConfirm` → 确认移除后目录消失、分支保留、会话 cwd 回到仓库根。
- 2026-12-13 ACP/审批实测：`copilot-acp` 出现在 `/api/config`（`interactiveApproval:true`）；经 HTTP+SSE 的 approve/reject 全链路（`approval_request → POST /api/approvals/:id → approval_resolved → run_end`）通过，approve 后文件为 `ok`、reject 后工具 `error` 且无文件，审批列表与 Mission Control 计数归零；挂起审批 120s 未决策 → `expired/timeout`、工具 `error`、无文件；挂起审批时重启服务 → 落盘 `cancelled/deploy`、重启后无待决，被中断 run 恢复后重新发起审批；abort/删除会话取消其审批。
- 未做：浏览器 UI 点击/视觉验证（约束禁止自动化驱动；以 bundle 字符串与 API 结果替代）、watchdog 真实告警（无法安全制造 >90% 磁盘）。

## 23. 已知限制与待决

**暂缓（明确不在本轮实现）**

- 3.1 会话事件日志迁移：仍以 `sessions.json` 全量消息为主存储 + journal 辅助恢复；未迁移为 `sessions/<id>/events.jsonl` 追加日志。
- 3.3 基于真实流的适配器 fixture 测试：目前只有契约测试与基础工具测试；纯解析函数未从适配器抽出。
- 定时会话自动归档：未实现，未定策略。

**明确不在范围**：插件架构、上游上下文压缩、多用户认证。

**待产品决策**：通知渠道默认值（ntfy vs webhook）、cron 展示时区、`maxConcurrentRuns` 终值、定时会话归档策略。

**架构性限制**：单用户、无内置鉴权（依赖 Tailscale）；会话全量载入内存；SSE 重放只覆盖内存窗口；重启/裁剪造成的缺口由 `reset` + 会话快照重建，不再逐条回放历史流式细节。

**隔离工作树边界**：创建/移除/审阅已实现；自动合并未实现（有意保持手动，避免服务端改写用户仓库），孤儿 worktree（会话被直接删除时）需人工 `git worktree prune`。

**远程审批（P2，已上线）**：仅 `copilot-acp`（Copilot ACP，public preview）支持。长驻 `copilot --acp --stdio` 按会话复用，`initialize → session/load（失败回退 session/new）→ session/prompt`；`session/request_permission` 转为 SSE `approval_request`，手机卡片或 Mission Control 批准/拒绝，120s 超时自动拒绝（`expired/timeout`）；部署关闭时挂起审批落为 `cancelled/deploy`，启动时遗留 `pending` 标记 `expired/server_restart`。限制：模型/thinking/sandbox 在进程启动时固定、附件与 rewind 不支持；Claude 2.1.346 无 CLI 审批回调、`claude-agent-acp` 未安装，Codex/Pi 无 ACP adapter，三家 `ask` 下非只读操作仍直接失败并提示“不支持远程审批”。详见 `PLAN-control-plane.md` P2 生产实现一节。

## 24. 常用运维命令

```bash
# 状态 / 日志
systemctl --user status pi-remote.service
journalctl --user -u pi-remote.service -f
# 健康 / 用量
curl -s http://100.80.13.37:4020/api/health -H 'x-forwarded-proto: https'
curl -s 'http://100.80.13.37:4020/api/usage?days=7' -H 'x-forwarded-proto: https'
# 数据文件
ls -l ~/.pi/pi-remote/
# Tailscale 服务映射
tailscale serve status
```

---

*本文档随实现同步维护。修改 server/adapters/UI 行为时，应同时更新对应章节与“验证清单”。*




