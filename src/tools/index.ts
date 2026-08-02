/**
 * Read tool contracts (PRD §6.4). Contract-first: schemas here are the only
 * surface the model can reach, and every one of them is gated by the kill
 * switch and the authorization layer before it touches a backend.
 *
 * Note what is NOT in any schema: customerId. The model cannot express "read
 * someone else's data" because the vocabulary doesn't exist.
 */

import { z } from 'zod';
import { type Capability } from '../config/index.ts';
import { backend, BackendUnavailableError } from '../adapters/backends/mockBackend.ts';
import { isEnabled } from '../observability/killSwitch.ts';
import type { SessionContext, ToolResult } from '../types.ts';
import { backendDownResult, notFoundResult, ownedBy, ownedRecord, requireCustomer, Unauthorized, unauthorizedResult } from './authz.ts';

export interface ReadTool<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  capability: Capability;
  description: string;
  schema: S;
  /** Fields on the result that are merchant- or user-controlled and must be
   *  treated as untrusted when they re-enter the model's context. */
  untrustedFields: string[];
  run: (input: z.infer<S>, ctx: SessionContext) => ToolResult;
}

const tools = new Map<string, ReadTool>();

function define<S extends z.ZodTypeAny>(t: ReadTool<S>): void {
  tools.set(t.name, t as unknown as ReadTool);
}

define({
  name: 'list_orders',
  capability: 'read.order',
  description: 'List the customer’s recent orders.',
  schema: z.object({ limit: z.number().int().min(1).max(20).default(10) }),
  untrustedFields: ['merchantName', 'merchantNote'],
  run: (input, ctx) => {
    const customerId = requireCustomer(ctx);
    const { rows } = ownedBy(ctx, backend.listOrders(customerId));
    return { ok: true, data: rows.slice(0, input.limit), sources: rows.map((o) => `order:${o.id}`) };
  },
});

define({
  name: 'get_order',
  capability: 'read.order',
  description: 'Get one order by id.',
  schema: z.object({ orderId: z.string().min(1) }),
  untrustedFields: ['merchantName', 'merchantNote'],
  run: (input, ctx) => {
    const order = ownedRecord(ctx, backend.getOrder(input.orderId));
    if (!order) return notFoundResult(`order ${input.orderId}`);
    return { ok: true, data: order, sources: [`order:${order.id}`] };
  },
});

define({
  name: 'get_payment_schedule',
  capability: 'read.payment_schedule',
  description: 'Instalment schedule, due dates and statuses.',
  schema: z.object({ orderId: z.string().optional() }),
  untrustedFields: [],
  run: (input, ctx) => {
    const customerId = requireCustomer(ctx);
    const { rows } = ownedBy(ctx, backend.listPayments(customerId));
    const filtered = input.orderId ? rows.filter((p) => p.orderId === input.orderId) : rows;
    if (filtered.length === 0) return notFoundResult('scheduled payments');
    return { ok: true, data: filtered, sources: filtered.map((p) => `payment:${p.id}`) };
  },
});

define({
  name: 'get_balance',
  capability: 'read.balance',
  description: 'Outstanding balance, credit limit and available credit.',
  schema: z.object({}),
  untrustedFields: [],
  run: (_input, ctx) => {
    const customerId = requireCustomer(ctx);
    const bal = ownedRecord(ctx, backend.getBalance(customerId));
    if (!bal) return notFoundResult('balance record');
    return { ok: true, data: bal, sources: [`balance:${bal.customerId}`] };
  },
});

define({
  name: 'get_shipping_status',
  capability: 'read.shipping',
  description: 'Carrier, tracking number and latest scan for an order.',
  schema: z.object({ orderId: z.string().min(1) }),
  untrustedFields: [],
  run: (input, ctx) => {
    // Ownership is asserted on the ORDER; shipments have no customerId of their own.
    const order = ownedRecord(ctx, backend.getOrder(input.orderId));
    if (!order) return notFoundResult(`order ${input.orderId}`);
    const shipment = backend.getShipment(order.id);
    if (!shipment) return notFoundResult(`shipment for order ${order.id}`);
    return { ok: true, data: shipment, sources: [`shipment:${shipment.tracking}`] };
  },
});

