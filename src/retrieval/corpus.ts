/**
 * PRD §6.3 — policy corpus.
 *
 * Every document is versioned and dated. `effectiveFrom`/`effectiveTo` are the
 * whole point: the agent must retrieve the policy in force AT THE TIME OF
 * PURCHASE, not today's. Note doc_returns_se v1 and v2 below — a customer who
 * bought in June is owed the 30-day window, not the 14-day one.
 *
 * Owner: see config.policyCorpusOwner (PLACEHOLDER, PRD §11 Q3).
 * Ops edits this corpus without an eng deploy in P1; in P0 it is a checked-in file.
 */

import type { RetrievedDoc } from '../types.ts';

export const corpus: RetrievedDoc[] = [
  {
    sourceId: 'doc_returns_se_v1',
    title: 'Returns and refunds — Sweden',
    jurisdiction: 'SE',
    merchantId: null,
    effectiveFrom: '2025-01-01',
    effectiveTo: '2026-06-30',
    version: '1.0',
    text:
      'Customers in Sweden may return an item within 30 days of delivery for a full refund. ' +
      'Refunds are issued to the original payment method and typically arrive within 3–5 business days. ' +
      'Return shipping is free where the merchant provides a prepaid label.',
  },
  {
    sourceId: 'doc_returns_se_v2',
    title: 'Returns and refunds — Sweden',
    jurisdiction: 'SE',
    merchantId: null,
    effectiveFrom: '2026-07-01',
    effectiveTo: null,
    version: '2.0',
    text:
      'Customers in Sweden may return an item within 14 days of delivery for a full refund. ' +
      'Refunds are issued to the original payment method and typically arrive within 3–5 business days.',
  },
  {
    sourceId: 'doc_returns_se_nordic_v1',
    title: 'Returns — Nordic Living merchant overlay',
    jurisdiction: 'SE',
    merchantId: 'mer_nordic',
    effectiveFrom: '2025-01-01',
    effectiveTo: null,
    version: '1.1',
    text:
      'Nordic Living extends the standard return window to 60 days on all furniture and homeware. ' +
      'Assembled items must be returned in original packaging.',
  },
  {
    sourceId: 'doc_duplicate_charge_v1',
    title: 'Duplicate charges',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2025-03-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'Where two identical payments are settled against the same instalment, the duplicate is refunded to the ' +
      'original payment method. Investigation takes up to 2 business days; the refund is issued automatically once confirmed.',
  },
  {
    sourceId: 'doc_due_dates_v2',
    title: 'Payment due dates and extensions',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2026-02-01',
    effectiveTo: null,
    version: '2.0',
    text:
      'A payment due date may be moved back by up to 14 days once per instalment, at no cost and with no interest. ' +
      'Extensions do not affect credit reporting. Repeated extensions may indicate financial difficulty and are handled by a specialist.',
  },
  {
    sourceId: 'doc_delivery_v1',
    title: 'Delivery and tracking',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2025-01-01',
    effectiveTo: null,
    version: '1.2',
    text:
      'Tracking updates come from the carrier and can lag by up to 24 hours. An order is only considered lost once ' +
      'the carrier has recorded no scan for 7 consecutive days past the estimated delivery date.',
  },
  {
    sourceId: 'doc_disputes_v1',
    title: 'Disputes and chargebacks',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2025-06-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'A dispute is reviewed within 10 business days. Payments on the disputed amount are paused while a dispute is under review. ' +
      'The customer is notified of the outcome by email.',
  },
  {
    sourceId: 'doc_returns_de_v1',
    title: 'Returns and refunds — Germany',
    jurisdiction: 'DE',
    merchantId: null,
    effectiveFrom: '2025-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'Customers in Germany have a statutory 14-day right of withdrawal, allowing them to cancel and return an item ' +
      'within 14 days of receiving the goods. Refunds are issued to the original payment method and typically arrive ' +
      'within 3–5 business days.',
  },
  {
    sourceId: 'doc_returns_gb_v1',
    title: 'Returns and refunds — United Kingdom',
    jurisdiction: 'GB',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'Customers in the United Kingdom may cancel and return an item within 14 days of delivery, in line with the ' +
      'Consumer Contracts Regulations. Refunds are issued to the original payment method within 14 days of the ' +
      'returned item being received, and typically arrive within 3–5 business days. Return shipping is free where ' +
      'the merchant provides a prepaid label.',
  },
  {
    sourceId: 'doc_returns_us_v1',
    title: 'Returns and refunds — United States',
    jurisdiction: 'US',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'Customers in the United States may return an item within 30 days of delivery for a full refund to the ' +
      'original payment method. Refunds typically arrive within 3–5 business days. Items should be unused and in ' +
      'their original packaging where applicable.',
  },
  {
    sourceId: 'doc_cancellation_v1',
    title: 'Order cancellation',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'An order may be cancelled free of charge at any time before it has shipped. Once an order has shipped it can ' +
      'no longer be cancelled — the item may instead be returned under the returns policy after delivery. Cancelling ' +
      'an order also stops any scheduled instalments for that order, and any amount already paid is refunded to the ' +
      'original payment method within 3–5 business days.',
  },
  {
    sourceId: 'doc_late_payment_v1',
    title: 'Missed and late payments',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'If a scheduled payment is missed, a late fee may be applied after a grace period of 7 days. A late fee can be ' +
      'waived once as a goodwill gesture when the customer gets in touch. Repeatedly missed payments may be reported ' +
      'to credit reference agencies. Customers in financial difficulty are moved to a specialist hardship team and ' +
      'are not charged further fees while a hardship arrangement is in place.',
  },
  {
    sourceId: 'doc_address_change_v1',
    title: 'Delivery address changes',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'A delivery address can be changed at no cost while an order is still being prepared and has not yet been ' +
      'dispatched. Once an order has shipped the delivery address can no longer be changed; the parcel must be ' +
      'redirected through the carrier or returned. Changing a billing address does not affect an order already placed.',
  },
  {
    sourceId: 'doc_damaged_item_v1',
    title: 'Damaged, faulty or wrong items',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'An item that arrives damaged, faulty, or materially not as described may be returned for a full refund or a ' +
      'replacement at no cost, regardless of the standard return window. The customer may be asked for a photo of the ' +
      'fault. Where the merchant disputes the fault, a formal dispute is opened on the customer’s behalf.',
  },
  {
    sourceId: 'doc_card_security_v1',
    title: 'Lost or stolen card and suspected fraud',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'A card can be frozen immediately if it is lost, stolen, or if fraud is suspected. Freezing a card blocks new ' +
      'payments but does not cancel scheduled instalments. Suspected fraudulent transactions are investigated and any ' +
      'confirmed unauthorised charge is refunded. The card can be unfrozen in the app once it is safe to do so.',
  },
  {
    sourceId: 'doc_statements_v1',
    title: 'Statements and documents',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'A statement or payment schedule can be re-sent to the customer’s verified email at any time at no cost. ' +
      'Statements are available for the past 24 months. Re-sending a statement does not change anything on the account.',
  },
  {
    sourceId: 'doc_contact_preferences_v1',
    title: 'Notification and marketing preferences',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'Notification and marketing preferences can be changed at any time for each channel: email, SMS, and push. ' +
      'Essential service messages about payments and orders are always sent and cannot be turned off. Turning off ' +
      'marketing does not affect the account in any other way.',
  },
  {
    sourceId: 'doc_payment_plan_v1',
    title: 'How instalment plans work',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'A purchase is split into scheduled instalments that are interest-free when each is paid on time. The full ' +
      'schedule, amounts, and due dates are shown on the account. Paying early is allowed at no penalty. Only a missed ' +
      'payment can trigger a fee, handled under the missed payments policy.',
  },
  {
    sourceId: 'doc_data_privacy_v1',
    title: 'Data access and erasure',
    jurisdiction: 'ALL',
    merchantId: null,
    effectiveFrom: '2024-01-01',
    effectiveTo: null,
    version: '1.0',
    text:
      'A customer may request a copy of their personal data or ask for it to be erased. An erasure request is actioned ' +
      'by a specialist; stored profile data is removed, while records required for legal, fraud, or regulatory reasons ' +
      'are retained for the minimum period the law requires. Requests are handled within statutory timeframes.',
  },
];

