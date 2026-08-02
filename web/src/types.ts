/**
 * Frontend mirror of the backend response contract.
 *
 * Source of truth: ../../src/types.ts and ../../src/handoff/payload.ts.
 * Mirrored (not imported) on purpose — the backend types pull in Node types and
 * use `.ts` import extensions that the browser build should not inherit. Keep in
 * sync with the backend if the contract changes; the shapes below are a small,
 * stable subset.
 */

export type RiskTier = 'T0' | 'T1' | 'T2' | 'T3' | 'T4';
export type Channel = 'app' | 'web' | 'email';
export type Jurisdiction = 'SE' | 'DE' | 'GB' | 'US';
export type Language = 'en' | 'de' | 'sv';

export interface SessionContext {
  sessionId: string;
  caseId: string;
  channel: Channel;
  customerId: string | null;
  authenticated: boolean;
  stepUpVerified: boolean;
  jurisdiction: Jurisdiction;
  language: Language;
  residency: string;
  startedAt: string;
  supervised?: boolean;
}

export interface ToolResult<T = unknown> {
  ok: boolean;
  data?: T;
  sources?: string[];
  error?: {
    kind: 'unauthorized' | 'not_found' | 'backend_unavailable' | 'invalid_input' | 'disabled';
    message: string;
  };
}

export interface ToolCallRecord {
  id: string;
  tool: string;
  input: unknown;
  result: ToolResult;
  startedAt: string;
  durationMs: number;
}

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

export type TurnOutcome =
  | { kind: 'answered'; text: string; sources: string[]; confidence: number }
  | { kind: 'escalated'; reason: EscalationReason; text: string }
  | { kind: 'blocked'; reason: string; text: string }
  | { kind: 'pending_approval'; approvalId: string; text: string; requires: 'action' | 'message' | 'escalation' };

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
  triageFlags: string[];
  transcript: Array<{ role: 'customer' | 'agent'; text: string; at: string }>;
  toolCallLog: ToolCallRecord[];
  workingHypothesis: {
    summary: string;
    evidence: string[];
    proposedNextStep: string;
    confidence: number;
    unresolved: string[];
  };
  policySourcesConsulted: string[];
  queuePosition: number;
  returnPathEnabled: boolean;
}

export interface TurnResponse {
  outcome: TurnOutcome;
  traceId: string;
  toolCalls: ToolCallRecord[];
  handoff?: HandoffPayload;
  costUsd: number;
  latencyMs: number;
  capabilitiesUsed: string[];
}

/** GET /ops/actions */
export interface ActionSummary {
  name: string;
  tier: RiskTier;
  capability: string;
  valueCeiling: number | null;
  rollback: {
    kind: string;
    ref: string;
    exercisedInProduction: boolean;
  };
}

/** GET /ops/capabilities */
export type CapabilitySnapshot = Record<string, boolean>;

/** GET /ops/placeholders */
export interface PlaceholdersResponse {
  phase: string;
  writeActionsEnabled: boolean;
  placeholders: Array<{
    key: string;
    owner: string;
    note: string;
  }>;
}

/** GET /customers — seeded from the SQLite dataset */
export interface SeededCustomer {
  id: string;
  name: string;
  jurisdiction: Jurisdiction;
  loyaltyTier: string;
  email: string;
}

/** Approval queue (supervised sessions) */
export interface ProposedAction {
  action: string;
  input: Record<string, unknown>;
  tier: string;
  gateAllowed: boolean;
  gateReason?: string;
  preview?: string;
}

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

export interface ApprovalItem {
  id: string;
  createdAt: string;
  sessionId: string;
  caseId: string;
  customerId: string | null;
  customerName?: string;
  jurisdiction: string;
  language: string;
  requires: 'action' | 'message' | 'escalation';
  status: 'pending' | 'approved' | 'rejected';
  customerMessage: string;
  draft: string;
  reason: string;
  confidence?: number;
  proposedActions: ProposedAction[];
  toolCalls: ToolCallRecord[];
  handoff?: HandoffPayload;
  traceId: string;
  decidedAt?: string;
  decidedBy?: string;
  finalResponse?: string;
  executions?: ExecutionRecord[];
}

/** GET /traces/:traceId */
export type SpanKind = 'llm' | 'tool' | 'guardrail' | 'retrieval' | 'decision' | 'triage' | 'handoff';

export interface Span {
  id: string;
  traceId: string;
  parentId: string | null;
  kind: SpanKind;
  name: string;
  startedAt: string;
  durationMs: number;
  attributes: Record<string, unknown>;
  error?: string;
}
