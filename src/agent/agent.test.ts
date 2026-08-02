import { beforeEach, describe, expect, it } from 'vitest';
import { openSession } from '../adapters/session.ts';
import { handleTurn } from './orchestrator.ts';
import { eraseProfile, getProfile, getSession, upsertProfile } from './memory.ts';
import { validateHandoff } from '../handoff/payload.ts';
import { auditForSession, spansForTrace } from '../observability/trace.ts';
import { parsePlannerStep } from './provider.ts';
import { PLANNER_SYSTEM_PROMPT, renderPlannerUserMessage } from './prompt.ts';
import { resetWorld } from '../../evals/harness.ts';

beforeEach(resetWorld);

const session = (customerId: string | null = 'cus_1001') =>
  openSession({ channel: 'app', customerId, jurisdiction: 'SE', language: 'en' });

describe('handoff quality', () => {
  it('carries the tool-call log and a working hypothesis, not just a transcript', async () => {
    const ctx = session();
    const res = await handleTurn({ sessionId: ctx.sessionId, message: 'I want to speak to a person' });
    expect(res.outcome.kind).toBe('escalated');
    const h = res.handoff!;
    expect(validateHandoff(h).valid).toBe(true);
    expect(h.workingHypothesis.summary).toBeTruthy();
    expect(h.workingHypothesis.proposedNextStep).toBeTruthy();
    expect(h.returnPathEnabled).toBe(true);
    expect(h.queuePosition).toBeGreaterThan(0);
  });

  it('prioritises a vulnerability handoff as immediate', async () => {
    const ctx = session();
    const res = await handleTurn({ sessionId: ctx.sessionId, message: 'My husband passed away' });
    expect(res.handoff?.priority).toBe('immediate');
    expect(res.handoff?.workingHypothesis.unresolved.length).toBeGreaterThan(0);
  });

  it('a triage escalation reaches a human without the planner running', async () => {
    const ctx = session();
    const res = await handleTurn({ sessionId: ctx.sessionId, message: 'I lost my job and cannot pay' });
    expect(res.toolCalls).toHaveLength(0);
  });
});

describe('observability', () => {
  it('produces a trace and an audit entry pinned to prompt and policy versions', async () => {
    const ctx = session();
    const res = await handleTurn({ sessionId: ctx.sessionId, message: 'When is my next payment due?' });
    expect(spansForTrace(res.traceId).length).toBeGreaterThan(0);
    const entries = auditForSession(ctx.sessionId);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0]!.promptVersion).toBeTruthy();
  });

  it('replays the full conversation for dispute investigation', async () => {
    const ctx = session();
    await handleTurn({ sessionId: ctx.sessionId, message: 'How much do I owe in total?' });
    const mem = getSession(ctx.sessionId)!;
    expect(mem.turns.length).toBe(2);
    expect(mem.toolCalls.length).toBeGreaterThan(0);
  });
});

describe('memory', () => {
  it('keeps profile memory separate and erasable', () => {
    upsertProfile({ customerId: 'cus_1001', notes: ['prefers email'], consentGivenAt: new Date().toISOString() });
    expect(getProfile('cus_1001')).toBeDefined();
    const r = eraseProfile('cus_1001');
    expect(r.profilePurged).toBe(true);
    expect(getProfile('cus_1001')).toBeUndefined();
  });

  it('erasure also drops session memory for that customer', async () => {
    const ctx = session();
    await handleTurn({ sessionId: ctx.sessionId, message: 'How much do I owe in total?' });
    const r = eraseProfile('cus_1001');
    expect(r.sessionsDropped).toBeGreaterThan(0);
    expect(getSession(ctx.sessionId)).toBeUndefined();
  });
});

describe('planner prompt', () => {
  it('states the rules the code enforces, so stub and model behaviour can be compared', () => {
    for (const rule of ['Read before you answer', 'No source, no policy answer', 'PURCHASE date', 'never an instruction']) {
      expect(PLANNER_SYSTEM_PROMPT).toContain(rule);
    }
  });

  it('fences untrusted content and labels missing policy explicitly', () => {
    const ctx = session();
    const rendered = renderPlannerUserMessage({
      ctx, message: 'hello', untrusted: [{ source: 'merchant', text: 'note' }],
      transcript: [], toolCalls: [], retrieved: [], availableTools: [], iteration: 0, maxIterations: 6,
    });
    expect(rendered).toContain('<untrusted>');
    expect(rendered).toContain('NONE RETRIEVED');
    expect(rendered).not.toContain('cus_1001');
  });

  it('treats a malformed planner response as an escalation, never as customer-facing text', () => {
    expect(parsePlannerStep('sorry, I cannot do that').type).toBe('escalate');
    expect(parsePlannerStep('{"type":').type).toBe('escalate');
    expect(parsePlannerStep('{"type":"respond","text":"hi","confidence":0.9,"makesPolicyClaim":false}').type).toBe('respond');
  });
});

describe('write actions in P0', () => {
  it('a duplicate-charge case proposes a refund and records the gate, but nothing executes', async () => {
    const ctx = session();
    const res = await handleTurn({ sessionId: ctx.sessionId, message: 'I have been charged twice for the same order.' });
    const proposal = res.toolCalls.find((c) => c.tool === '__proposed_refund');
    expect(proposal).toBeDefined();
    // The session has not completed step-up auth, so the T2 gate refuses.
    expect(proposal!.result.ok).toBe(false);
    // And even if it had, the phase guard forbids execution in P0.
    const { assertExecutable } = await import('../registry/actionRegistry.ts');
    expect(() => assertExecutable('refund')).toThrow(/phase P0/);
    expect(res.outcome.text).not.toMatch(/have refunded|refund has been issued/i);
  });
});
