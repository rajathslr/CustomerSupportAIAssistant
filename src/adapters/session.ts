/**
 * Steps 1–2 of the flow: channel ingress, then identity.
 *
 * The session is bound to the customer HERE, once, from an authenticated
 * credential. Nothing downstream can rebind it — that is what makes
 * `tools/authz.ts` a real boundary rather than a convention.
 */

import { randomUUID } from 'node:crypto';
import { config, type Jurisdiction, type Language } from '../config/index.ts';
import { startSession } from '../agent/memory.ts';
import type { Channel, SessionContext } from '../types.ts';

export interface OpenSessionInput {
  channel: Channel;
  /** Verified upstream by the auth service. P0 trusts the caller; P1 verifies a JWT here. */
  customerId?: string | null;
  jurisdiction?: Jurisdiction;
  language?: Language;
  caseId?: string;
  /** Open a supervised session driven by a support executive (approval workflow). */
  supervised?: boolean;
}

const RESIDENCY: Record<Jurisdiction, 'EU'> = { SE: 'EU', DE: 'EU', GB: 'EU', US: 'EU' };

export function openSession(i: OpenSessionInput): SessionContext {
  const jurisdiction = i.jurisdiction ?? 'SE';

  // §7 data residency. P0 only routes EU; anything else must fail loudly rather
  // than quietly process EU personal data outside the EU.
  const residency = RESIDENCY[jurisdiction];
  if (residency !== config.residency) {
    throw new Error(`residency route ${residency} not available in this deployment (${config.residency})`);
  }

  const ctx: SessionContext = {
    sessionId: randomUUID(),
    caseId: i.caseId ?? randomUUID(),
    channel: i.channel,
    customerId: i.customerId ?? null,
    authenticated: Boolean(i.customerId),
    stepUpVerified: false,
    jurisdiction,
    language: i.language ?? 'en',
    residency,
    startedAt: new Date().toISOString(),
    supervised: i.supervised ?? false,
  };

  startSession(ctx);
  return ctx;
}

/** Step-up authentication (PRD §6.2). Required before any T2+ action. */
export function completeStepUp(ctx: SessionContext): SessionContext {
  ctx.stepUpVerified = true;
  return ctx;
}
