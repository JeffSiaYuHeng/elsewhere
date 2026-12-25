---
name: elsewhere
description: Delegate parallel coding tasks (with Git worktree isolation) to Pi/Claude/Codex/Copilot on jsyh, request mobile/web human approvals, and control takeover-capable Playwright browser sessions via the Elsewhere MCP server.
---

# Elsewhere MCP Skill

You have access to the **Elsewhere** control plane running on `jsyh` via the `elsewhere` MCP server.

## When to use Elsewhere MCP

1. **Parallel / Background Delegation (`elsewhere_run_task`)**
   - When a task can run in parallel (e.g., separate branch/feature, long test suite, second opinion from Codex/Claude/Copilot), call `elsewhere_run_task` with `use_worktree: true` so it never collides with your working tree.
   - Poll progress with `elsewhere_get_task` and abort with `elsewhere_abort_task` if needed.

2. **Mobile Human-in-the-Loop Approval (`elsewhere_request_approval`)**
   - Before running destructive, production-deploy, or external-billing actions when the user is away from the terminal, call `elsewhere_request_approval` to push an approval card to their phone PWA.

3. **Takeover-Capable Browser (`elsewhere_browser_open` / `elsewhere_browser_action` / `elsewhere_browser_close`)**
   - Use this when automating a site that requires persistent login, 2FA, payment, or CAPTCHA human takeover.
   - `elsewhere_browser_open` returns a `takeover_url` that you can hand to the user so they can take over directly from their phone or desktop browser, then resume automation.
   - Always call `elsewhere_browser_close` when finished to free Chromium memory.

4. **Control Plane Visibility (`elsewhere_list_missions`, `elsewhere_list_adapters`, `elsewhere_list_sessions`)**
   - Inspect running/queued jobs, available CLI models, and recent sessions across the host.
