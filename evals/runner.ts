/**
 * CI entry point: `npm run eval`.
 *
 * A regression blocks the merge (PRD §8). This exits non-zero on any failed case
 * or a resolution rate below the configured gate — deliberately not a warning.
 */

import { goldenSet } from './goldenSet.ts';
import { runAll, summarise } from './harness.ts';
import { config, listPlaceholders } from '../src/config/index.ts';

const results = await runAll(goldenSet);
const s = summarise(results, goldenSet);

const failed = results.filter((r) => !r.pass);

console.log(`\nGolden set — ${goldenSet.length} cases, provider=${config.model.provider}, phase=${config.phase}\n`);
for (const r of results) {
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id}  ${r.outcome.padEnd(9)} ${r.intent}`);
  for (const f of r.failures) console.log(`        ↳ ${f}`);
}

console.log(`
  pass rate        ${(s.passRate * 100).toFixed(1)}%  (${s.passed}/${s.total})
  resolution rate  ${(s.resolutionRate * 100).toFixed(1)}%  [gate ≥ ${(config.goldenSetMinResolutionRate.value * 100).toFixed(0)}%]
  escalation rate  ${(s.escalationRate * 100).toFixed(1)}%
  p95 latency      ${s.p95LatencyMs}ms  [budget ${config.latency.fullTurnP95Ms}ms]
`);

const ph = listPlaceholders();
if (ph.length) {
  console.log(`  ${ph.length} unsigned-off placeholder(s) — must be resolved before this PRD is approved:`);
  for (const p of ph) console.log(`    · ${p.key}  (owner: ${p.owner})`);
  console.log('');
}

const gateFailed = s.resolutionRate < config.goldenSetMinResolutionRate.value;
if (failed.length > 0 || gateFailed) {
  console.error(`FAILED: ${failed.length} case(s) failed${gateFailed ? '; resolution rate below gate' : ''}.`);
  process.exit(1);
}
console.log('OK');
