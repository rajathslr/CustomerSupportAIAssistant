/**
 * Human-approved execution against the MOCK backends.
 *
 * This is deliberately NOT `assertExecutable` (that guards AUTONOMOUS execution and
 * throws in P0 — the action-safety suite proves it). This path runs only after a
 * support executive approves an action in the console, is gated a second time by
 * `evaluateGate` (tier/ceiling/step-up/kill-switch) with the human standing in for
 * step-up, and mutates only the in-memory fixture arrays. No real money moves.
 */

import { randomUUID } from 'node:crypto';
import { config } from '../config/index.ts';
import { recordAudit } from '../observability/trace.ts';
import * as fx from '../adapters/backends/fixtures.ts';
import type { SessionContext } from '../types.ts';
import { evaluateGate, getAction } from './actionRegistry.ts';
import { claim, idempotencyKey } from './idempotency.ts';

export interface ExecutionRecord {
  executionId: string;
  action: string;
  input: Record<string, unknown>;
  customerId: string;
  approvedBy: string;
  at: string;
  tier: string;
  preview: string;
  effect: string;
  result: Record<string, unknown>;
}

export type ExecuteOutcome =
  | { ok: true; record: ExecutionRecord; replayed: boolean }
  | { ok: false; reason: string };

const ledger: ExecutionRecord[] = [];
export const executionLedger = (): ExecutionRecord[] => [...ledger].reverse();
export const resetExecutionLedger = (): void => void (ledger.length = 0);

export interface ExecuteInput {
  action: string;
  input: Record<string, unknown>;
  ctx: SessionContext;
  approvedBy: string;
  sessionValueSoFar: number;
  /** Idempotency request id (the approval id works well). */
  requestId: string;
}

export function executeApprovedAction(i: ExecuteInput): ExecuteOutcome {
  if (!config.humanApprovalExecutionEnabled) {
    return { ok: false, reason: 'human-approved execution is disabled' };
  }
  const def = getAction(i.action);
  if (!def) return { ok: false, reason: `unregistered action: ${i.action}` };
  if (!i.ctx.customerId) return { ok: false, reason: 'no customer bound to session' };

  // The human approval satisfies step-up / human_approval. Re-run the full gate so
  // ceilings, kill-switches and schema validation still apply — approval is not a
  // bypass, it is the missing authorization factor.
  const approvedCtx: SessionContext = { ...i.ctx, stepUpVerified: true };
  const gate = evaluateGate({ action: i.action, input: i.input, ctx: approvedCtx, sessionValueSoFar: i.sessionValueSoFar });
  if (!gate.allowed) return { ok: false, reason: gate.reason };

  const key = idempotencyKey(i.ctx.customerId, i.action, i.requestId);
  const c = claim<ExecutionRecord>(key);
  if (c.status === 'replayed') return { ok: true, record: c.result, replayed: true };
  if (c.status === 'in_flight') return { ok: false, reason: 'an identical action is already in flight' };

  const { effect, result } = applyEffect(i.action, i.input, i.ctx);

  const record: ExecutionRecord = {
    executionId: randomUUID(),
    action: i.action,
    input: i.input,
    customerId: i.ctx.customerId,
    approvedBy: i.approvedBy,
    at: new Date().toISOString(),
    tier: gate.effectiveTier,
    preview: gate.preview,
    effect,
    result,
  };
  c.commit(record);
  ledger.push(record);

  recordAudit({
    traceId: randomUUID(),
    sessionId: i.ctx.sessionId,
    customerId: i.ctx.customerId,
    event: 'action_executed',
    detail: { action: i.action, input: i.input, approvedBy: i.approvedBy, tier: gate.effectiveTier, executionId: record.executionId },
    policyVersions: [],
  });

  return { ok: true, record, replayed: false };
}

/**
 * Mock effects against the in-memory arrays. Kept intentionally small and honest:
 * where a state change is obvious we make it (so it is verifiable), otherwise we
 * record the intent. A real backend adapter swaps in here.
 */
function applyEffect(
  action: string,
  input: Record<string, unknown>,
  ctx: SessionContext,
): { effect: string; result: Record<string, unknown> } {
  switch (action) {
    case 'refund': {
      const { orderId, amount, currency } = input as { orderId: string; amount: number; currency: string };
      // Reverse a duplicate settled instalment if one exists; otherwise record the refund.
      const dup = fx.payments.find(
        (p) => p.orderId === orderId && p.status === 'paid' && p.id.endsWith('_dup'),
      );
      if (dup) dup.status = 'failed'; // 'failed' = reversed in this mock ledger
      return {
        effect: dup ? `reversed duplicate instalment ${dup.id}` : 'refund recorded to original payment method',
        result: { refundId: `ref_${randomUUID().slice(0, 8)}`, amountMinor: amount, currency, status: 'processing', arrivesInDays: '3-5' },
      };
    }
    case 'waive_fee': {
      const { feeId, amount } = input as { feeId: string; amount: number };
      const bal = fx.balances.find((b) => b.customerId === ctx.customerId);
      if (bal) bal.outstandingMinor = Math.max(0, bal.outstandingMinor - amount);
      return { effect: `fee ${feeId} waived; balance reduced by ${amount}`, result: { feeId, waivedMinor: amount } };
    }
    case 'extend_due_date': {
      const { paymentId, days } = input as { paymentId: string; days: number };
      const pay = fx.payments.find((p) => p.id === paymentId);
      const before = pay?.dueDate;
      if (pay) {
        const d = new Date(`${pay.dueDate}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + days);
        pay.dueDate = d.toISOString().slice(0, 10);
      }
      return { effect: pay ? `due date ${before} → ${pay!.dueDate}` : 'payment not found (recorded intent)', result: { paymentId, days, newDueDate: pay?.dueDate } };
    }
    case 'cancel_order': {
      const { orderId } = input as { orderId: string };
      const order = fx.orders.find((o) => o.id === orderId);
      if (order) order.status = 'cancelled';
      let cancelled = 0;
      for (const p of fx.payments) {
        if (p.orderId === orderId && p.status === 'scheduled') {
          p.status = 'failed';
          cancelled += 1;
        }
      }
      return { effect: `order cancelled; ${cancelled} scheduled instalment(s) stopped`, result: { orderId, cancelledInstalments: cancelled } };
    }
    default:
      // resend_statement, update_contact_preference, freeze_card, update_address, file_dispute
      return { effect: 'action recorded against the mock backend', result: { ...input, status: 'done' } };
  }
}
