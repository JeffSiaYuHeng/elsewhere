/**
 * Unified v1 Built-in Browser tool definitions shared by:
 *  - Stdio MCP server (browser-mcp.mjs)
 *  - Direct model API provider adapters (OpenAI/Anthropic/Gemini function tools)
 */
export const BROWSER_TOOL_DEFINITIONS = [
  {
    name: 'browser_open',
    description: 'Open a URL in the current conversation built-in browser (or in a new tab).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Target URL to open (e.g. https://example.com)' },
        tabId: { type: 'string', description: 'Optional existing tabId to navigate' },
        newTab: { type: 'boolean', description: 'If true, open URL in a new tab' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_read',
    description:
      'Read structured page state (tabId, url, title, observationVersion, interactive element refs e1..eN, and last confirmed checkpoint). Always call before clicking/filling.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'string', description: 'Optional tabId to read (defaults to agent-bound tab)' },
      },
    },
  },
  {
    name: 'browser_click',
    description:
      'Click an element using semantic locator (ref, role+name, label, text, or selector). Pass tabId and observationVersion from browser_read. Use precondition for business-object checks and isCommit=true for form submissions.',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'object',
          description: 'Locator: { ref }, { role, name }, { label }, { text }, or { selector }',
        },
        tabId: { type: 'string' },
        observationVersion: { type: 'number' },
        precondition: {
          type: 'object',
          description: 'Optional pre-check: { type: "formValue"|"text"|"url"|"elementState", target?, expected }',
        },
        waitFor: {
          type: 'object',
          description: 'Optional post-click wait: { text?, url?, target?, timeout? }',
        },
        isCommit: { type: 'boolean', description: 'True when submitting a form or mutating state' },
        label: { type: 'string', description: 'Short human-readable step description' },
      },
      required: ['target'],
    },
  },
  {
    name: 'browser_fill',
    description:
      'Fill an input/textarea or select a dropdown option. Pass tabId and observationVersion from browser_read.',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'object',
          description: 'Locator: { ref }, { label }, { placeholder }, { role, name }, or { selector }',
        },
        value: { type: 'string', description: 'Value to fill or select' },
        select: { type: 'boolean', description: 'Set true for <select> dropdowns' },
        tabId: { type: 'string' },
        observationVersion: { type: 'number' },
        precondition: { type: 'object' },
      },
      required: ['target', 'value'],
    },
  },
  {
    name: 'browser_wait',
    description: 'Wait for an explicit page condition (URL substring, visible text, element, or ms).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        text: { type: 'string' },
        target: { type: 'object' },
        ms: { type: 'number' },
        timeout: { type: 'number' },
        tabId: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_verify',
    description:
      'Independent read-only verification returning actual observed evidence (URL, visible text, element state, or form value). Use after actions or after disconnect/timeout before retrying.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['url', 'text', 'elementState', 'formValue'] },
        expected: { type: 'string' },
        target: { type: 'object' },
        tabId: { type: 'string' },
        recordId: { type: 'string', description: 'Optional unique business record/order ID being verified' },
        stepId: { type: 'string' },
      },
      required: ['type', 'expected'],
    },
  },
  {
    name: 'browser_switch_tab',
    description: 'Switch the agent-bound tab to another open tabId (e.g. t1, t2).',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'string' },
      },
      required: ['tabId'],
    },
  },
  {
    name: 'browser_screenshot',
    description: 'Capture a fresh screenshot preview of the current tab when visual inspection is needed.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_request_takeover',
    description:
      'Pause browser automation and request manual user takeover (for login, MFA, CAPTCHA, or sensitive confirmation). Stop operating until the user releases control.',
    inputSchema: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Why manual user takeover is needed' },
      },
      required: ['reason'],
    },
  },
];

/**
 * Helper to convert shared schemas to OpenAI-compatible function tool format for direct API adapters.
 */
export function toOpenAIFunctionTools() {
  return BROWSER_TOOL_DEFINITIONS.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));
}
