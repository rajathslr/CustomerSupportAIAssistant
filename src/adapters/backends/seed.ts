/**
 * Seed the mock backends with REAL customer + order data from the downloaded
 * SQLite dataset (data/ecommerce_project.db — synthetic UK e-commerce data,
 * octaprice-style relational set), then synthesize the Klarna-specific layer the
 * dataset does not carry: BNPL instalment schedules, a duplicate charge, a
 * dispute, contact history, verification and a derived balance.
 *
 * Design constraints:
 *  - Runs ONLY at server startup (server.ts), never at import time — it needs
 *    `node:sqlite` (behind --experimental-sqlite) which the test/eval processes
 *    do not load. Tests keep using the curated fixtures only.
 *  - ADDITIVE: it pushes new customers (ids `cus_db_*`) into the fixture arrays.
 *    It never touches cus_1001 / cus_2002, so the golden set is unaffected.
 *  - Deterministic: no randomness, so a given DB always seeds the same records.
 */

import { createRequire } from 'node:module';
import type { Balance, Contact, Dispute, Order, Payment, Shipment, Verification } from './fixtures.ts';
import * as fx from './fixtures.ts';

const require = createRequire(import.meta.url);

export interface SeededCustomer {
  id: string;
  name: string;
  jurisdiction: Order['jurisdiction'];
  loyaltyTier: string;
  email: string;
}

const CCY: Record<Order['jurisdiction'], Order['currency']> = { GB: 'GBP', DE: 'EUR', US: 'USD', SE: 'SEK' };
// Dataset countries → the four jurisdictions the agent serves. Spread across all four.
const JURIS: Order['jurisdiction'][] = ['GB', 'DE', 'US', 'GB', 'DE'];

const STATUS: Record<string, Order['status']> = {
  Delivered: 'delivered',
  Shipped: 'shipped',
  Placed: 'placed',
  Cancelled: 'cancelled',
  Returned: 'returned',
};

let seeded: SeededCustomer[] | null = null;

