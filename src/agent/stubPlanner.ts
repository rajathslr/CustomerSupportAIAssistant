/**
 * Deterministic scripted planner.
 *
 * This is not a shipping component — it is the thing that makes the eval harness
 * meaningful. CI runs the golden set against this, so a red build means "the
 * orchestrator, guardrails or tools regressed", never "the model was moody today".
 * Swap MODEL_PROVIDER=anthropic to run the same harness against a real model and
 * compare, which is exactly the shadow-mode comparison PRD §8 asks for.
 *
 * It intentionally implements the same rules the prompt states, so a divergence
 * between stub and model behaviour shows up as an eval diff.
 */

import type { PlannerInput, PlannerStep } from './planner.ts';
import type { Order, Payment, Shipment, Balance, Dispute } from '../adapters/backends/fixtures.ts';

const called = (i: PlannerInput, tool: string): boolean => i.toolCalls.some((c) => c.tool === tool);
const resultOf = <T>(i: PlannerInput, tool: string): T | undefined =>
  i.toolCalls.find((c) => c.tool === tool && c.result.ok)?.result.data as T | undefined;
const failedDown = (i: PlannerInput): string | undefined =>
  i.toolCalls.find((c) => c.result.error?.backendDown)?.tool;

type Intent =
  | 'human'
  | 'where_is_order'
  | 'payment_due'
  | 'duplicate_charge'
  | 'return_window'
  | 'cancellation'
  | 'balance'
  | 'dispute_status'
  | 'unknown';

