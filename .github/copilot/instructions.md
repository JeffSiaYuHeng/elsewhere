# Elsewhere Project Instructions

This is `Elsewhere` (repo directory `pi-remote`), a Node.js/ESM-based multi-CLI remote workbench: a Tailscale-hosted web chat that drives Pi, Claude, Codex and Copilot adapters, plus shared browser automation.

## Architecture
- `server.mjs`: Main application server (sessions, SSE, STT proxy, settings).
- `browser-manager.mjs`, `browser-mcp.mjs`, `browser-tools.mjs`: Browser automation and MCP tools.
- `adapters/`: CLI providers (pi, claude, codex, copilot).
- `skills/`, `web/`: Agent skills and the React frontend.

## Guidelines
- Use ES modules (`.mjs`).
- Follow clean, robust asynchronous Node.js patterns.
- Ensure proper error handling and concise logging.
