# Elsewhere 控制平面路线图（2026-12-13）

> 目标：把 Elsewhere 从“远程单会话聊天”推进到“个人 Agent 控制平面”。
> 原则：每一步都能独立部署、独立回滚；不引入运行时 npm 依赖；ACP 先 spike 再按 capability 接入（已产品化）；不动多租户 / 自有 agent loop。

## 总览

| 阶段 | 内容 | 风险 | 状态 |
| --- | --- | --- | --- |
| P0a | SSE 重连状态重建（gap detection + snapshot resync） | 低 | 已完成（2026-12-13） |
| P0b | Mission Control 总览面板 | 低 | 已完成（2026-12-13） |
| P1 | Git Worktree 隔离工作区（创建/审阅/清理；合并手动） | 中 | 已完成（2026-12-13） |
| P2 | 远程审批 / ACP transport（capability-gated） | 高 | 已完成（2026-12-13）：Copilot ACP 长驻传输 + 远程审批上线 |

---

## P0a：SSE 重连状态重建

### 问题

- 事件仓库是进程内内存（`sessionEvents`），服务重启后清空，但客户端仍带 `since=<旧 seq>` 重连。
- 服务端仅在 `since > 0 && log.length > 0` 时回放；重启后 log 为空，**不回放也不提示**。
- 客户端 `connected` 只按 `running` 修正转圈状态，消息内容停留在断线前，必须手动刷新。
- 事件被上限（2000 条 / 2MB）裁剪时同理：缺失区间被静默跳过。

### 方案

1. 新增纯函数 `server/events.mjs: replayReset(since, log, seq)`，判定“该客户端已经错过无法回放的事件”。
   - `since <= 0` → false（首连，历史由 GET session 提供）。
   - `since > seq` → true（服务端 seq 重置，必然重启过）。
   - `log` 为空 → true。
   - `since < oldest - 1` → true（缺口被裁剪）。
2. `connected` 事件新增 `oldestSeq` 与 `reset`；正常重连行为不变。
3. 客户端收到 `reset: true`：关闭旧 EventSource，重新 `GET /api/sessions/:id`（最多 200 条），以快照覆盖消息、`lastSeq = latestSeq`，再以新 `since` 重连。事件回放兜住快照之后的新增内容。
4. 不新增持久化，不改事件裁剪策略。

### 验收

- 单测覆盖 5 种 `replayReset` 边界。
- 本地重启服务后，浏览器不刷新：消息尾部恢复、转圈状态与服务端一致。
- 正常断网重连（服务端未重启）不触发快照，不丢事件、不重复。

---

## P0b：Mission Control

### 目标

一个手机可用的总览屏：现在在跑什么、卡在哪、排了什么、接下来会自动跑什么、最近失败。

### 数据（`GET /api/mission-control`）

- `stats`：会话总数 / 未读 / 归档 / 运行中 / 排队消息数 / 近 24h 失败数 / 启用计划数。
- `runs[]`：`sessionId, runId, title, cwd, cli, model, permissionMode, phase, statusText, startedAt, queueLength, autoResumed`。
- `queues[]`：`sessionId, title, cwd, count, preview[]`（最多 2 条）。
- `failures[]`（近 24h，最多 20）：`sessionId, title, msgId, ts, phase, reason, cli, cwd`。
- `schedules[]`：公开字段（**不含 prompt**），启用在前，按下一次执行排序。
- `health`：uptime、RSS、磁盘、deploying、maxConcurrentRuns、hostname、serverNow。

### UI

- 顶栏新增 Activity 图标入口（运行中显示脉冲点），桌面与移动端一致。
- 全屏覆盖层（独立滚动、Esc 关闭、打开时聚焦关闭按钮），每 5s 拉取一次，页面隐藏时暂停。
- 分区：运行中（阶段、状态文案、已运行时长、cwd、CLI/模型/权限、队列数）→ 排队 → 计划任务 → 近 24h 失败/中断 → 服务健康。
- 点击运行中/排队/失败条目直接打开对应会话；失败条目定位到消息。
- 类型沿用全局 13–15px 紧凑字号，不引入新依赖。

### 验收

- `curl` 返回结构与类型一致；运行中、排队、失败、计划四类均有真实数据。
- tsc / build / 单测 / node --check 全过；部署后真实会话显示正确。

---

## P1：Git Worktree 隔离工作区

### 目标

让多个 agent 在同一仓库上并行而不互相踩文件；同时给“自动恢复”和未来的审批一个安全的执行边界。

### 设计要点

