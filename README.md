<div align="center">

# Elsewhere

**A mobile-first remote control plane, MCP orchestrator, and takeover-capable browser workbench for your AI coding agents.**

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-000000?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![React 19](https://img.shields.io/badge/React-19-000000?style=flat-square&logo=react&logoColor=61DAFB)](https://react.dev)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20Stdio-000000?style=flat-square)](https://modelcontextprotocol.io)
[![Tests](https://img.shields.io/badge/Unit%20Tests-57%20Passing-2F7D4C?style=flat-square)](#-testing)

*Run, monitor, approve, and resume **Antigravity, Claude Code, Codex, Pi, and GitHub Copilot** from anywhere — designed with Material Design 3 surface hierarchy, Ant Design engineering clarity, and pure-black / warm-paper minimalism.*

</div>

---

## Why Elsewhere?

Modern AI coding workflows quickly turn into terminal tab chaos across multiple CLIs, repositories, and devices. Elsewhere unifies them behind one lightweight host daemon and mobile-ready PWA:

| Capability | What It Does |
| :--- | :--- |
| **6 Native CLI Adapters** | First-class support for **Antigravity (`agy`)**, **Claude Code**, **Codex**, **Pi**, **GitHub Copilot**, and **Copilot ACP** with contract-tested stream parsers. |
| **External Session Discovery & Import** | Read-only discovery of existing sessions from `~/.gemini/antigravity`, `~/.claude`, `~/.codex`, and `~/.pi` — import into Elsewhere and resume natively via `--resume` without touching original files. |
| **MCP Server (HTTP + Stdio)** | Exposes 12 standardized MCP tools (`POST /mcp` + zero-cold-start `bin/elsewhere-mcp`) so any agent can delegate worktree tasks, request mobile approvals, or drive the takeover browser. |
| **Takeover Browser (Playwright)** | Live browser streaming with one-tap **Human Takeover** on phone or desktop for 2FA/logins/CAPTCHAs, plus an automatic 15-minute **Idle Reaper** (0 MB RAM when idle). |
| **Git Worktree Lifecycle** | Isolate parallel agent tasks in dedicated Git worktrees, inspect diffs, auto-commit + merge back, and clean up branches in one flow. |
| **Voice Input (Dual-Mode STT)** | Live 60fps Web Audio reactive waveform with dual-protocol transcription: **Gemini Multimodal Audio** (`gemini-3.5-flash-lite` / `gemini-3.5-flash`) or OpenAI/Groq **Whisper** (`/audio/transcriptions`). |
| **Unified API Key Manager** | Securely manage masked credentials (`0600` atomic writes, never echoed in plaintext) across Elsewhere, Pi, Claude Code, Codex, and Copilot with live gateway latency testing. |
| **Herdr-Style External Hooks** | Lightweight `bin/elsewhere-hook` lets any external terminal or `tmux` pane report `working / idle / blocked` status into Mission Control. |

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients["Clients & External Agents"]
    PWA["Mobile / Desktop PWA<br/>(React 19 + Tailwind v4)"]
    MCP_C["Claude / Codex / Pi / Agy<br/>(via MCP Stdio or HTTP)"]
    HOOK["External Terminals / tmux<br/>(bin/elsewhere-hook)"]
  end

  subgraph Core["Elsewhere Host Daemon (Node.js)"]
    API["HTTP + SSE Replay + Auth Guard"]
    MCP["MCP Server (/mcp · 12 Tools)"]
    DISC["External Session Discovery<br/>(Read-Only Indexer)"]
    WT["Git Worktree Manager<br/>(Create · Diff · Merge · Clean)"]
    STT["Dual-Mode STT & LLM Helper<br/>(Gemini Multimodal / Whisper)"]
    BR["Playwright Browser Manager<br/>(Live Takeover + 15m Idle Reaper)"]
    CRED["Provider Credentials Manager<br/>(0600 Atomic · Masked)"]
  end

  subgraph CLIs["Local Coding CLIs"]
    A1["Antigravity · Claude · Codex · Pi · Copilot"]
  end

  PWA --> API
  MCP_C --> MCP
  HOOK --> API
  API --> DISC & WT & STT & BR & CRED & A1
  MCP --> A1 & BR & DISC
```

---

## Quick Start

### 1. Install & Build

```bash
git clone https://github.com/JeffSiaYuHeng/elsewhere.git
cd elsewhere
npm install
(cd web && npm install && npm run build)
```

### 2. Run the Server

```bash
HOST=127.0.0.1 PORT=4020 PUBLIC_ORIGIN=http://127.0.0.1:4020 node server.mjs
```

> **Optional Token Auth**: Set `ELSEWHERE_TOKEN=<your-secret>` to protect all `/api/*` and `/mcp` endpoints with Bearer token & `HttpOnly` cookie authentication.

### 3. Register Elsewhere MCP Across Local Agents

```bash
npm run mcp:install
```

This automatically registers `bin/elsewhere-mcp` and installs the `elsewhere` agent skill for **Claude Code** (`~/.claude.json`), **Codex** (`~/.codex/config.toml`), **Pi** (`~/.pi/agent/mcp.json`), and `~/.agents/skills/elsewhere/SKILL.md`.

### 4. Report External Terminal Status (Optional)

```bash
./bin/elsewhere-hook working "Refactoring auth middleware" --agent claude
./bin/elsewhere-hook blocked "Waiting for approval"
./bin/elsewhere-hook idle
```

---

## Design System & UX Craft

Elsewhere's frontend follows a cohesive **Material Design 3 × Ant Design** engineering aesthetic:
- **Tonal Surface Hierarchy**: Pure-black dark mode (`#000000 → #0C0C0C → #141414 → #1C1C1F`) and warm-paper light mode (`#F7F5F0 → #FBF9F5`) with concentric `14px / 8px` radii.
- **Typography**: `DM Sans` + `Noto Sans SC` for UI, `Space Mono` with `tabular-nums` for timers, latency, tool calls, and tokens.
- **Smooth Motion Physics**: Fade-first transitions, CSS Grid `0fr → 1fr` zero-jump accordions (`.smooth-collapse`), **Skeleton Loading + Staggered Reveal** (45ms cadence), and a live Web Audio `AnalyserNode` voice waveform.

---

## Testing

```bash
npm run check   # Syntax verification across all 24 server, adapter, and bin modules
npm test        # 57 unit & provider contract regression tests
```

---

## Project Structure

```text
elsewhere/
├── server.mjs                      # HTTP/SSE server entry & assembly
├── server/
│   ├── auth.mjs                    # Optional Bearer / Cookie auth guard
│   ├── mcp.mjs                     # Streamable HTTP & Stdio MCP server (12 tools)
│   ├── llm-helper.mjs              # Auto-title & run summary with fallback
│   ├── worktree.mjs                # Git worktree create / status / merge / cleanup
│   ├── routes/v2-routes.mjs        # External sessions, Spaces, Credentials, Worktree APIs
│   └── services/
│       ├── discovery.mjs           # Read-only Agy / Claude / Codex / Pi session scanner
│       ├── stt.mjs                 # Dual-mode Gemini Multimodal + Whisper STT
│       ├── credentials.mjs         # Unified 0600 masked API key & provider manager
│       ├── agent-hooks.mjs         # Herdr-style external terminal state registry
│       ├── settings-store.mjs      # Persistent app & gateway settings
│       └── notifier.mjs            # Webhook / ntfy / approval push notifications
├── adapters/                       # Antigravity, Claude, Codex, Pi, Copilot, ACP
├── browser-manager.mjs             # Playwright takeover browser + 15m idle reaper
├── bin/                            # elsewhere-mcp, elsewhere-mcp-install, elsewhere-hook
├── web/                            # React 19 + Vite + Tailwind v4 PWA
└── test/                           # 57 unit & contract regression tests
```

---

## License

MIT
