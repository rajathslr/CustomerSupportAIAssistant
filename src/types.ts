import type { Capability, Jurisdiction, Language } from './config/index.ts';

export type RiskTier = 'T0' | 'T1' | 'T2' | 'T3' | 'T4';

export type Channel = 'app' | 'web' | 'email';

/**
 * The security context. Every tool call takes one of these; no tool ever accepts a
 * customerId as a free parameter from the model (PRD §6.2 — authz in the tool layer,
 * never by prompt instruction).
 */
export interface SessionContext {
  sessionId: string;
  caseId: string;
  channel: Channel;
  /** null => unauthenticated. Public FAQ only. */
  customerId: string | null;
  authenticated: boolean;
  /** Step-up auth completed this session (required for T2+). */
  stepUpVerified: boolean;
  jurisdiction: Jurisdiction;
  language: Language;
  residency: 'EU';
  startedAt: string;
  /**
   * Supervised sessions are driven by a human support executive. When true, the
   * orchestrator routes risk items (proposed write actions, low-confidence answers,
   * escalations) to the approval queue instead of resolving them autonomously.
   * Default false — the eval harness and autonomous path are unaffected.
   */
  supervised?: boolean;
}

export interface ToolResult<T = unknown> {
  ok: boolean;
  data?: T;
  /** Populated when ok === false. The agent must surface this, never paper over it. */
  error?: {
    kind: 'unauthorized' | 'not_found' | 'backend_unavailable' | 'invalid_input' | 'disabled';
    message: string;
    /** True when the correct behaviour is to tell the customer the system is down. */
    backendDown?: boolean;
  };
  /** Source/record ids for audit. */
  sources?: string[];
}

export interface ToolCallRecord {
  id: string;
  tool: string;
  input: unknown;
  result: ToolResult;
  startedAt: string;
  durationMs: number;
}

export interface RetrievedDoc {
  sourceId: string;
  title: string;
  jurisdiction: Jurisdiction | 'ALL';
  merchantId: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: string;
  text: string;
}

export type TurnOutcome =
  | { kind: 'answered'; text: string; sources: string[]; confidence: number }
  | { kind: 'escalated'; reason: EscalationReason; text: string }
  | { kind: 'blocked'; reason: string; text: string }
  /**
   * Supervised mode only: the turn is parked awaiting a human support executive's
   * decision. `text` is the holding line shown to the customer; the drafted reply
   * and any proposed action live on the referenced approval item.
   */
  | { kind: 'pending_approval'; approvalId: string; text: string; requires: 'action' | 'message' | 'escalation' };

export type EscalationReason =
  | 'triage_vulnerability'
  | 'triage_financial_distress'
  | 'triage_complaint'
  | 'explicit_request'
  | 'low_confidence'
  | 'repeated_tool_failure'
  | 'no_grounding'
  | 'restricted_tier'
  | 'output_guardrail_failure'
  | 'cost_ceiling'
  | 'iteration_cap';

export interface TurnRequest {
  sessionId: string;
  message: string;
  /** Untrusted text pulled in from merchants, documents, email subjects. */
  untrustedContext?: Array<{ source: string; text: string }>;
}

export interface TurnResponse {
  outcome: TurnOutcome;
  traceId: string;
  toolCalls: ToolCallRecord[];
  handoff?: import('./handoff/payload.ts').HandoffPayload;
  costUsd: number;
  latencyMs: number;
  capabilitiesUsed: Capability[];
}
