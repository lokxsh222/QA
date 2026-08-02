/**
 * Unit test: verify agent URL resolution logic from config.ts
 * Run with: npx tsx tests/unit/test_config.ts
 */
import { AGENT_URLS, SERVICE_PORT, APP_NAME, getConfigSummary } from "../../src/config";

let passed = 0;
let failed = 0;

function assert(label: string, cond: boolean) {
  if (cond) { console.log(`  ✅ ${label}`); passed++; }
  else { console.error(`  ❌ ${label}`); failed++; }
}

console.log("\nUnit Tests — config.ts\n" + "=".repeat(40));

assert("AGENT_URLS has all 6 agents", Object.keys(AGENT_URLS).length === 6);
assert("structuring agent URL defined", typeof AGENT_URLS.structuring === "string" && AGENT_URLS.structuring.startsWith("http"));
assert("decomposition agent URL defined", typeof AGENT_URLS.decomposition === "string");
assert("story_generator agent URL defined", typeof AGENT_URLS.story_generator === "string");
assert("SERVICE_PORT is a number", typeof SERVICE_PORT === "number" && SERVICE_PORT > 0);
assert("APP_NAME is a string", typeof APP_NAME === "string" && APP_NAME.length > 0);

const summary = getConfigSummary();
assert("getConfigSummary returns object", typeof summary === "object");
assert("summary has agents key", Array.isArray(summary.agents));

console.log(`\n${"=".repeat(40)}\nPassed: ${passed} / Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