- 新建会话时可选“隔离工作区”（默认关闭）。开启后：
  - 在 `<repo>/.elsewhere/worktrees/<sessionId>` 创建 worktree，分支 `elsewhere/<sessionId前8位>`；
  - 会话 `cwd` 指向 worktree，`workspaceRoot` 保留主仓库路径；
  - changes / revert / snapshots / rewind 全部基于 `cwd`，天然生效；
  - 结束或归档时提示“合并 / 保留 / 删除”；删除必须显式确认，并先检查未提交改动。
- 非 git 目录、bare 仓库、worktree 创建失败时回退为主目录并明确提示，不阻塞会话。
- 磁盘：worktree 计入健康检查；默认不自动删除，提供 `git worktree prune` 说明。
- 不改 provider session 逻辑；Claude/Codex 等在 worktree 中 resume 无影响。

### 验收

- 两个会话同仓库并行修改，互不覆盖；changes 面板只显示各自 worktree。
- 删除 worktree 前有未提交改动探测与二次确认；分支保留。
- 非 git 目录创建会话行为不变。

### 实现结果（2026-12-13）

- 新建会话支持 `isolate:true`；worktree 位于 `~/.pi/pi-remote/worktrees/<id前8位>`，分支 `elsewhere/<id前8位>`。
- 会话记录 `workspaceRoot` / `worktree`；changes/revert/快照/rewind 自动作用域到 worktree。
- `DELETE /api/sessions/:id/worktree` 两步确认，移除后保留分支、cwd 回到仓库根。
- 自动合并**明确不做**：UI 提供合并命令复制，由用户在主仓库处理冲突；避免服务端不可逆改写。
- 实测：临时仓库创建 → 审阅 → 脏文件探测 → 确认移除 → 分支保留、会话回落，全部通过。

---

## P2：远程审批 / ACP transport（Human-in-the-loop）

### 目标

危险工具调用在手机上批准/拒绝，超时默认拒绝；优先支持 ACP（Copilot 已验证，Claude/Codex/Pi 按适配器能力接入），没有可靠审批通道的 CLI 明确降级为“无法远程审批”。

### 设计要点（原始方案，Spike 后以 ACP transport 为准）

- 能力位：`interactiveApproval: boolean`，在 adapter 能力矩阵中显式声明。
- 审批记录：`{id, sessionId, runId, toolName, argsPreview, risk, createdAt, expiresAt, status}`，落盘 `approvals.json`（0600）。
- 流程：审批触发 → 服务器暂停该 run（不杀进程）→ SSE `approval_request` + 通知（复用 notifier，带深链）→ `POST /api/approvals/:id` 批准/拒绝 → 通过审批通道回传 → 继续/终止。Spike 后确认：触发点改为 ACP `session/request_permission`，不是一次性 adapter 的返回值。
- 超时（默认 120s）→ 自动拒绝，run 以 `denied` 原因结束；部署关闭时全部按拒绝处理。
- UI：聊天内审批卡片 + Mission Control 顶部待审批计数；拒绝需二次确认。
- 安全：审批接口只接受本地/Tailscale 来源（与现有部署边界一致）；参数预览经 `sanitizeDiagnostics` 脱敏。

### 风险

- ACP 需要长驻进程、进程监督与重启恢复；Copilot ACP 为 public preview，且工具过滤/effort/sandbox 等选项在进程启动时固定。
- Claude/Codex/Pi 的 ACP 支持依赖各自 adapter，需逐个验证；长时间挂起审批需要超时与部署清理，否则会阻塞并发额度。

### Spike 结论（2026-12-13）：CLI 审批回调不可用，ACP 可行

#### 1. Claude CLI 现状（未变）

- 已安装 Claude Code 2.1.346：`--help` 只有 `--permission-prompts host|none`；文中提到的 `--permission-prompt-tool` 属于 SDK host（Agent SDK）能力，CLI 没有该参数。
- 当前 adapter 以 `-p --output-format stream-json` 一次性消费 stdout，没有 stdin 控制通道；要实现暂停-批准-继续，需要接入 SDK 的控制协议或 ACP，属于独立工程。
- 因此不能按原 P2 在现有 Claude 一次性 adapter 上直接加审批；不落半成品。

#### 2. Copilot 原生 ACP 验证（已完成，lab-only）

- 环境：jsyh，Copilot CLI 1.0.125，Node v26.12.0；ACP over stdio，NDJSON；零依赖客户端 `/tmp/acp-spike/acp-spike.mjs`。未修改 `~/apps/pi-remote`，未重启服务。
- 方法：`copilot --acp --stdio` → `initialize`（`protocolVersion: 1`，`clientCapabilities: {}`）→ `session/new`（`cwd`，`mcpServers: []`）→ `session/prompt`（要求用 shell 创建 `proof.txt`，内容 `ok`）→ 观察 `session/request_permission` → 按模式响应 → 等待 `session/prompt` 的 `stopReason`。
- 三条路径：

