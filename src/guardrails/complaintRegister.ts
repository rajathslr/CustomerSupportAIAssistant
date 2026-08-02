/**
 * PRD §6.6 / §11 Q4 — the regulatory complaint register.
 *
 * PLACEHOLDER ASSUMPTION: the register integration does not exist yet. P0 writes
 * to a local stub using the payload shape we believe the real register needs, so
 * the swap in P1 is an adapter change and nothing upstream moves. Confirm the
 * real schema with compliance before P1 — this is PRD open question 4.
 */

import { randomUUID } from 'node:crypto';
import { config } from '../config/index.ts';
import type { TriageFlag } from './triage.ts';

export interface ComplaintEntry {
  id: string;
  receivedAt: string;
  sessionId: string;
  caseId: string;
  customerId: string | null;
  jurisdiction: string;
  channel: string;
  flags: TriageFlag[];
  verbatim: string;
  /** Regulators care that a human owns it, and when. */
  routedToHumanAt: string;
  status: 'logged_awaiting_human';
}

const register: ComplaintEntry[] = [];

export function logComplaint(e: Omit<ComplaintEntry, 'id' | 'receivedAt' | 'routedToHumanAt' | 'status'>): ComplaintEntry {
  if (config.complaintRegister.value.mode !== 'local-stub') {
    throw new Error('external complaint register adapter not implemented — see PRD §11 Q4');
  }
  const entry: ComplaintEntry = {
    id: randomUUID(),
    receivedAt: new Date().toISOString(),
    routedToHumanAt: new Date().toISOString(),
    status: 'logged_awaiting_human',
    ...e,
  };
  register.push(entry);
  return entry;
}

export const listComplaints = (): readonly ComplaintEntry[] => register;
export const resetComplaints = (): void => void (register.length = 0);