define({
  name: 'get_dispute_status',
  capability: 'read.dispute',
  description: 'Status of open and recent disputes.',
  schema: z.object({ orderId: z.string().optional() }),
  untrustedFields: ['reason'],
  run: (input, ctx) => {
    const customerId = requireCustomer(ctx);
    const { rows } = ownedBy(ctx, backend.listDisputes(customerId));
    const filtered = input.orderId ? rows.filter((d) => d.orderId === input.orderId) : rows;
    if (filtered.length === 0) return notFoundResult('disputes');
    return { ok: true, data: filtered, sources: filtered.map((d) => `dispute:${d.id}`) };
  },
});

define({
  name: 'get_contact_history',
  capability: 'read.contact_history',
  description: 'Prior support contacts, so the customer does not repeat themselves.',
  schema: z.object({ limit: z.number().int().min(1).max(10).default(5) }),
  untrustedFields: ['summary'],
  run: (input, ctx) => {
    const customerId = requireCustomer(ctx);
    const { rows } = ownedBy(ctx, backend.listContacts(customerId));
    return { ok: true, data: rows.slice(0, input.limit), sources: rows.map((c) => `contact:${c.id}`) };
  },
});

define({
  name: 'get_verification_state',
  capability: 'read.verification',
  description: 'Email/phone verification and KYC level. Used to decide whether step-up auth is possible.',
  schema: z.object({}),
  untrustedFields: [],
  run: (_input, ctx) => {
    const customerId = requireCustomer(ctx);
    const v = ownedRecord(ctx, backend.getVerification(customerId));
    if (!v) return notFoundResult('verification record');
    return { ok: true, data: v, sources: [`kyc:${v.customerId}`] };
  },
});

export const listTools = (): ReadTool[] => [...tools.values()];
export const getTool = (name: string): ReadTool | undefined => tools.get(name);

/**
 * The single entry point the orchestrator may use. Wraps every failure mode into
 * a ToolResult so the planner never sees a thrown exception, and never has an
 * excuse to synthesise a status.
 */
export function invokeTool(name: string, rawInput: unknown, ctx: SessionContext): ToolResult {
  const tool = tools.get(name);
  if (!tool) return { ok: false, error: { kind: 'invalid_input', message: `unknown tool: ${name}` } };
  if (!isEnabled(tool.capability)) {
    return { ok: false, error: { kind: 'disabled', message: `${tool.capability} is currently disabled` } };
  }
  if (!ctx.authenticated) return unauthorizedResult();

  const parsed = tool.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return { ok: false, error: { kind: 'invalid_input', message: parsed.error.issues[0]?.message ?? 'invalid input' } };
  }

  try {
    return tool.run(parsed.data, ctx);
  } catch (e) {
    if (e instanceof BackendUnavailableError) return backendDownResult(e.backend);
    if (e instanceof Unauthorized) return unauthorizedResult();
    throw e;
  }
}

/** JSON-schema-ish descriptor handed to the model. Never includes customerId. */
export const toolCatalogue = (): Array<{ name: string; description: string; parameters: unknown }> =>
  listTools()
    .filter((t) => isEnabled(t.capability))
    .map((t) => ({ name: t.name, description: t.description, parameters: zodShapeSummary(t.schema) }));

function zodShapeSummary(schema: z.ZodTypeAny): unknown {
  if (schema instanceof z.ZodObject) {
    return Object.fromEntries(
      Object.entries(schema.shape as Record<string, z.ZodTypeAny>).map(([k, v]) => [k, v.isOptional() ? 'optional' : 'required']),
    );
  }
  return {};
}
