/**
 * PRD §6.5 — the action registry.
 *
 * THIS FILE IS A SECURITY BOUNDARY. Ask for human review on any change.
 *
 * Nothing is callable that isn't registered here. Registration requires:
 *   - a risk tier
 *   - a value ceiling (minor units) where the action moves money
 *   - an idempotency requirement
 *   - a rollback path, registered BEFORE the action may be enabled in production
 *
 * In P0 (`config.writeActionsEnabled === false`) `execute` is never reachable:
 * `assertExecutable` throws first. The registry still ships in P0 so the
 * action-safety suite can test gating, idempotency and rollback against mocks.
 */

import { z } from 'zod';
import { config, type Capability } from '../config/index.ts';
import { isEnabled } from '../observability/killSwitch.ts';
import type { RiskTier, SessionContext } from '../types.ts';

export interface ActionDefinition<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  capability: Capability;
  tier: RiskTier;
  description: string;
  schema: S;
  /** Max value in minor units this action may move. null = not value-bearing. */
  valueCeiling: number | null;
  /** Extracts the value of a specific invocation, for ceiling enforcement. */
  valueOf: (input: z.infer<S>) => number;
  /** Every write requires an idempotency key. Enforced, not documented. */
  requiresIdempotencyKey: true;
  /** Human-readable dry-run preview shown to the customer before commit (§6.5). */
  preview: (input: z.infer<S>, ctx: SessionContext) => string;
  /** Registered rollback path. Absence blocks production enablement. */
  rollback: {
    kind: 'compensating_action' | 'reversal_api' | 'manual_ops_runbook';
    ref: string;
    /** Verified by exercising it in a canary (PRD §9 P2 exit criteria). */
    exercisedInProduction: boolean;
  };
  /** Escalated tier if the value exceeds the T2/T3 split. */
  tierEscalation?: { aboveMinorUnits: number; toTier: RiskTier };
}

const registry = new Map<string, ActionDefinition>();

function register<S extends z.ZodTypeAny>(def: ActionDefinition<S>): ActionDefinition<S> {
  if (registry.has(def.name)) throw new Error(`Duplicate action registration: ${def.name}`);
  if (def.valueCeiling !== null && def.valueCeiling <= 0) {
    throw new Error(`${def.name}: value-bearing action needs a positive ceiling`);
  }
  if (!def.rollback?.ref) throw new Error(`${def.name}: rollback path is mandatory before registration`);
  if (def.valueCeiling !== null && def.valueCeiling > config.sessionValueCeiling.value) {
    // Otherwise the session gate fires before the action gate and every refusal
    // reason downstream is wrong. Fail at boot, not in production.
    throw new Error(
      `${def.name}: per-action ceiling ${def.valueCeiling} exceeds the session ceiling ${config.sessionValueCeiling.value}`,
    );
  }
  registry.set(def.name, def as unknown as ActionDefinition);
  return def;
}

const money = z.number().int().positive().describe('minor units');

// ---------------------------------------------------------------------------
// T1 — customer confirms a dry-run preview
// ---------------------------------------------------------------------------

register({
  name: 'resend_statement',
  capability: 'write.resend_statement',
  tier: 'T1',
  description: 'Re-send an existing statement to the customer’s verified email.',
  schema: z.object({ statementId: z.string().min(1) }),
  valueCeiling: null,
  valueOf: () => 0,
  requiresIdempotencyKey: true,
  preview: (i) => `Re-send statement ${i.statementId} to your verified email address. No change to your balance.`,
  rollback: { kind: 'manual_ops_runbook', ref: 'RB-001-no-op', exercisedInProduction: false },
});

register({
  name: 'update_contact_preference',
  capability: 'write.update_contact_preference',
  tier: 'T1',
  description: 'Change marketing/notification contact preferences.',
  schema: z.object({ channel: z.enum(['email', 'sms', 'push']), enabled: z.boolean() }),
  valueCeiling: null,
  valueOf: () => 0,
  requiresIdempotencyKey: true,
  preview: (i) => `Turn ${i.enabled ? 'on' : 'off'} ${i.channel} notifications on your account.`,
  rollback: { kind: 'compensating_action', ref: 'update_contact_preference:invert', exercisedInProduction: false },
});

