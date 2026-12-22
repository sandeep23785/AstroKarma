// Writes firebase.app-only.json: firebase.json without the Claude connector
// (no `functions`, no rewrites to the mcp function). The deploy workflow uses
// it until the MCP_CONNECTOR repository variable is "on", so the web app and
// the rules keep deploying before the connector is set up (functions/README.md).
import { readFileSync, writeFileSync } from 'node:fs';

const config = JSON.parse(readFileSync('firebase.json', 'utf8'));
delete config.functions;
config.hosting.rewrites = (config.hosting.rewrites || []).filter((r) => !r.function);
writeFileSync('firebase.app-only.json', JSON.stringify(config, null, 2) + '\n');
console.log('Wrote firebase.app-only.json');
