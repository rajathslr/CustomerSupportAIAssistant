/**
 * Mock core-banking / commerce backends.
 *
 * These stand in for the real systems and exist so the whole agent loop is
 * testable without production access (PRD appendix step 2). They also model
 * the two behaviours the agent must handle honestly:
 *   - outages  (`setOutage`) → the agent must say the system is down
 *   - absence  (not found)   → the agent must not invent a status
 *
 * NOTE: these functions take a customerId, but nothing outside `src/tools`
 * may call them directly. The authorization check lives in the tool layer.
 */

import * as fx from './fixtures.ts';

export type BackendName = 'orders' | 'shipping' | 'payments' | 'balance' | 'disputes' | 'contacts' | 'kyc';

const outages = new Set<BackendName>();
export const setOutage = (b: BackendName, down: boolean): void => void (down ? outages.add(b) : outages.delete(b));
export const resetOutages = (): void => void outages.clear();

export class BackendUnavailableError extends Error {
  readonly backend: BackendName;
  constructor(backend: BackendName) {
    super(`backend ${backend} unavailable`);
    this.backend = backend;
  }
}

function guard(b: BackendName): void {
  if (outages.has(b)) throw new BackendUnavailableError(b);
}

export const backend = {
  listOrders(customerId: string): fx.Order[] {
    guard('orders');
    return fx.orders.filter((o) => o.customerId === customerId);
  },
  getOrder(orderId: string): fx.Order | undefined {
    guard('orders');
    return fx.orders.find((o) => o.id === orderId);
  },
  getShipment(orderId: string): fx.Shipment | undefined {
    guard('shipping');
    return fx.shipments.find((s) => s.orderId === orderId);
  },
  listPayments(customerId: string): fx.Payment[] {
    guard('payments');
    return fx.payments.filter((p) => p.customerId === customerId);
  },
  getBalance(customerId: string): fx.Balance | undefined {
    guard('balance');
    return fx.balances.find((b) => b.customerId === customerId);
  },
  listDisputes(customerId: string): fx.Dispute[] {
    guard('disputes');
    return fx.disputes.filter((d) => d.customerId === customerId);
  },
  listContacts(customerId: string): fx.Contact[] {
    guard('contacts');
    return fx.contacts.filter((c) => c.customerId === customerId);
  },
  getVerification(customerId: string): fx.Verification | undefined {
    guard('kyc');
    return fx.verifications.find((v) => v.customerId === customerId);
  },
};
