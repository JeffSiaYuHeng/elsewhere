---
name: workbench-browser
description: Use the workbench built-in browser bound to this conversation to navigate sites, fill forms, verify results, switch tabs, and hand off manual takeover.
---

# Workbench Built-in Browser

You have access to a persistent Chromium browser bound to this conversation (shared across refreshes and provider switches).

## Entrypoints
- **MCP tools** (preferred when present): `browser_open`, `browser_read`, `browser_click`, `browser_fill`, `browser_wait`, `browser_verify`, `browser_switch_tab`, `browser_screenshot`, `browser_request_takeover`.
- **Shell CLI** (when only shell is available): `wb-browser <state|snapshot|navigate|click|fill|select|verify|switch-tab|takeover>` (returns JSON; automatically bound to this run via `WB_RUN_TOKEN`).

## Required Workflow: Observe → Act → Verify
1. **Observe first**: Call `browser_read` (or `wb-browser snapshot`) to get `tabId`, `url`, `observationVersion`, `elements` (`e1`, `e2`…), and `lastCheckpoint`. If switching from another provider, read state first to see what is already open and verified.
2. **Act with bindings**: Pass `tabId` and `observationVersion` on `browser_click` / `browser_fill`. On business objects (e.g., an order row), pass `precondition` to verify the expected ID/value before clicking. Set `isCommit: true` when submitting a form.
   - If you get `STALE_OBSERVATION` or `PRECONDITION_FAILED`, call `browser_read` again before retrying.
3. **Verify independently**: After submitting or navigating, call `browser_verify` (`url`, `text`, `elementState`, or `formValue`, with `recordId` when checking a unique ID) to collect actual observed evidence.

## Uncertain Results & Manual Takeover
- **Never blindly resubmit** after a timeout or disconnect (`NEEDS_VERIFICATION`). First run a read-only `browser_verify` or check the target record in the admin/confirmation tab; only retry if confirmed not submitted.
- **Login / MFA / CAPTCHA**: Call `browser_request_takeover` with a clear reason and stop browser actions. After the user hands back control, call `browser_read` to inspect what the user completed before continuing.