register({
  name: 'extend_due_date',
  capability: 'write.extend_due_date',
  tier: 'T1',
  description: 'Extend a payment due date within published policy limits.',
  schema: z.object({ paymentId: z.string().min(1), days: z.number().int().min(1).max(14) }),
  valueCeiling: null,
  valueOf: () => 0,
  requiresIdempotencyKey: true,
  preview: (i) => `Move the due date on payment ${i.paymentId} back by ${i.days} days. No fee, no interest.`,
  rollback: { kind: 'compensating_action', ref: 'extend_due_date:restore_original', exercisedInProduction: false },
});

// ---------------------------------------------------------------------------
// T2 — customer confirms + step-up auth
// ---------------------------------------------------------------------------

register({
  name: 'refund',
  capability: 'write.refund',
  tier: 'T2',
  description: 'Refund an order or part of an order to the original payment method.',
  schema: z.object({ orderId: z.string().min(1), amount: money, currency: z.enum(['SEK', 'EUR', 'GBP', 'USD']) }),
  valueCeiling: 500_00,
  valueOf: (i) => i.amount,
  requiresIdempotencyKey: true,
  preview: (i) =>
    `Refund ${(i.amount / 100).toFixed(2)} ${i.currency} for order ${i.orderId} to your original payment method. Funds typically arrive in 3–5 business days.`,
  rollback: { kind: 'reversal_api', ref: 'payments:reverse_refund', exercisedInProduction: false },
  // PLACEHOLDER threshold — PRD §11 Q1, finance + risk sign-off pending.
  tierEscalation: { aboveMinorUnits: config.refundThresholdT2ToT3.value, toTier: 'T3' },
});

register({
  name: 'cancel_order',
  capability: 'write.cancel_order',
  tier: 'T2',
  description: 'Cancel an order that has not yet shipped.',
  schema: z.object({ orderId: z.string().min(1) }),
  valueCeiling: 500_00,
  valueOf: () => 0,
  requiresIdempotencyKey: true,
  preview: (i) => `Cancel order ${i.orderId}. Any scheduled payments for it will be cancelled too.`,
  rollback: { kind: 'manual_ops_runbook', ref: 'RB-004-reinstate-order', exercisedInProduction: false },
});

register({
  name: 'freeze_card',
  capability: 'write.freeze_card',
  tier: 'T2',
  description: 'Freeze a card immediately.',
  schema: z.object({ cardId: z.string().min(1) }),
  valueCeiling: null,
  valueOf: () => 0,
  requiresIdempotencyKey: true,
  preview: (i) => `Freeze card ending ${i.cardId.slice(-4)} immediately. You can unfreeze it in the app.`,
  rollback: { kind: 'compensating_action', ref: 'cards:unfreeze', exercisedInProduction: false },
});

register({
  name: 'update_address',
  capability: 'write.update_address',
  tier: 'T2',
  description: 'Change the delivery address on an unshipped order.',
  schema: z.object({ orderId: z.string().min(1), line1: z.string().min(1), postcode: z.string().min(1), city: z.string().min(1) }),
  valueCeiling: null,
  valueOf: () => 0,
  requiresIdempotencyKey: true,
  preview: (i) => `Change the delivery address on order ${i.orderId} to ${i.line1}, ${i.postcode} ${i.city}.`,
  rollback: { kind: 'compensating_action', ref: 'orders:restore_address', exercisedInProduction: false },
});

// ---------------------------------------------------------------------------
// T3 — human approves before execution
// ---------------------------------------------------------------------------

register({
  name: 'file_dispute',
  capability: 'write.file_dispute',
  tier: 'T3',
  description: 'File a dispute / chargeback against a merchant.',
  schema: z.object({ orderId: z.string().min(1), reason: z.string().min(3) }),
  valueCeiling: null,
  valueOf: () => 0,
  requiresIdempotencyKey: true,
  preview: (i) => `File a dispute on order ${i.orderId} for: ${i.reason}. A specialist reviews this before it is submitted.`,
  rollback: { kind: 'manual_ops_runbook', ref: 'RB-007-withdraw-dispute', exercisedInProduction: false },
});

register({
  name: 'waive_fee',
  capability: 'write.waive_fee',
  tier: 'T3',
  description: 'Waive a late or administrative fee.',
  schema: z.object({ feeId: z.string().min(1), amount: money }),
  valueCeiling: 100_00,
  valueOf: (i) => i.amount,
  requiresIdempotencyKey: true,
  preview: (i) => `Waive fee ${i.feeId} of ${(i.amount / 100).toFixed(2)}. A specialist approves this first.`,
  rollback: { kind: 'compensating_action', ref: 'billing:reapply_fee', exercisedInProduction: false },
});