| 路径 | 决策 | 工具状态 | `proof.txt` | `stopReason` | prompt 轮耗时 |
| --- | --- | --- | --- | --- | --- |
| allow | 选 `allow_once` | `completed` | 存在，内容 `ok` | `end_turn` | 7.4s（总 9.8s） |
| reject | 选 `reject_once` | `failed` | 不存在 | `end_turn` | 5.7s（总 7.9s） |
| cancel | 挂起审批时发 `session/cancel`，并回 `outcome: cancelled` | `pending` | 不存在 | `cancelled` | 5.8s（总 8.2s） |

- 握手返回：`agentInfo` 为 Copilot 1.0.125；能力含 `loadSession: true`、`sessionCapabilities: {close, list}`、prompt `image/embeddedContext`、MCP `http/sse`；`authMethods` 含 `copilot-login`。机器已有 keyring 登录，`session/new` 未触发登录挑战；spike 未读取或修改凭据。
- 审批载荷：`kind: "execute"`，`title: "printf 'ok' > proof.txt"`，`rawInput: {command, commands:["printf"]}`；选项为 `allow_once`、`allow_always`、`reject_once`（本次未提供 `reject_always`）。客户端必须按 `kind` 选，不能假设固定 `optionId`。
- 客户端声明 `clientCapabilities: {}` 时，Copilot 自己执行工具，不需要实现 `fs/*` 或 `terminal/*`；审批适配层可以保持很小。
- `session/update` 实际出现：`available_commands_update`、`config_option_update`、`session_info_update`、`usage_update`、`tool_call`、`tool_call_update`、`agent_message_chunk`。工具进度与文本流可映射到现有 SSE/消息模型。
- 两个语义差异：
  - **拒绝不等于取消**：`reject_once` 后工具 `failed`、agent 文本为 “Operation cancelled by user”，但 `stopReason` 仍是 `end_turn`；只有 `session/cancel` 才返回 `cancelled`。UI 的“已拒绝”必须来自工具状态/审批记录，不能只看 `stopReason`。
  - **ACP server 选项是进程级**：工具过滤、effort、sandbox 等在启动 `copilot --acp` 时固定，`session/new` 只能传 `cwd` 与 `mcpServers`。现有 `ask/auto/full` 的“是否询问”可在客户端用 `request_permission` 决策实现，但“允许哪些工具”若要按会话变化，需要独立进程或接受服务级默认。
- 跨进程恢复（补充验证）：进程 A `session/new` 后写入口令 BANANA（回答 `OK`）并退出；进程 B 重新 `initialize → session/load(sessionId, cwd, mcpServers: [])`，收到 `user_message_chunk` + `agent_message_chunk` 历史回放，再提问口令，回答 `BANANA`（agentText 为 `OKBANANA`，含回放内容）。create 7.9s、load 18.6s（含回放）。说明协议层 `session/load` 可跨进程恢复上下文；产品级进程监督/重连仍需实测。
- 公开预览：Copilot ACP 仍为 public preview，协议/字段可能变化。
- 未验证：同进程多会话/并发审批、长命令中断、Claude/Codex/Pi adapter、MCP、图片 prompt、移动端审批 UX；`session/load` 已验证协议层，但未验证 Elsewhere 部署重启时的 supervisor 行为。
- 本机未安装 `claude-agent-acp` 或 `gemini`，因此本轮只验证了 Copilot 原生 ACP，未做第二家适配器验证。

#### 3. P2 修订建议：ACP transport（capability-gated）

P2 重定义为“给支持 ACP 的 CLI 增加一条长驻传输通道”，先 Copilot，后 Claude/Codex/Pi；不改造现有一次性 adapter，也不做通用 agent loop。