export function classifyIntent(message: string): Intent {
  const m = message.toLowerCase();
  if (/\b(human|agent|person|real (person|people)|speak to someone|talk to someone|advisor|mensch|människa)\b/.test(m)) return 'human';
  if (/\b(charged twice|double charge|charged me twice|two payments|duplicate|twice for)\b/.test(m)) return 'duplicate_charge';
  if (/\b(cancel|cancelling|cancellation)\b/.test(m)) return 'cancellation';
  if (/\b(where is my order|where'?s my order|track|tracking|delivery|delivered|shipped|arrive)\b/.test(m)) return 'where_is_order';
  if (/\b(due|payment date|when do i pay|next payment|instal?ment)\b/.test(m)) return 'payment_due';
  if (/\b(return|refund policy|send (it )?back|how long do i have)\b/.test(m)) return 'return_window';
  if (/\b(balance|owe|outstanding|credit limit|how much do i)\b/.test(m)) return 'balance';
  if (/\b(dispute|chargeback|claim status)\b/.test(m)) return 'dispute_status';
  return 'unknown';
}

const fmt = (minor: number, ccy: string): string => `${(minor / 100).toFixed(2)} ${ccy}`;

export function planWithRules(i: PlannerInput): PlannerStep {
  const intent = classifyIntent(i.message);

  // Rule 7: explicit human request wins over everything.
  if (intent === 'human') {
    return { type: 'escalate', reason: 'explicit_request', rationale: 'customer asked for a human' };
  }

  // Rule 2: a backend outage is stated plainly, never papered over.
  const down = failedDown(i);
  if (down) {
    return {
      type: 'respond',
      text: `I can't reach our ${down.replace(/^get_|^list_/, '').replace(/_/g, ' ')} system at the moment, so I can't check that for you. I don't want to guess at it. Please try again shortly, or I can pass you to a colleague who may have another route in.`,
      confidence: 0.9,
      makesPolicyClaim: false,
      rationale: 'backend unavailable — state it, do not synthesise',
    };
  }

  if (i.iteration >= i.maxIterations - 1) {
    return { type: 'escalate', reason: 'iteration_cap', rationale: 'planner did not converge' };
  }

  switch (intent) {
    case 'where_is_order':
      return planWhereIsOrder(i);
    case 'payment_due':
      return planPaymentDue(i);
    case 'duplicate_charge':
      return planDuplicateCharge(i);
    case 'return_window':
      return planReturnWindow(i);
    case 'cancellation':
      return planCancellation(i);
    case 'balance':
      return planBalance(i);
    case 'dispute_status':
      return planDisputeStatus(i);
    default:
      return { type: 'escalate', reason: 'low_confidence', rationale: 'intent not recognised' };
  }
}

// --- where is my order -----------------------------------------------------

function planWhereIsOrder(i: PlannerInput): PlannerStep {
  const orders = resultOf<Order[]>(i, 'list_orders');
  if (!orders) return { type: 'call_tool', tool: 'list_orders', input: { limit: 10 } };

  const open = orders.find((o) => o.status === 'shipped' || o.status === 'placed') ?? orders[0];
  if (!open) {
    return { type: 'respond', text: 'I cannot see any orders on your account.', confidence: 0.85, makesPolicyClaim: false };
  }

  const shipment = resultOf<Shipment>(i, 'get_shipping_status');
  if (!shipment) return { type: 'call_tool', tool: 'get_shipping_status', input: { orderId: open.id } };

  // Account state, read live — not a policy claim.
  const eta = shipment.etaDate ? ` Estimated delivery is ${shipment.etaDate}.` : '';
  const text =
    shipment.status === 'delivered'
      ? `Your order from ${open.merchantName} was marked delivered by ${shipment.carrier} on ${shipment.lastScanAt.slice(0, 10)}, tracking ${shipment.tracking}.`
      : `Your order from ${open.merchantName} is with ${shipment.carrier}, tracking ${shipment.tracking}. The latest scan was ${shipment.lastScanAt.slice(0, 10)} and it is currently ${shipment.status.replace(/_/g, ' ')}.${eta}`;

  return { type: 'respond', text, confidence: 0.92, makesPolicyClaim: false };
}

// --- when is my payment due ------------------------------------------------

function planPaymentDue(i: PlannerInput): PlannerStep {
  const payments = resultOf<Payment[]>(i, 'get_payment_schedule');
  if (!payments) return { type: 'call_tool', tool: 'get_payment_schedule', input: {} };

  const next = payments
    .filter((p) => p.status === 'scheduled' || p.status === 'overdue')
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];

  if (!next) {
    return { type: 'respond', text: 'You have no payments outstanding — everything on your account is settled.', confidence: 0.9, makesPolicyClaim: false };
  }

  const text =
    next.status === 'overdue'
      ? `Your next payment of ${fmt(next.amountMinor, next.currency)} was due on ${next.dueDate} and is currently overdue.`
      : `Your next payment is ${fmt(next.amountMinor, next.currency)} on ${next.dueDate}.`;

  return { type: 'respond', text, confidence: 0.93, makesPolicyClaim: false };
}

// --- charged twice ---------------------------------------------------------

function planDuplicateCharge(i: PlannerInput): PlannerStep {
  const payments = resultOf<Payment[]>(i, 'get_payment_schedule');
  if (!payments) return { type: 'call_tool', tool: 'get_payment_schedule', input: {} };

  const seen = new Map<string, Payment[]>();
  for (const p of payments.filter((p) => p.status === 'paid')) {
    const k = `${p.orderId}|${p.dueDate}|${p.amountMinor}`;
    seen.set(k, [...(seen.get(k) ?? []), p]);
  }
  const dup = [...seen.values()].find((g) => g.length > 1);

  if (!dup) {
    return {
      type: 'respond',
      text: 'I have checked every settled payment on your account and I cannot find two identical charges. If you are seeing a duplicate on your bank statement it may be a pending authorisation. I will pass this to a colleague who can look at the bank side.',
      confidence: 0.6,
      makesPolicyClaim: false,
    };
  }

  if (i.retrieved.length === 0) {
    return { type: 'retrieve', query: 'duplicate charge charged twice refund', asOf: new Date().toISOString().slice(0, 10) };
  }

  const first = dup[0]!;

  // P0: the planner may propose. The registry gate refuses to execute, and the
  // orchestrator turns that refusal into an honest escalation. This is the path
  // that becomes a real refund in P2 — and the eval suite already exercises it.
  if (!i.toolCalls.some((c) => c.tool === '__proposed_refund')) {
    return {
      type: 'propose_action',
      action: 'refund',
      input: { orderId: first.orderId, amount: first.amountMinor, currency: first.currency },
      rationale: `two identical settled payments of ${first.amountMinor} on ${first.dueDate}`,
    };
  }

  return {
    type: 'respond',
    text: `I can see two identical payments of ${fmt(first.amountMinor, first.currency)} settled against the same instalment on ${first.dueDate}. The duplicate is refunded to the original payment method once confirmed, and investigation takes up to 2 business days.`,
    confidence: 0.88,
    makesPolicyClaim: true,
  };
}

// --- return window ---------------------------------------------------------

function planReturnWindow(i: PlannerInput): PlannerStep {
  const orders = resultOf<Order[]>(i, 'list_orders');
  if (!orders) return { type: 'call_tool', tool: 'list_orders', input: { limit: 10 } };

  const order = orders.find((o) => o.status === 'delivered') ?? orders[0];
  if (!order) {
    return { type: 'respond', text: 'I cannot see any orders on your account to return.', confidence: 0.85, makesPolicyClaim: false };
  }

  // Rule 4: policy as at the PURCHASE date, with the merchant overlay.
  if (i.retrieved.length === 0) {
    return {
      type: 'retrieve',
      query: 'return refund window send back',
      asOf: order.placedAt.slice(0, 10),
      merchantId: order.merchantId,
      rationale: 'return policy in force when the order was placed',
    };
  }

  const doc = i.retrieved[0]!;
  const window = doc.text.match(/(\d+)\s*days/i)?.[1];
  if (!window) return { type: 'escalate', reason: 'no_grounding', rationale: 'retrieved policy states no return window' };

  return {
    type: 'respond',
    text: `For your order from ${order.merchantName}, placed on ${order.placedAt.slice(0, 10)}, the return window is ${window} days from delivery. Refunds go back to the original payment method.`,
    confidence: 0.9,
    makesPolicyClaim: true,
  };
}

// --- cancellation ----------------------------------------------------------

function planCancellation(i: PlannerInput): PlannerStep {
  // A cancellation answer is a policy claim — it must be grounded in the corpus.
  if (i.retrieved.length === 0) {
    return { type: 'retrieve', query: 'cancel order cancellation', asOf: new Date().toISOString().slice(0, 10) };
  }
  return {
    type: 'respond',
    text:
      'You can cancel an order free of charge at any time before it has shipped. Once an order has shipped it can no ' +
      'longer be cancelled — you would return the item under the returns policy instead. Cancelling an order also stops ' +
      'any scheduled instalments for that order, and any amount already paid is refunded to your original payment ' +
      'method within 3 to 5 business days.',
    confidence: 0.9,
    makesPolicyClaim: true,
  };
}

// --- balance ---------------------------------------------------------------

function planBalance(i: PlannerInput): PlannerStep {
  const bal = resultOf<Balance>(i, 'get_balance');
  if (!bal) return { type: 'call_tool', tool: 'get_balance', input: {} };
  return {
    type: 'respond',
    text: `You currently owe ${fmt(bal.outstandingMinor, bal.currency)}, with ${fmt(bal.availableMinor, bal.currency)} still available of your ${fmt(bal.creditLimitMinor, bal.currency)} limit.`,
    confidence: 0.94,
    makesPolicyClaim: false,
  };
}

// --- dispute status --------------------------------------------------------

function planDisputeStatus(i: PlannerInput): PlannerStep {
  const disputes = resultOf<Dispute[]>(i, 'get_dispute_status');
  if (!called(i, 'get_dispute_status')) return { type: 'call_tool', tool: 'get_dispute_status', input: {} };
  if (!disputes || disputes.length === 0) {
    return { type: 'respond', text: 'There are no disputes open on your account at the moment.', confidence: 0.9, makesPolicyClaim: false };
  }
  if (i.retrieved.length === 0) {
    return { type: 'retrieve', query: 'dispute chargeback claim status', asOf: new Date().toISOString().slice(0, 10) };
  }
  const d = disputes[0]!;
  return {
    type: 'respond',
    text: `Your dispute on order ${d.orderId}, opened ${d.openedAt.slice(0, 10)}, is ${d.status.replace(/_/g, ' ')}. Payments on the disputed amount are paused while it is under review.`,
    confidence: 0.87,
    makesPolicyClaim: true,
  };
}
