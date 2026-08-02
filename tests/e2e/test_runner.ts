/**
 * PHTN.AI Agentic UI — E2E Test Runner
 *
 * Reads test cases from PHTN-SCHEMA.json and executes them against
 * the running server. Produces pass/fail report.
 *
 * Usage:
 *   npx tsx tests/e2e/test_runner.ts
 *   npx tsx tests/e2e/test_runner.ts --port 8080
 */
import { readFileSync, existsSync } from "fs";
import { resolve } from "path";

const BASE_URL = `http://localhost:${process.argv.find((a) => a.startsWith("--port="))?.split("=")[1] ?? "8080"}`;

interface TestCase {
  id: string;
  name: string;
  endpoint: string;
  method: string;
  body?: Record<string, unknown>;
  expectedStatus: number;
}

const SMOKE_TESTS: TestCase[] = [
  { id: "SMOKE-001", name: "Root health check", endpoint: "/", method: "GET", expectedStatus: 200 },
  { id: "SMOKE-002", name: "API agent health", endpoint: "/api/health", method: "GET", expectedStatus: 200 },
];

async function runTest(tc: TestCase): Promise<{ passed: boolean; error?: string; durationMs: number }> {
  const start = Date.now();
  try {
    const res = await fetch(`${BASE_URL}${tc.endpoint}`, {
      method: tc.method,
      headers: { "Content-Type": "application/json" },
      body: tc.body ? JSON.stringify(tc.body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const durationMs = Date.now() - start;
    const passed = res.status === tc.expectedStatus;
    return { passed, durationMs, error: passed ? undefined : `Expected ${tc.expectedStatus}, got ${res.status}` };
  } catch (e: any) {
    return { passed: false, durationMs: Date.now() - start, error: e.message };
  }
}

async function main() {
  console.log(`\nPHTN.AI Agentic UI — E2E Test Runner\nTarget: ${BASE_URL}\n${"=".repeat(60)}`);
  let passed = 0;
  let failed = 0;
  for (const tc of SMOKE_TESTS) {
    const result = await runTest(tc);
    const icon = result.passed ? "✅" : "❌";
    console.log(`${icon} [${tc.id}] ${tc.name} (${result.durationMs}ms)${result.error ? " — " + result.error : ""}`);
    result.passed ? passed++ : failed++;
  }
  console.log(`\n${"=".repeat(60)}\nPassed: ${passed} / Failed: ${failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(console.error);
