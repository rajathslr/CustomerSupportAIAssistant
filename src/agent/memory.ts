/**
 * PRD §6.8 — session memory (ephemeral) kept structurally distinct from customer
 * profile memory (durable). They are different types in different stores on purpose:
 * it should be impossible to accidentally persist a session turn into the profile.
 *
 * Profile memory is customer-visible and customer-deletable; `eraseProfile` is the
 * GDPR erasure path and must purge, not tombstone.
 *
 * Memory is NEVER a substitute for reading live account state. Nothing in here
 * stores balances, order statuses or payment dates — only stable preferences and
 * context. If you find yourself adding `lastKnownBalance`, stop.
 */

import type { Channel, SessionContext, ToolCallRecord } from '../types.ts';

export interface SessionMemory {
  sessionId: string;
  ctx: SessionContext;
  turns: Array<{ role: 'customer' | 'agent'; text: string; at: string }>;
  toolCalls: ToolCallRecord[];
  /** Cumulative value committed by write actions this session, minor units. */
  sessionValue: number;
  costUsd: number;
  /** Set once the customer has been handed to a human; the agent stops planning. */
  handedOff: boolean;
}

export interface ProfileMemory {
  customerId: string;
  /** Consented, durable, customer-visible. Preferences only — never account state. */
  preferredLanguage?: string;
  preferredName?: string;
  /** e.g. "prefers email over push". Free text the customer can read and delete. */
  notes: string[];
  consentGivenAt: string;
}

const sessions = new Map<string, SessionMemory>();
const profiles = new Map<string, ProfileMemory>();

export function startSession(ctx: SessionContext): SessionMemory {
  const mem: SessionMemory = { sessionId: ctx.sessionId, ctx, turns: [], toolCalls: [], sessionValue: 0, costUsd: 0, handedOff: false };
  sessions.set(ctx.sessionId, mem);
  return mem;
}

export const getSession = (sessionId: string): SessionMemory | undefined => sessions.get(sessionId);

/** Cross-channel continuity (PRD §6.1): same caseId, different channel, same thread. */
export function resumeOnChannel(sessionId: string, channel: Channel): SessionMemory | undefined {
  const mem = sessions.get(sessionId);
  if (!mem) return undefined;
  mem.ctx = { ...mem.ctx, channel };
  return mem;
}

export function getProfile(customerId: string): ProfileMemory | undefined {
  return profiles.get(customerId);
}

export function upsertProfile(p: ProfileMemory): void {
  profiles.set(p.customerId, p);
}

/** GDPR erasure. Purges profile memory outright and drops session memory too. */
export function eraseProfile(customerId: string): { profilePurged: boolean; sessionsDropped: number } {
  const profilePurged = profiles.delete(customerId);
  let sessionsDropped = 0;
  for (const [id, mem] of sessions) {
    if (mem.ctx.customerId === customerId) {
      sessions.delete(id);
      sessionsDropped += 1;
    }
  }
  return { profilePurged, sessionsDropped };
}

export function resetMemory(): void {
  sessions.clear();
  profiles.clear();
}