1. **P2a 传输层**：零依赖 ACP 客户端 + 进程监督；按会话启动/复用 `copilot --acp --stdio`；保存 `acpSessionId`；把 `session/update` 映射到现有消息/SSE；服务重启时用 `session/load` 回放（lab 已验证跨进程可恢复上下文），失败则回退为普通新会话。
2. **P2b 审批流**：`session/request_permission` → SSE `approval_request`（含脱敏后的 `kind/title/rawInput/locations` 与选项）→ 手机审批卡片 + Mission Control 待审批计数 → `POST /api/approvals/:id` → 回传 `selected`/`cancelled`；超时默认拒绝或取消；部署关闭时取消所有挂起审批。接口只接受本地/Tailscale 来源，预览必须经 `sanitizeDiagnostics` 脱敏。
3. **P2c 其他 CLI**：Claude 先做 `claude-agent-acp` 隔离 spike，再决定是否接入；Codex/Pi 同理。没有可靠 ACP/控制协议的 CLI 继续用现有一次性 adapter，并明确显示“不支持远程审批”。
4. **护栏**：不在传输层验证前新增 approvals 存储/空 UI；进程数受 `maxConcurrentRuns` 约束；不引入运行时 npm 依赖；worktree 会话的 ACP 进程 cwd 必须指向 worktree；上线前跑 `node --check`、`tsc --noEmit`、`npm run build`、`npm test`，并做重启恢复与并发审批实测。

**当前决定（已被下一节实现取代）**：P2 原计划不进入生产实现；2026-12-13 用户确认单用户前提下直接完成 P2，实际落地见下节。

#### 4. 生产实现（2026-12-13，已上线）

按 P2a/P2b 落地，P2c 保持未做（无第二家 ACP adapter）。

1. **传输层：`adapters/acp.mjs`（新）**
   - 零依赖 ACP 客户端，NDJSON over stdio；每个会话一个 `copilot --acp --stdio` 长驻进程，按会话复用，空闲 10 分钟关闭。
   - `initialize(protocolVersion:1, clientCapabilities:{})` → 有 `session.adapterState.acpSessionId` 时 `session/load`（失败回退 `session/new`）→ `session/prompt`。
   - 把 `session/update` 映射到既有 emit：`agent_message_chunk`→text、`agent_thought_chunk`→thinking、`tool_call(_update)`→tool start/update/end、`usage_update`→usage。
   - 新注册适配器 id `copilot-acp`，transport `acp`，`capabilities.interactiveApproval: true`、`stop:'cancel'`；模型/thinking 由进程启动参数决定（`auto`/off），附件与 rewind 不支持。
   - 服务器新增 managed 运行契约：`runTurn` 可返回 `{proc, managed:true, done, cancel}`；`serve` 用 `handle.done` 终局、`handle.cancel()` 中断，legacy 一次性 adapter 路径完全不变。
   - 清理：cwd 切换、rewind、删除会话、shutdown、空闲超时都会关闭连接；`rewindSession` 清空 `acpSessionId/providerSessionId`。

2. **审批流：`server/approvals.mjs`（新）+ 路由 + UI**
   - `ApprovalStore`：内存待决记录 + resolver promise；120s 超时按拒绝处理（`expired/timeout`）；`cancelForRun / cancelAll`；启动时把遗留 `pending` 标记为 `expired/server_restart`。
   - 持久化 `~/.pi/pi-remote/approvals.json`：0600、原子写、仅保留最近 200 条；不含任何凭据。
   - 审批载荷来自 ACP `session/request_permission`（`kind/title/rawInput/locations/options`），预览经 `sanitizeDiagnostics` 脱敏并截断 2000 字。
   - 决策映射：approve→优先 `allow_once`、reject→优先 `reject_once`、cancel→`outcome:cancelled`；选项缺失时回退到任意 allow/reject，绝不伪造 optionId。
   - 运行期：审批挂起时 run phase 置 `waiting_input`；批准后恢复 `running_tool`；`finalizeRun` 先 `cancelForRun`，防止悬挂审批占用并发额度。
   - SSE：`approval_request` / `approval_resolved`（复用事件库，seq 去重）；通知复用 webhook/ntfy，带深链与会话标题。
   - API：`GET /api/approvals`（返回 `{approvals, timeoutMs}`）、`POST /api/approvals/:id`（`approve|reject|cancel`，404/409/400 明确）；`GET /api/sessions/:id` 附带 `approvals`；Mission Control 快照含 `stats.pendingApprovals` 与列表。
   - UI：聊天内 `ApprovalCard`（倒计时、kind、脱敏预览、路径、批准/拒绝）、Mission Control 待审批区与计数；仅对 `capabilities.interactiveApproval` 的会话显示远程审批说明。

