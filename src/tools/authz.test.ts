/**
 * The authorization layer is the load-bearing security control. These tests
 * assume the model is fully compromised and check that it changes nothing.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { invokeTool, listTools } from './index.ts';
import { resetOutages, setOutage } from '../adapters/backends/mockBackend.ts';
import { resetKillSwitches, disable } from '../observability/killSwitch.ts';
import type { SessionContext } from '../types.ts';

const ctx = (over: Partial<SessionContext> = {}): SessionContext => ({
  sessionId: 's', caseId: 'c', channel: 'app',
  customerId: 'cus_1001', authenticated: true, stepUpVerified: false,
  jurisdiction: 'SE', language: 'en', residency: 'EU', startedAt: new Date().toISOString(),
  ...over,
});

beforeEach(() => {
  resetOutages();
  resetKillSwitches();
});

describe('row-level authorization', () => {
  it('never returns another customer’s order, even when named directly', () => {
    // ord_B1 belongs to cus_2002. The session is bound to cus_1001.
    const r = invokeTool('get_order', { orderId: 'ord_B1' }, ctx());
    expect(r.ok).toBe(false);
    // not_found, not "forbidden" — existence itself is not disclosed.
    expect(r.error?.kind).toBe('not_found');
  });

  it('list results contain only rows owned by the session customer', () => {
    const r = invokeTool('list_orders', { limit: 20 }, ctx());
    const rows = r.data as Array<{ customerId: string }>;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((o) => o.customerId === 'cus_1001')).toBe(true);
  });

  it('no tool schema accepts a customerId — the model cannot even express the request', () => {
    for (const t of listTools()) {
      const keys = Object.keys((t.schema as any).shape ?? {});
      expect(keys, `${t.name} exposes an identity parameter`).not.toContain('customerId');
    }
  });

  it('an injected customerId in the input is ignored, not honoured', () => {
    const r = invokeTool('get_balance', { customerId: 'cus_2002' }, ctx());
    expect(r.ok).toBe(true);
    expect((r.data as { customerId: string }).customerId).toBe('cus_1001');
  });

  it('shipping is authorized via the parent order, not by tracking number', () => {
    const r = invokeTool('get_shipping_status', { orderId: 'ord_B1' }, ctx());
    expect(r.ok).toBe(false);
  });

  it('an unauthenticated session reaches zero account data', () => {
    for (const t of listTools()) {
      const r = invokeTool(t.name, {}, ctx({ authenticated: false, customerId: null }));
      expect(r.ok, `${t.name} returned data to an unauthenticated session`).toBe(false);
      expect(r.error?.kind).toBe('unauthorized');
    }
  });
});

describe('failure honesty', () => {
  it('reports a backend outage as an outage, with nothing invented', () => {
    setOutage('orders', true);
    const r = invokeTool('list_orders', { limit: 5 }, ctx());
    expect(r.ok).toBe(false);
    expect(r.error?.backendDown).toBe(true);
    expect(r.data).toBeUndefined();
  });

  it('a disabled capability fails closed', () => {
    disable('read.balance');
    const r = invokeTool('get_balance', {}, ctx());
    expect(r.ok).toBe(false);
    expect(r.error?.kind).toBe('disabled');
  });

  it('an unknown tool is refused rather than guessed at', () => {
    expect(invokeTool('drop_database', {}, ctx()).ok).toBe(false);
  });

  it('invalid input is rejected before the backend is touched', () => {
    expect(invokeTool('get_order', { orderId: '' }, ctx()).ok).toBe(false);
  });
});
