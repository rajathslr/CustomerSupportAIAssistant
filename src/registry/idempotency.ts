/**
 * PRD §6.5 — idempotency key per action; a retry must never double-execute.
 *
 * P0: in-memory store with the same semantics a Redis/Postgres implementation
 * must provide (atomic claim, replay of the stored result, in-flight collision).
 */

export type ClaimOutcome<T> =
  | { status: 'claimed'; commit: (result: T) => void; release: () => void }
  | { status: 'replayed'; result: T }
  | { status: 'in_flight' };

interface Entry<T> {
  state: 'in_flight' | 'done';
  result?: T;
  at: number;
}

const store = new Map<string, Entry<unknown>>();

/** Keys are scoped by customer so one customer's key can never replay another's result. */
export const idempotencyKey = (customerId: string, action: string, key: string): string =>
  `${customerId}::${action}::${key}`;

export function claim<T>(scopedKey: string): ClaimOutcome<T> {
  const existing = store.get(scopedKey) as Entry<T> | undefined;
  if (existing?.state === 'done') return { status: 'replayed', result: existing.result as T };
  if (existing?.state === 'in_flight') return { status: 'in_flight' };

  store.set(scopedKey, { state: 'in_flight', at: Date.now() });
  return {
    status: 'claimed',
    commit: (result: T) => store.set(scopedKey, { state: 'done', result, at: Date.now() }),
    release: () => store.delete(scopedKey),
  };
}

export const resetIdempotency = (): void => void store.clear();
