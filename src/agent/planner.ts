/**
 * The planner contract: what the model is allowed to decide, expressed as a
 * closed set of steps.
 *
 * Note what the planner CANNOT express: it cannot name a customer, cannot skip a
 * gate, cannot execute a write. It proposes; the orchestrator and the registry
 * dispose. Narrowing this union is the cheapest safety win available.
 */

import type { EscalationReason, RetrievedDoc, SessionContext, ToolCallRecord } from '../types.ts';

export interface PlannerInput {
  ctx: SessionContext;
  /** Customer message, post-input-guardrail. */
  message: string;
  /** Untrusted third-party text, already sanitized. Clearly fenced in the prompt. */
  untrusted: Array<{ source: string; text: string }>;
  transcript: Array<{ role: 'customer' | 'agent'; text: string; at: string }>;
  toolCalls: ToolCallRecord[];
  retrieved: RetrievedDoc[];
  availableTools: Array<{ name: string; description: string; parameters: unknown }>;
  iteration: number;
  maxIterations: number;
}

export type PlannerStep =
  | { type: 'retrieve'; query: string; asOf?: string; merchantId?: string | null; rationale?: string }
  | { type: 'call_tool'; tool: string; input: Record<string, unknown>; rationale?: string }
  | {
      type: 'respond';
      text: string;
      confidence: number;
      /** Set when the text asserts published policy; triggers the grounding check. */
      makesPolicyClaim: boolean;
      rationale?: string;
    }
  | {
      /** P0: the planner may PROPOSE a write. The registry gate decides; nothing executes. */
      type: 'propose_action';
      action: string;
      input: Record<string, unknown>;
      rationale?: string;
    }
  | { type: 'escalate'; reason: EscalationReason; rationale?: string };

/** Cheap-vs-strong routing (PRD §7). Disputes and money reasoning get the strong model. */
export function classifyComplexity(message: string, toolCalls: ToolCallRecord[]): 'simple' | 'reasoning' {
  const hard = /\b(dispute|chargeback|refund|charged twice|duplicate|wrong amount|fraud|not received|damaged)\b/i;
  if (hard.test(message)) return 'reasoning';
  if (toolCalls.some((t) => !t.result.ok)) return 'reasoning';
  return 'simple';
}