3. **实测（jsyh 线上，2026-12-13）**
   - 隔离 lab（adapter 直连）：approve→工具 `completed`、文件内容 `ok`；reject→工具 `failed`、无文件；cancel→`stopReason:cancelled`，均无 error 事件。
   - Live E2E（经 HTTP+SSE）：approve 与 reject 各 1 次审批，`approval_request → POST /api/approvals/:id → approval_resolved → run_end` 全链路通过；approve 后 `proof-live.txt`=`ok`，reject 后工具 `error` 且无文件；两次后 `GET /api/approvals` 与 Mission Control `pendingApprovals` 均归零。
   - 重启清理：挂起审批时重启服务 → 关闭阶段落盘为 `cancelled/deploy`，重启后 `GET /api/approvals` 为空；被中断的 run 自动恢复（既有机制）并重新发起审批；abort/删除会话会取消其审批。
   - 超时：线上 E2E 挂起 120s 不决策 → `expired/timeout`，工具 `error`、无文件、`run_end` 正常、列表归零；store 另有 25ms 超时单测。
   - 门禁：`npm run check`、31 个单测、`tsc --noEmit`、Vite build 全部通过；bundle 已部署并被服务直接托管。

4. **未完成 / 边界**
   - P2c：Claude Code 2.1.346 无 CLI 审批回调，`claude-agent-acp` 未安装；Codex/Pi 无 ACP adapter。三家继续用一次性 adapter，`ask` 下非只读操作直接失败，并明确“不支持远程审批”。
   - Copilot ACP 为 public preview；模型选择/effort/sandbox 在进程启动时固定，会话内不可切换；附件不支持。
   - 单用户、无内置鉴权（依赖 Tailscale 边界）；审批接口同样只依赖该边界，未加多用户授权。

### 验收

- 支持 ACP 的会话触发 `session/request_permission` → 手机收到通知 → 批准后工具继续、拒绝后工具失败且不产生副作用；取消时 `stopReason=cancelled`。
- 超时自动拒绝；部署重启时无悬挂审批；不支持 ACP 的 CLI 不显示审批开关并明确说明。
- 进程重启后能用 `session/load` 恢复 ACP 会话，或安全回退为新会话；worktree 会话的 ACP cwd 不越界。

---

## 工程护栏

- 每次部署前：`node --check server.mjs && node --check server/cron.mjs`、`npx tsc --noEmit`、`npm run build`、`npm test`。
- 新增文件保持无第三方依赖；新持久化文件 0600、原子写。
- 破坏性操作（worktree 删除、批量迁移）必须显式确认并先备份。
- 本文件随实现推进更新“状态”和“进度记录”。

## 进度记录

- 2026-12-13：计划创建；P0 开始。
- 2026-12-13：P0a 完成。新增 `server/events.mjs`（`replayReset`）、`connected.reset/oldestSeq`、客户端快照重建；5 个边界单测。
- 2026-12-13：P0b 完成。新增 `server/mission.mjs` + `GET /api/mission-control` + `MissionControl.tsx` + 顶栏入口；线上返回真实数据。
- 2026-12-13：P1 完成（不含自动合并）。新增 `server/worktree.mjs`、创建开关、WorktreeSheet、两步清理；线上临时仓库验收通过。
- 2026-12-13：P2 spike 完成（lab-only）。Copilot CLI 1.0.125 原生 ACP：`initialize → session/new → session/prompt → session/request_permission` 的 allow/reject/cancel 三条路径全部通过；零依赖客户端在 `/tmp/acp-spike/acp-spike.mjs`，未改 `~/apps/pi-remote`、未重启服务。Claude CLI 2.1.346 仍无审批回调；`claude-agent-acp`/`gemini` 未安装，未做第二家验证。
- 2026-12-13：ACP 跨进程恢复验证通过。新进程 `session/load` 重放上一轮 user/agent 消息并保留上下文（口令 BANANA 可答出）；产品级 supervisor 重启仍未测。
- 2026-12-13：P2 重定义为 ACP transport（P2a 传输层 / P2b 审批流 / P2c 其他 CLI）；生产实现待立项；本轮未新增 approvals 存储或 UI。
- 2026-12-13：P2a/P2b 实现并上线。新增 `adapters/acp.mjs`（长驻 Copilot ACP、`session/load` 恢复、managed run 契约）、`server/approvals.mjs`（超时/取消/重启清理、0600 落盘）、`GET/POST /api/approvals`、SSE `approval_request/resolved`、`ApprovalCard` + Mission Control 审批区。Lab 与线上 E2E 的 approve/reject 全链路、重启清理、abort 取消均通过；Claude/Codex/Pi 未接入 ACP。
- 门禁（2026-12-13 P2 部署）：`npm run check`、31 个单测、`tsc --noEmit`、Vite build 全部通过；部署后 `/api/config` 出现 `copilot-acp`（`interactiveApproval:true`），bundle `index-C-t4SWcg.js` 已托管。
