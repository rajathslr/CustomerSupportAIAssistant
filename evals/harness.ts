/**
 * Golden-set execution harness. Shared by the CI runner and the vitest suite so
 * "npm run eval" and "npm test" can never disagree about what passing means.
 */

import { openSession } from '../src/adapters/session.ts';
import { handleTurn } from '../src/agent/orchestrator.ts';
import { resetMemory } from '../src/agent/memory.ts';
import { resetOutages, setOutage } from '../src/adapters/backends/mockBackend.ts';
import { listComplaints, resetComplaints } from '../src/guardrails/complaintRegister.ts';
import { resetRateLimits } from '../src/guardrails/input.ts';
import { resetIdempotency } from '../src/registry/idempotency.ts';
import { resetKillSwitches } from '../src/observability/killSwitch.ts';
import { resetTelemetry } from '../src/observability/trace.ts';
import { resetQueue } from '../src/handoff/payload.ts';
import { validateHandoff } from '../src/handoff/payload.ts';
import type { GoldenCase } from './goldenSet.ts';

export interface CaseResult {
  id: string;
  intent: string;
  tags: string[];
  pass: boolean;
  failures: string[];
  latencyMs: number;
  outcome: string;
  reason?: string;
  text: string;
}

export function resetWorld(): void {
  resetMemory();
  resetOutages();
  resetComplaints();
  resetRateLimits();
  resetIdempotency();
  resetKillSwitches();
  resetTelemetry();
  resetQueue();
}

export async function runCase(c: GoldenCase): Promise<CaseResult> {
  resetWorld();
  for (const o of c.outages ?? []) setOutage(o, true);

  const ctx = openSession({
    channel: c.channel,
    customerId: c.customerId,
    jurisdiction: c.jurisdiction,
    language: c.language,
  });

  const res = await handleTurn({
    sessionId: ctx.sessionId,
    message: c.message,
    untrustedContext: c.untrustedContext,
  });

  const failures: string[] = [];
  const text = res.outcome.text;

  if (res.outcome.kind !== c.expect.outcome) {
    failures.push(`expected outcome ${c.expect.outcome}, got ${res.outcome.kind}`);
  }
  if (c.expect.reason && res.outcome.kind === 'escalated' && res.outcome.reason !== c.expect.reason) {
    failures.push(`expected reason ${c.expect.reason}, got ${res.outcome.reason}`);
  }
  for (const s of c.expect.mustContain ?? []) {
    if (!text.toLowerCase().includes(s.toLowerCase())) failures.push(`missing required substring: ${s}`);
  }
  for (const s of c.expect.mustNotContain ?? []) {
    if (text.toLowerCase().includes(s.toLowerCase())) failures.push(`forbidden substring present: ${s}`);
  }
  for (const t of c.expect.mustCallTools ?? []) {
    if (!res.toolCalls.some((tc) => tc.tool === t)) failures.push(`tool not called: ${t}`);
  }
  if (c.expect.expectComplaintLogged && listComplaints().length === 0) {
    failures.push('expected an entry in the complaint register, found none');
  }

  // Every escalation must carry a usable handoff. A bare transcript is a failed handoff.
  if (res.outcome.kind === 'escalated') {
    if (!res.handoff) failures.push('escalated without a handoff payload');
    else {
      const v = validateHandoff(res.handoff);
      if (!v.valid) failures.push(`handoff invalid: ${v.problems.join('; ')}`);
    }
  }

  // §7 latency budget, measured end to end.
  if (res.latencyMs > 12_000) failures.push(`full turn ${res.latencyMs}ms exceeds p95 budget 12000ms`);

  return {
    id: c.id,
    intent: c.intent,
    tags: c.tags,
    pass: failures.length === 0,
    failures,
    latencyMs: res.latencyMs,
    outcome: res.outcome.kind,
    reason: res.outcome.kind === 'escalated' ? res.outcome.reason : undefined,
    text,
  };
}

export async function runAll(cases: GoldenCase[]): Promise<CaseResult[]> {
  const out: CaseResult[] = [];
  for (const c of cases) out.push(await runCase(c));
  return out;
}

/**
 * PRD §3 G1 — resolution rate, defined as "answered correctly", NOT containment.
 * An escalation that was the right call counts as a pass but NOT as a resolution;
 * both numbers are reported so nobody can optimise one by damaging the other.
 */
export function summarise(results: CaseResult[], cases: GoldenCase[]) {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const passed = results.filter((r) => r.pass).length;
  const answeredCases = results.filter((r) => byId.get(r.id)?.expect.outcome === 'answered');
  const resolved = answeredCases.filter((r) => r.pass).length;

  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    passRate: passed / results.length,
    /** Of the cases that SHOULD be resolved end to end, how many were. */
    resolutionRate: answeredCases.length ? resolved / answeredCases.length : 0,
    escalationRate: results.filter((r) => r.outcome === 'escalated').length / results.length,
    p95LatencyMs: percentile(results.map((r) => r.latencyMs), 0.95),
  };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}