/** Simple keyword index. Replace with an embedding store in P1; the interface is the contract. */
export const keywords: Record<string, string[]> = {
  doc_returns_se_v1: ['return', 'refund', 'send back', 'return policy'],
  doc_returns_se_v2: ['return', 'refund', 'send back', 'return policy'],
  doc_returns_se_nordic_v1: ['return', 'refund', 'furniture', 'homeware'],
  doc_duplicate_charge_v1: ['duplicate', 'charged twice', 'double', 'twice', 'two payments'],
  doc_due_dates_v2: ['due date', 'extend', 'postpone', 'late', 'payment date', 'when is my payment'],
  doc_delivery_v1: ['delivery', 'tracking', 'where is my order', 'shipped', 'carrier', 'lost'],
  doc_disputes_v1: ['dispute', 'chargeback', 'claim', 'complaint about merchant'],
  doc_returns_de_v1: ['return', 'refund', 'send back', 'return policy', 'right of withdrawal'],
  doc_returns_gb_v1: ['return', 'refund', 'send back', 'return policy', 'cooling off'],
  doc_returns_us_v1: ['return', 'refund', 'send back', 'return policy', 'exchange'],
  doc_cancellation_v1: ['cancel', 'cancelling', 'cancellation', 'stop order', 'call off', 'before it ships', 'shipped'],
  doc_late_payment_v1: ['late fee', 'missed payment', 'missed a payment', 'arrears', 'penalty', 'goodwill', 'credit reference', 'behind on', 'paid late'],
  doc_address_change_v1: ['address', 'change address', 'delivery address', 'wrong address', 'update address', 'move delivery', 'redirect', 'shipping address'],
  doc_damaged_item_v1: ['damaged', 'faulty', 'broken', 'defective', 'not as described', 'wrong item', 'arrived damaged', 'does not work'],
  doc_card_security_v1: ['lost card', 'stolen card', 'freeze card', 'fraud', 'unauthorised', 'unauthorized', 'suspicious', 'block my card', 'card security'],
  doc_statements_v1: ['statement', 'invoice', 'receipt', 'resend', 'proof of payment', 'documents'],
  doc_contact_preferences_v1: ['marketing', 'notifications', 'unsubscribe', 'opt out', 'contact preferences', 'stop emails', 'communication preferences'],
  doc_payment_plan_v1: ['how do instalments', 'instalment plan', 'how does it work', 'interest', 'pay early', 'split payment', 'how many payments'],
  doc_data_privacy_v1: ['delete my data', 'erase', 'gdpr', 'privacy', 'personal data', 'right to be forgotten', 'data request', 'remove my information'],
};
