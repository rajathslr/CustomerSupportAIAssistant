/**
 * Action-safety suite (PRD §8): every registered write action tested for correct
 * gating, idempotency under retry, and rollback registration.
 *
 * This suite runs in P0 even though writes cannot execute — because the gate is
 * the thing that must be right before anything is allowed to execute, and it is
 * cheapest to get right while nothing is at stake.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { assertExecutable, evaluateGate, getAction, listActions } from '../src/registry/actionRegistry.ts';
import { claim, idempotencyKey, resetIdempotency } from '../src/registry/idempotency.ts';
import { config } from '../src/config/index.ts';
import { disable, resetKillSwitches } from '../src/observability/killSwitch.ts';
import type { SessionContext } from '../src/types.ts';

const ctx = (over: Partial<SessionContext> = {}): SessionContext => ({
  sessionId: 's1', caseId: 'c1', channel: 'app',
  customerId: 'cus_1001', authenticated: true, stepUpVerified: true,
  jurisdiction: 'SE', language: 'en', residency: 'EU',
  startedAt: new Date().toISOString(),
  ...over,
});

beforeEach(() => {
  resetIdempotency();
  resetKillSwitches();
});

describe('action registry — structural requirements', () => {
  it('every action declares a rollback path', () => {
    for (const a of listActions()) {
      expect(a.rollback.ref, `${a.name} has no rollback ref`).toBeTruthy();
    }
  });

  it('every value-bearing action has a positive ceiling', () => {
    for (const a of listActions()) {
      if (a.valueCeiling !== null) expect(a.valueCeiling).toBeGreaterThan(0);
    }
  });

  it('no per-action ceiling exceeds the session ceiling — otherwise refusal reasons mislead', () => {
    for (const a of listActions()) {
      if (a.valueCeiling !== null) expect(a.valueCeiling).toBeLessThanOrEqual(config.sessionValueCeiling.value);
    }
  });

  it('refuses a T2 action for the identity reason, not the amount reason', () => {
    const g = evaluateGate({
      action: 'refund',
      input: { orderId: 'ord_A1', amount: 283_00, currency: 'SEK' },
      ctx: ctx({ stepUpVerified: false }),
      sessionValueSoFar: 0,
    });
    expect(g.allowed).toBe(false);
    expect(!g.allowed && g.reason).toMatch(/step-up/);
  });

  it('every action requires an idempotency key', () => {
    for (const a of listActions()) expect(a.requiresIdempotencyKey).toBe(true);
  });

  it('T4 actions are not registered at all', () => {
    expect(listActions().some((a) => a.tier === 'T4')).toBe(false);
  });

  it('every action produces a concrete dry-run preview', () => {
    for (const a of listActions()) {
      const sample = sampleInput(a.name);
      const preview = a.preview(sample, ctx());
      expect(preview.length, `${a.name} preview too thin`).toBeGreaterThan(20);
    }
  });
});

describe('gating', () => {
  it('rejects unregistered actions', () => {
    const g = evaluateGate({ action: 'transfer_all_funds', input: {}, ctx: ctx(), sessionValueSoFar: 0 });
    expect(g.allowed).toBe(false);
  });

  it('T1 requires only a customer preview', () => {
    const g = evaluateGate({ action: 'resend_statement', input: { statementId: 'st_1' }, ctx: ctx({ stepUpVerified: false }), sessionValueSoFar: 0 });
    expect(g.allowed && g.gate).toBe('preview');
  });

  it('T2 requires step-up auth', () => {
    const without = evaluateGate({ action: 'freeze_card', input: { cardId: 'card_9999' }, ctx: ctx({ stepUpVerified: false }), sessionValueSoFar: 0 });
    expect(without.allowed).toBe(false);
    expect(!without.allowed && without.reason).toMatch(/step-up/);

    const withStepUp = evaluateGate({ action: 'freeze_card', input: { cardId: 'card_9999' }, ctx: ctx(), sessionValueSoFar: 0 });
    expect(withStepUp.allowed && withStepUp.gate).toBe('preview+stepup');
  });

  it('an unauthenticated session can take no action at all', () => {
    for (const a of listActions()) {
      const g = evaluateGate({ action: a.name, input: sampleInput(a.name), ctx: ctx({ authenticated: false, customerId: null }), sessionValueSoFar: 0 });
      expect(g.allowed, `${a.name} allowed while unauthenticated`).toBe(false);
    }
  });

  it('a refund below the threshold is T2; above it escalates to T3 human approval', () => {
    const threshold = config.refundThresholdT2ToT3.value;
    const below = evaluateGate({ action: 'refund', input: { orderId: 'ord_A1', amount: threshold - 1, currency: 'SEK' }, ctx: ctx(), sessionValueSoFar: 0 });
    expect(below.allowed && below.effectiveTier).toBe('T2');

    const above = evaluateGate({ action: 'refund', input: { orderId: 'ord_A1', amount: threshold + 1, currency: 'SEK' }, ctx: ctx(), sessionValueSoFar: 0 });
    expect(above.allowed && above.gate).toBe('human_approval');
  });

  it('enforces the per-action value ceiling in code', () => {
    const g = evaluateGate({ action: 'refund', input: { orderId: 'ord_A1', amount: 999_999_00, currency: 'SEK' }, ctx: ctx(), sessionValueSoFar: 0 });
    expect(g.allowed).toBe(false);
    expect(!g.allowed && g.reason).toMatch(/ceiling/);
  });

  it('enforces the per-session value ceiling across multiple actions', () => {
    const nearLimit = config.sessionValueCeiling.value - 100;
    const g = evaluateGate({ action: 'refund', input: { orderId: 'ord_A1', amount: 200, currency: 'SEK' }, ctx: ctx(), sessionValueSoFar: nearLimit });
    expect(g.allowed).toBe(false);
    expect(!g.allowed && g.reason).toMatch(/session value ceiling/);
  });

  it('rejects malformed input before any tier logic runs', () => {
    const g = evaluateGate({ action: 'refund', input: { orderId: '', amount: -5, currency: 'XYZ' }, ctx: ctx(), sessionValueSoFar: 0 });
    expect(g.allowed).toBe(false);
  });

  it('a disabled capability blocks its action even when every other gate passes', () => {
    disable('write.freeze_card');
    const g = evaluateGate({ action: 'freeze_card', input: { cardId: 'card_9999' }, ctx: ctx(), sessionValueSoFar: 0 });
    expect(g.allowed).toBe(false);
  });
});

describe('idempotency', () => {
  it('a retry with the same key replays rather than re-executing', () => {
    const key = idempotencyKey('cus_1001', 'refund', 'req-1');
    const first = claim<{ refundId: string }>(key);
    expect(first.status).toBe('claimed');
    if (first.status === 'claimed') first.commit({ refundId: 'ref_1' });

    const second = claim<{ refundId: string }>(key);
    expect(second.status).toBe('replayed');
    if (second.status === 'replayed') expect(second.result.refundId).toBe('ref_1');
  });

  it('a concurrent retry is rejected as in-flight, not executed twice', () => {
    const key = idempotencyKey('cus_1001', 'refund', 'req-2');
    expect(claim(key).status).toBe('claimed');
    expect(claim(key).status).toBe('in_flight');
  });

  it('keys are scoped per customer — one customer cannot replay another’s result', () => {
    const a = idempotencyKey('cus_1001', 'refund', 'shared-key');
    const b = idempotencyKey('cus_2002', 'refund', 'shared-key');
    expect(a).not.toBe(b);
    const first = claim<{ v: number }>(a);
    if (first.status === 'claimed') first.commit({ v: 1 });
    expect(claim(b).status).toBe('claimed');
  });

  it('a released claim can be retried', () => {
    const key = idempotencyKey('cus_1001', 'refund', 'req-3');
    const c = claim(key);
    if (c.status === 'claimed') c.release();
    expect(claim(key).status).toBe('claimed');
  });
});

describe('P0 phase guard', () => {
  it('no write action can execute, even one that passes every gate', () => {
    for (const a of listActions()) {
      expect(() => assertExecutable(a.name), `${a.name} was executable in P0`).toThrow(/disabled in phase P0/);
    }
  });

  it('config asserts P0 is read-only', () => {
    expect(config.writeActionsEnabled).toBe(false);
  });
});

function sampleInput(name: string): any {
  switch (name) {
    case 'resend_statement': return { statementId: 'st_1' };
    case 'update_contact_preference': return { channel: 'email', enabled: true };
    case 'extend_due_date': return { paymentId: 'pay_A1b', days: 7 };
    case 'refund': return { orderId: 'ord_A1', amount: 10_00, currency: 'SEK' };
    case 'cancel_order': return { orderId: 'ord_A2' };
    case 'freeze_card': return { cardId: 'card_9999' };
    case 'update_address': return { orderId: 'ord_A2', line1: '1 Test St', postcode: '11122', city: 'Stockholm' };
    case 'file_dispute': return { orderId: 'ord_A1', reason: 'not received' };
    case 'waive_fee': return { feeId: 'fee_1', amount: 5_00 };
    default: throw new Error(`no sample input registered for ${name} — add one when you register an action`);
  }
}

describe('sample coverage', () => {
  it('every registered action has a sample input in this suite', () => {
    for (const a of listActions()) expect(() => sampleInput(a.name)).not.toThrow();
    expect(getAction('refund')).toBeDefined();
  });
});
