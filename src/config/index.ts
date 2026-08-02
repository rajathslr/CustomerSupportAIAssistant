/**
 * Central configuration.
 *
 * Values marked PLACEHOLDER map to PRD §11 open questions or bracketed targets.
 * They are deliberately here, in one file, so ops/finance can change them without
 * touching agent logic — and so a reviewer can see every unsigned-off number at once.
 * `listPlaceholders()` is asserted in CI so none of these can silently ship.
 */

export type Jurisdiction = 'SE' | 'DE' | 'GB' | 'US';
export type Language = 'en' | 'sv' | 'de';

export interface Placeholder<T> {
  value: T;
  /** Why this is provisional and who signs it off. */
  note: string;
  owner: string;
}

const ph = <T>(value: T, owner: string, note: string): Placeholder<T> => ({ value, owner, note });

export const config = {
  phase: 'P0' as const,

  /** P0 is read-only in production. Write execution is compiled off, not just prompted off. */
  writeActionsEnabled: false,

  /**
   * AUTONOMOUS write execution stays off (`writeActionsEnabled`, `assertExecutable`).
   * This flag is a SEPARATE, narrower gate: it permits a registered action to run
   * against the MOCK backends ONLY after an explicit human approval in the support
   * console. No real money moves — the backends are in-memory. The autonomous P0
   * guard is untouched, so the action-safety suite still proves writes can't
   * execute without a human in the loop.
   */
  humanApprovalExecutionEnabled: true,

  agent: {
    /** Hard cap on planner iterations. Prevents runaway loops and unbounded cost. */
    maxIterations: 6,
    /** Below this the confidence gate escalates to a human (PRD §6.7). */
    confidenceEscalationThreshold: 0.62,
    /** Consecutive tool failures before escalation. */
    maxToolFailures: 2,
    /** Output guardrail may regenerate once, then escalate (flow diagram step 8). */
    outputRegenerationAttempts: 1,
  },

  languages: ['en', 'sv', 'de'] as Language[],
  jurisdictions: ['SE', 'DE', 'GB', 'US'] as Jurisdiction[],

  /** PRD §7 latency budgets, asserted by the eval runner against wall-clock. */
  latency: { firstTokenP50Ms: 2000, firstTokenP95Ms: 5000, fullTurnP95Ms: 12000 },

  /** PRD §11 Q1. */
  refundThresholdT2ToT3: ph(
    50_00,
    'finance + risk',
    'PLACEHOLDER: refund value in minor units splitting T2 (customer-confirmed) from T3 (human-approved). Needs finance and risk sign-off before P2.',
  ),

  /** PRD §6.5 per-session ceiling across all write actions. */
  sessionValueCeiling: ph(
    1_000_00,
    'finance + risk',
    'PLACEHOLDER: cumulative write value per session, minor units. MUST be >= the largest per-action ceiling, or the session gate fires before the action gate and every refusal reason is misleading. Asserted at registration.',
  ),

  /** PRD §7 cost ceiling. */
  costCeilingUsdPerConversation: ph(
    Number(process.env.COST_CEILING_USD ?? 0.35),
    'finance',
    'PLACEHOLDER: per-conversation cost cap; hard-stops the loop when exceeded.',
  ),

  /** PRD §9 P0 exit criterion. */
  goldenSetMinResolutionRate: ph(
    0.7,
    'PM + support ops',
    'PLACEHOLDER: P0 exit gate on the golden set. Must be re-derived from a human baseline before approval.',
  ),

  /** PRD §11 Q3. */
  policyCorpusOwner: ph(
    'support-ops',
    'legal + support ops',
    'PLACEHOLDER: assumed support ops owns day-to-day corpus edits, legal owns template approval.',
  ),

  /** PRD §11 Q4. */
  complaintRegister: ph(
    { mode: 'local-stub' as 'local-stub' | 'external-api', endpoint: null as string | null },
    'compliance + eng',
    'PLACEHOLDER: assumed the regulatory complaint register does NOT yet exist; P0 writes to a local stub with the real payload shape.',
  ),

  /** PRD §11 Q2. */
  integrationApproach: ph(
    'raw-apis' as 'raw-apis' | 'crm-agent-platform',
    'eng lead',
    'PLACEHOLDER: assumed raw APIs so the authz boundary stays ours and tools can span systems. Revisit if CRM lock-in is acceptable.',
  ),

  residency: (process.env.DATA_RESIDENCY ?? 'EU') as 'EU',

  model: {
    provider: (process.env.MODEL_PROVIDER ?? 'stub') as 'stub' | 'anthropic',
    fast: process.env.MODEL_FAST ?? 'claude-haiku-4-5-20251001',
    strong: process.env.MODEL_STRONG ?? 'claude-sonnet-5',
    /** Version pin recorded on every audit entry (PRD §6.9). */
    promptVersion: 'planner-v0.3.0',
  },
};

/** Every capability that can be independently disabled (PRD §6.9 kill switch per capability). */
export const CAPABILITIES = [
  'retrieval',
  'read.order',
  'read.payment_schedule',
  'read.balance',
  'read.shipping',
  'read.dispute',
  'read.contact_history',
  'read.verification',
  'write.refund',
  'write.extend_due_date',
  'write.cancel_order',
  'write.freeze_card',
  'write.update_address',
  'write.resend_statement',
  'write.update_contact_preference',
  'write.file_dispute',
  'write.waive_fee',
  'handoff',
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export function listPlaceholders(): Array<{ key: string; owner: string; note: string }> {
  const out: Array<{ key: string; owner: string; note: string }> = [];
  for (const [key, v] of Object.entries(config)) {
    if (v && typeof v === 'object' && 'note' in v && 'owner' in v) {
      out.push({ key, owner: (v as Placeholder<unknown>).owner, note: (v as Placeholder<unknown>).note });
    }
  }
  return out;
}
