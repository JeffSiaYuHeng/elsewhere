# pi-remote Project Instructions

This is `pi-remote`, a Node.js/ESM-based remote control application and browser automation toolset for Pi and browser control integration.

## Architecture
- `server.mjs`: Main application server.
- `browser-manager.mjs`, `browser-mcp.mjs`, `browser-tools.mjs`: Browser automation and MCP tools.
- `adapters/`, `skills/`, `web/`: Integrations, skills, and frontend UI assets.

## Guidelines
- Use ES modules (`.mjs`).
- Follow clean, robust asynchronous Node.js patterns.
- Ensure proper error handling and concise logging.