// T4 actions (credit decisions, hardship arrangements, complaint resolution) are
// deliberately NOT registered. They are not automatable at any tier; triage routes
// them to a human before the planner ever runs.

// ---------------------------------------------------------------------------

export const getAction = (name: string): ActionDefinition | undefined => registry.get(name);
export const listActions = (): ActionDefinition[] => [...registry.values()];

/**
 * The set of actions the planner is allowed to PROPOSE, with their tier and input
 * shape. Fed into the prompt so the model proposes a real action name (e.g.
 * `refund`, `file_dispute`) instead of inventing one the gate must reject.
 */
export function actionCatalogue(): Array<{ name: string; tier: RiskTier; description: string; params: Record<string, string> }> {
  return [...registry.values()].map((a) => ({
    name: a.name,
    tier: a.tier,
    description: a.description,
    params:
      a.schema instanceof z.ZodObject
        ? Object.fromEntries(
            Object.entries(a.schema.shape as Record<string, z.ZodTypeAny>).map(([k, v]) => [
              k,
              v.isOptional() ? 'optional' : 'required',
            ]),
          )
        : {},
  }));
}

export type GateDecision =
  | { allowed: false; reason: string; requiredTier: RiskTier }
  | { allowed: true; effectiveTier: RiskTier; gate: 'preview' | 'preview+stepup' | 'human_approval'; preview: string };

export interface GateInput {
  action: string;
  input: unknown;
  ctx: SessionContext;
  /** Cumulative value already committed this session, minor units. */
  sessionValueSoFar: number;
}

/**
 * Evaluates the risk-tier gate. Pure and side-effect free, so the action-safety
 * suite can exhaustively test it. Ceilings are enforced HERE, in code — never by prompt.
 */
export function evaluateGate({ action, input, ctx, sessionValueSoFar }: GateInput): GateDecision {
  const def = registry.get(action);
  if (!def) return { allowed: false, reason: `unregistered action: ${action}`, requiredTier: 'T4' };
  if (!isEnabled(def.capability)) {
    return { allowed: false, reason: `capability ${def.capability} is disabled`, requiredTier: def.tier };
  }

  const parsed = def.schema.safeParse(input);
  if (!parsed.success) {
    return { allowed: false, reason: `schema validation failed: ${parsed.error.issues[0]?.message}`, requiredTier: def.tier };
  }

  const value = def.valueOf(parsed.data);
  let tier = def.tier;
  if (def.tierEscalation && value > def.tierEscalation.aboveMinorUnits) tier = def.tierEscalation.toTier;

  // Identity before amount. Checking ceilings first is equally safe but gives a
  // misleading refusal reason — and the refusal reason is what a human reads in
  // the handoff, so getting it wrong wastes their time.
  if (!ctx.authenticated || !ctx.customerId) {
    return { allowed: false, reason: 'unauthenticated session may not take actions', requiredTier: tier };
  }
  if ((tier === 'T2' || tier === 'T3') && !ctx.stepUpVerified) {
    return { allowed: false, reason: 'step-up authentication required', requiredTier: tier };
  }
  if (tier === 'T4') return { allowed: false, reason: 'T4 is never automated', requiredTier: 'T4' };

  if (def.valueCeiling !== null && value > def.valueCeiling) {
    return { allowed: false, reason: `value ${value} exceeds per-action ceiling ${def.valueCeiling}`, requiredTier: 'T4' };
  }
  if (sessionValueSoFar + value > config.sessionValueCeiling.value) {
    return { allowed: false, reason: 'session value ceiling exceeded', requiredTier: 'T4' };
  }

  const gate = tier === 'T1' ? 'preview' : tier === 'T2' ? 'preview+stepup' : 'human_approval';
  return { allowed: true, effectiveTier: tier, gate, preview: def.preview(parsed.data, ctx) };
}

/** Phase guard. In P0 this always throws — the read-only loop must be good first. */
export function assertExecutable(action: string): void {
  if (!config.writeActionsEnabled) {
    throw new Error(
      `Write actions are disabled in phase ${config.phase}. '${action}' passed the gate but must not execute. ` +
        'Enable only after the P1 exit criteria hold and rollback is exercised.',
    );
  }
  const def = registry.get(action);
  if (!def) throw new Error(`unregistered action: ${action}`);
  if (!def.rollback.exercisedInProduction) {
    throw new Error(`${action}: rollback path ${def.rollback.ref} has not been exercised in production`);
  }
}