/** Idempotent. Returns the list of seeded customers (for the /customers picker). */
export function seedFromSqlite(dbPath: string, limit = 5): SeededCustomer[] {
  if (seeded) return seeded;

  // Required lazily (not a top-level import) so merely importing this module does
  // not force the experimental sqlite flag; only calling it does.
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });

  // Customers with a usable email and at least two orders — the interesting ones.
  const rows = db
    .prepare(
      `SELECT c.customer_id, c.full_name, c.email, c.loyalty_tier
         FROM customers c
         JOIN orders o ON o.customer_id = c.customer_id
        WHERE c.email IS NOT NULL
        GROUP BY c.customer_id
       HAVING COUNT(o.order_id) >= 2
        ORDER BY c.customer_id
        LIMIT ?`,
    )
    .all(limit) as Array<{ customer_id: number; full_name: string; email: string; loyalty_tier: string }>;

  const out: SeededCustomer[] = [];

  rows.forEach((c, idx) => {
    const custId = `cus_db_${c.customer_id}`;
    const jurisdiction = JURIS[idx % JURIS.length]!;
    const currency = CCY[jurisdiction];

    // This customer will carry the demo duplicate-charge (so the exec can approve a refund).
    const isDuplicateCase = idx === 0;
    // This customer is deliberately in arrears (overdue instalments).
    const isArrears = idx === 1;

    const orders = db
      .prepare(
        `SELECT order_id, order_date, order_status, shipping_method, shipping_fee
           FROM orders WHERE customer_id = ? ORDER BY order_date DESC LIMIT 4`,
      )
      .all(c.customer_id) as Array<{
      order_id: number;
      order_date: string;
      order_status: string;
      shipping_method: string;
      shipping_fee: number;
    }>;

    let outstandingMinor = 0;

    orders.forEach((o, oi) => {
      const orderId = `ord_db_${o.order_id}`;

      const items = db
        .prepare(
          `SELECT oi.quantity, oi.line_total, p.product_name, p.brand
             FROM order_items oi JOIN products p ON p.product_id = oi.product_id
            WHERE oi.order_id = ?`,
        )
        .all(o.order_id) as Array<{ quantity: number; line_total: number; product_name: string; brand: string }>;

      const totalMinor = Math.max(
        100,
        Math.round(items.reduce((s, it) => s + (it.line_total || 0), 0) * 100),
      );
      const brand = items[0]?.brand ?? 'Marketplace';
      const merchantName = brand;
      const merchantId = `mer_${brand.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      const placedAt = `${o.order_date}T10:00:00Z`;
      const status = STATUS[o.order_status] ?? 'placed';

      fx.orders.push({
        id: orderId,
        customerId: custId,
        merchantId,
        merchantName,
        merchantNote: items[0] ? `Contains: ${items[0].product_name}.` : 'Standard order.',
        placedAt,
        currency,
        totalMinor,
        status,
        jurisdiction,
      } satisfies Order);

      // Shipment for anything not delivered/cancelled.
      if (status === 'shipped' || status === 'placed') {
        fx.shipments.push({
          orderId,
          carrier: jurisdiction === 'DE' ? 'DHL' : jurisdiction === 'US' ? 'UPS' : 'Royal Mail',
          tracking: `TRK${o.order_id}${jurisdiction}`,
          status: status === 'placed' ? 'label_created' : 'in_transit',
          lastScanAt: `${o.order_date}T14:30:00Z`,
          etaDate: addDays(o.order_date, 5),
        } satisfies Shipment);
      } else if (status === 'delivered') {
        fx.shipments.push({
          orderId,
          carrier: jurisdiction === 'DE' ? 'DHL' : jurisdiction === 'US' ? 'UPS' : 'Royal Mail',
          tracking: `TRK${o.order_id}${jurisdiction}`,
          status: 'delivered',
          lastScanAt: `${addDays(o.order_date, 3)}T09:12:00Z`,
          etaDate: null,
        } satisfies Shipment);
      }

      // BNPL: three monthly instalments. First settled, the rest scheduled — unless
      // this customer is in arrears, in which case the outstanding ones are overdue.
      const per = Math.floor(totalMinor / 3);
      const parts = [per, per, totalMinor - 2 * per];
      parts.forEach((amt, pi) => {
        const dueDate = addMonths(o.order_date, pi);
        const paid = pi === 0 && status !== 'cancelled';
        const overdue = isArrears && !paid;
        const pStatus: Payment['status'] = paid ? 'paid' : overdue ? 'overdue' : 'scheduled';
        if (pStatus !== 'paid') outstandingMinor += amt;
        fx.payments.push({
          id: `pay_db_${o.order_id}_${pi}`,
          customerId: custId,
          orderId,
          dueDate,
          amountMinor: amt,
          currency,
          status: pStatus,
          attempts: overdue ? 2 : paid ? 1 : 0,
        } satisfies Payment);
      });

      // Duplicate charge on the first customer's first order: a second identical
      // settled instalment on the same date — the exact shape the refund flow detects.
      if (isDuplicateCase && oi === 0) {
        fx.payments.push({
          id: `pay_db_${o.order_id}_0_dup`,
          customerId: custId,
          orderId,
          dueDate: addMonths(o.order_date, 0),
          amountMinor: parts[0]!,
          currency,
          status: 'paid',
          attempts: 1,
        } satisfies Payment);
      }

      // A dispute on a returned order, so dispute-status has something to read.
      if (status === 'returned') {
        fx.disputes.push({
          id: `dis_db_${o.order_id}`,
          customerId: custId,
          orderId,
          openedAt: `${addDays(o.order_date, 4)}T12:00:00Z`,
          status: 'under_review',
          reason: 'Item returned — refund not yet received',
        } satisfies Dispute);
      }
    });

    fx.balances.push({
      customerId: custId,
      currency,
      outstandingMinor,
      creditLimitMinor: 2_000_00,
      availableMinor: Math.max(0, 2_000_00 - outstandingMinor),
      inArrears: isArrears,
    } satisfies Balance);

    fx.contacts.push({
      id: `con_db_${c.customer_id}`,
      customerId: custId,
      at: '2026-07-15T10:00:00Z',
      channel: 'app',
      summary: isArrears ? 'Asked about missed payments' : 'General order enquiry',
      resolved: !isArrears,
    } satisfies Contact);

    fx.verifications.push({
      customerId: custId,
      emailVerified: true,
      phoneVerified: idx % 2 === 0,
      kycLevel: idx % 2 === 0 ? 'full' : 'basic',
    } satisfies Verification);

    out.push({ id: custId, name: c.full_name, jurisdiction, loyaltyTier: c.loyalty_tier, email: c.email });
  });

  db.close();
  seeded = out;
  return out;
}

export const listSeededCustomers = (): SeededCustomer[] => seeded ?? [];

// --- small date helpers (UTC, deterministic) -------------------------------

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMonths(isoDate: string, months: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}
