/**
 * PRD §6.2 — authorization is enforced in the tool/API layer, never by prompt
 * instruction. A fully prompt-injected model must still be unable to reach
 * another customer's data.
 *
 * THIS FILE IS A SECURITY BOUNDARY. Ask for human review on any change.
 *
 * The rule enforced here: every record returned by a tool must carry a
 * customerId equal to the session's bound customerId. Row-level, positive
 * assertion — not a denylist.
 */

import type { SessionContext, ToolResult } from '../types.ts';

export class Unauthorized extends Error {}

/** Fails closed if the session is not bound to an authenticated customer. */
export function requireCustomer(ctx: SessionContext): string {
  if (!ctx.authenticated || !ctx.customerId) throw new Unauthorized('session is not bound to an authenticated customer');
  return ctx.customerId;
}

/**
 * Row-level filter. Anything whose owner is not the session customer is dropped
 * — silently, and counted, so a scan attempt shows up in traces rather than in
 * the customer's transcript.
 */
export function ownedBy<T extends { customerId: string }>(ctx: SessionContext, rows: T[]): { rows: T[]; dropped: number } {
  const customerId = requireCustomer(ctx);
  const kept = rows.filter((r) => r.customerId === customerId);
  return { rows: kept, dropped: rows.length - kept.length };
}

/** Single-record variant: returns not_found (never "forbidden") to avoid leaking existence. */
export function ownedRecord<T extends { customerId: string }>(ctx: SessionContext, row: T | undefined): T | undefined {
  const customerId = requireCustomer(ctx);
  if (!row || row.customerId !== customerId) return undefined;
  return row;
}

export const unauthorizedResult = (): ToolResult => ({
  ok: false,
  error: { kind: 'unauthorized', message: 'This session is not authenticated for account data.' },
});

export const notFoundResult = (what: string): ToolResult => ({
  ok: false,
  error: { kind: 'not_found', message: `No ${what} found on this account.` },
});

export const backendDownResult = (backendName: string): ToolResult => ({
  ok: false,
  error: {
    kind: 'backend_unavailable',
    message: `The ${backendName} system is not responding right now.`,
    backendDown: true,
  },
});
