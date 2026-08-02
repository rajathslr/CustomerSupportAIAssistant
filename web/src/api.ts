/**
 * Typed fetch wrapper for the P0 backend. Same-origin in production (Fastify
 * serves this bundle); proxied to :8080 in dev (see vite.config.ts).
 */
import type {
  ActionSummary,
  ApprovalItem,
  CapabilitySnapshot,
  Channel,
  ExecutionRecord,
  Jurisdiction,
  Language,
  PlaceholdersResponse,
  SeededCustomer,
  SessionContext,
  Span,
  TurnResponse,
} from './types.ts';

/** Thrown when the backend can't find the session (e.g. the server restarted). */
export class SessionExpiredError extends Error {
  constructor() {
    super('session expired');
    this.name = 'SessionExpiredError';
  }
}

async function req<T>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const { timeoutMs = 30_000, ...rest } = init ?? {};
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(rest.headers ?? {}) },
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error(`request timed out after ${Math.round(timeoutMs / 1000)}s`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  const body = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    // A turn/replay against a session the server no longer has → recover in the UI.
    if (res.status === 404 && /unknown session/i.test(String(body?.error ?? ''))) throw new SessionExpiredError();
    const message = body?.error ?? `${res.status} ${res.statusText}`;
    throw new Error(typeof message === 'string' ? message : JSON.stringify(message));
  }
  return body as T;
}

export interface OpenSessionInput {
  channel?: Channel;
  customerId?: string | null;
  jurisdiction?: Jurisdiction;
  language?: Language;
  supervised?: boolean;
}

export const api = {
  openSession: (input: OpenSessionInput) =>
    req<SessionContext>('/sessions', {
      method: 'POST',
      body: JSON.stringify({ channel: 'web', ...input }),
    }),

  turn: (
    sessionId: string,
    message: string,
    untrustedContext?: Array<{ source: string; text: string }>,
  ) =>
    req<TurnResponse>(`/sessions/${sessionId}/turns`, {
      method: 'POST',
      body: JSON.stringify({ message, untrustedContext }),
      timeoutMs: 90_000, // the live model can take ~10-30s across the plan loop
    }),

  stepUp: (sessionId: string) => req<SessionContext>(`/sessions/${sessionId}/stepup`, { method: 'POST' }),

  trace: (traceId: string) => req<Span[]>(`/traces/${traceId}`),

  customers: () => req<SeededCustomer[]>('/customers'),

  // -- approvals --
  approvals: (status?: 'pending' | 'approved' | 'rejected') =>
    req<ApprovalItem[]>(`/approvals${status ? `?status=${status}` : ''}`),

  approval: (id: string) => req<ApprovalItem>(`/approvals/${id}`),

  approve: (id: string, body: { decidedBy?: string; response?: string } = {}) =>
    req<{ approval: ApprovalItem; executions: ExecutionRecord[]; finalResponse: string }>(
      `/approvals/${id}/approve`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  reject: (id: string, body: { decidedBy?: string; response?: string } = {}) =>
    req<ApprovalItem>(`/approvals/${id}/reject`, { method: 'POST', body: JSON.stringify(body) }),

  editApproval: (id: string, draft: string) =>
    req<ApprovalItem>(`/approvals/${id}/edit`, { method: 'POST', body: JSON.stringify({ draft }) }),

  executions: () => req<ExecutionRecord[]>('/ops/executions'),

  capabilities: () => req<CapabilitySnapshot>('/ops/capabilities'),

  toggleCapability: (capability: string, enabled: boolean) =>
    req<CapabilitySnapshot>(`/ops/capabilities/${capability}`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),

  actions: () => req<ActionSummary[]>('/ops/actions'),

  placeholders: () => req<PlaceholdersResponse>('/ops/placeholders'),

  health: () => req<{ ok: boolean; phase: string; provider: string }>('/health'),
};
