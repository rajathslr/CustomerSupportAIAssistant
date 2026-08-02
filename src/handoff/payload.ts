/**
 * PRD §6.7 — human handoff.
 *
 * "A bare transcript is a failed handoff." The payload carries the transcript
 * PLUS the full tool-call log PLUS the agent's working hypothesis, so the human
 * arrives knowing what was checked, what came back, and what the agent thought
 * was going on. That is the difference between a warm transfer and a customer
 * repeating themselves.
 */

import { randomUUID } from 'node:crypto';
import type { EscalationReason, SessionContext, ToolCallRecord } from '../types.ts';
import type { TriageFlag } from '../guardrails/triage.ts';

export interface HandoffPayload {
  handoffId: string;
  createdAt: string;
  caseId: string;
  sessionId: string;
  customerId: string | null;
  channel: string;
  language: string;
  jurisdiction: string;
  reason: EscalationReason;
  priority: 'standard' | 'high' | 'immediate';
  triageFlags: TriageFlag[];
  transcript: Array<{ role: 'customer' | 'agent'; text: string; at: string }>;
  /** Every tool the agent called, its input, and what came back — successes and failures. */
  toolCallLog: ToolCallRecord[];
  /** What the agent believes the customer's problem is and what it would do next. */
  workingHypothesis: {
    summary: string;
    evidence: string[];
    proposedNextStep: string;
    confidence: number;
    /** Explicitly what the agent could NOT establish. Stops the human re-treading it. */
    unresolved: string[];
  };
  policySourcesConsulted: string[];
  /** Shown to the customer during the warm transfer. */
  queuePosition: number;
  /** The human resolves, then may hand control back to the agent (PRD §6.7 return path). */
  returnPathEnabled: boolean;
}

let queueDepth = 0;

export interface BuildHandoffInput {
  ctx: SessionContext;
  reason: EscalationReason;
  triageFlags: TriageFlag[];
  transcript: HandoffPayload['transcript'];
  toolCalls: ToolCallRecord[];
  hypothesis: HandoffPayload['workingHypothesis'];
  policySources: string[];
}

const PRIORITY: Partial<Record<EscalationReason, HandoffPayload['priority']>> = {
  triage_vulnerability: 'immediate',
  triage_financial_distress: 'immediate',
  triage_complaint: 'high',
  explicit_request: 'high',
};

export function buildHandoff(i: BuildHandoffInput): HandoffPayload {
  queueDepth += 1;
  return {
    handoffId: randomUUID(),
    createdAt: new Date().toISOString(),
    caseId: i.ctx.caseId,
    sessionId: i.ctx.sessionId,
    customerId: i.ctx.customerId,
    channel: i.ctx.channel,
    language: i.ctx.language,
    jurisdiction: i.ctx.jurisdiction,
    reason: i.reason,
    priority: PRIORITY[i.reason] ?? 'standard',
    triageFlags: i.triageFlags,
    transcript: i.transcript,
    toolCallLog: i.toolCalls,
    workingHypothesis: i.hypothesis,
    policySourcesConsulted: i.policySources,
    queuePosition: queueDepth,
    returnPathEnabled: true,
  };
}

/** Handoff is only complete when the human actually has the context, not when the agent stops. */
export function validateHandoff(p: HandoffPayload): { valid: boolean; problems: string[] } {
  const problems: string[] = [];
  if (p.transcript.length === 0) problems.push('empty transcript');
  if (!p.workingHypothesis.summary) problems.push('missing working hypothesis');
  if (p.workingHypothesis.evidence.length === 0 && p.toolCallLog.length > 0) {
    problems.push('tool calls were made but no evidence carried into the hypothesis');
  }
  return { valid: problems.length === 0, problems };
}

export const resetQueue = (): void => void (queueDepth = 0);
