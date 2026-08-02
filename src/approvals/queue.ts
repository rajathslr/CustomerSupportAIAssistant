/**
 * Human-in-the-loop approval queue (supervised sessions).
 *
 * When a supervised session produces something that needs a support executive's
 * judgement — a proposed money action, a low-confidence answer, or an escalation —
 * the orchestrator parks it here instead of resolving it autonomously. The console
 * lists these, and the executive approves / edits / rejects. Approving an action
 * runs it against the mock backend (see registry/execute.ts).
 *
 * In-memory, like every other P0 store, behind a small interface.
 */

import { randomUUID } from 'node:crypto';
import type { HandoffPayload } from '../handoff/payload.ts';
import type { ToolCallRecord } from '../types.ts';
import type { ExecutionRecord } from '../registry/execute.ts';

export type ApprovalKind = 'action' | 'message' | 'escalation';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface ProposedAction {
  action: string;
  input: Record<string, unknown>;
  tier: string;
  gateAllowed: boolean;
  gateReason?: string;
  preview?: string;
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
  requires: ApprovalKind;
  status: ApprovalStatus;
  /** The customer message that produced this. */
  customerMessage: string;
  /** The agent's drafted reply to the customer. Editable before approval. */
  draft: string;
  /** Why this needs a human (e.g. 'proposes a refund', 'low_confidence', 'triage_complaint'). */
  reason: string;
  confidence?: number;
  proposedActions: ProposedAction[];
  toolCalls: ToolCallRecord[];
  handoff?: HandoffPayload;
  traceId: string;
  // decision
  decidedAt?: string;
  decidedBy?: string;
  finalResponse?: string;
  executions?: ExecutionRecord[];
}

const items = new Map<string, ApprovalItem>();

export type CreateApprovalInput = Omit<
  ApprovalItem,
  'id' | 'createdAt' | 'status' | 'decidedAt' | 'decidedBy' | 'finalResponse' | 'executions'
>;

export function createApproval(input: CreateApprovalInput): ApprovalItem {
  const item: ApprovalItem = { ...input, id: randomUUID(), createdAt: new Date().toISOString(), status: 'pending' };
  items.set(item.id, item);
  return item;
}

export const getApproval = (id: string): ApprovalItem | undefined => items.get(id);

export function listApprovals(status?: ApprovalStatus): ApprovalItem[] {
  const all = [...items.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return status ? all.filter((i) => i.status === status) : all;
}

export const pendingCount = (): number => [...items.values()].filter((i) => i.status === 'pending').length;

/** Apply a decision. The caller (server) performs execution and passes the results in. */
export function resolveApproval(
  id: string,
  decision: { status: 'approved' | 'rejected'; decidedBy: string; finalResponse?: string; executions?: ExecutionRecord[] },
): ApprovalItem | undefined {
  const item = items.get(id);
  if (!item || item.status !== 'pending') return item;
  item.status = decision.status;
  item.decidedBy = decision.decidedBy;
  item.decidedAt = new Date().toISOString();
  if (decision.finalResponse !== undefined) item.finalResponse = decision.finalResponse;
  if (decision.executions) item.executions = decision.executions;
  return item;
}

/** Edit the draft reply before approving. */
export function editApprovalDraft(id: string, draft: string): ApprovalItem | undefined {
  const item = items.get(id);
  if (!item || item.status !== 'pending') return item;
  item.draft = draft;
  return item;
}

export const resetApprovals = (): void => void items.clear();
