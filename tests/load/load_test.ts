/**
 * PHTN.AI Agentic UI — Load Test
 *
 * Sends concurrent requests to the server and reports latency/throughput.
 *
 * Usage:
 *   npx tsx tests/load/load_test.ts -n 100 -c 10
 *   npx tsx tests/load/load_test.ts -n 200 -c 20 --url http://localhost:8080
 */
import { argv } from "process";

const getArg = (flag: string, def: string) => {
  const idx = argv.indexOf(flag);
  return idx !== -1 && argv[idx + 1] ? argv[idx + 1] : def;
};

const N = parseInt(getArg("-n", "50"), 10);
const C = parseInt(getArg("-c", "5"), 10);
const BASE = getArg("--url", "http://localhost:8080");
const ENDPOINT = `${BASE}/api/health`;

interface Result { ok: boolean; ms: number; status?: number }

async function hit(): Promise<Result> {
  const t = Date.now();
  try {
    const r = await fetch(ENDPOINT, { signal: AbortSignal.timeout(10_000) });
    return { ok: r.ok, ms: Date.now() - t, status: r.status };
  } catch {
    return { ok: false, ms: Date.now() - t };
  }
}

async function runBatch(batchSize: number): Promise<Result[]> {
  return Promise.all(Array.from({ length: batchSize }, () => hit()));
}

async function main() {
  console.log(`\nPHTN.AI Load Test — ${N} requests, concurrency ${C}, target: ${ENDPOINT}\n`);
  const results: Result[] = [];
  const batches = Math.ceil(N / C);
  const start = Date.now();

  for (let i = 0; i < batches; i++) {
    const batchN = Math.min(C, N - i * C);
    const batch = await runBatch(batchN);
    results.push(...batch);
    process.stdout.write(`\rProgress: ${results.length}/${N}`);
  }

  const total = Date.now() - start;
  const ok = results.filter((r) => r.ok).length;
  const latencies = results.map((r) => r.ms).sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)];
  const p95 = latencies[Math.floor(latencies.length * 0.95)];
  const p99 = latencies[Math.floor(latencies.length * 0.99)];
  const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;

  console.log(`\n\n${"=".repeat(50)}`);
  console.log(`Total:    ${N} requests in ${total}ms`);
  console.log(`Success:  ${ok} (${((ok / N) * 100).toFixed(1)}%)`);
  console.log(`Failed:   ${N - ok}`);
  console.log(`RPS:      ${(N / (total / 1000)).toFixed(1)}`);
  console.log(`Avg:      ${avg.toFixed(0)}ms`);
  console.log(`P50:      ${p50}ms`);
  console.log(`P95:      ${p95}ms`);
  console.log(`P99:      ${p99}ms`);
}

main().catch(console.error);
