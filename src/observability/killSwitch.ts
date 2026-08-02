/**
 * PRD §6.9 — kill switch per capability, not per system. Ops must be able to
 * disable refunds without taking the assistant down, and without an eng deploy.
 *
 * P0 stores state in memory + env override. Back it with the ops config store in P1.
 */

import { CAPABILITIES, type Capability } from '../config/index.ts';

/**
 * This is the OPS control: what support ops has chosen to turn off right now.
 * It is deliberately NOT the phase control. Whether writes may execute at all in
 * this deployment is `config.writeActionsEnabled`, enforced in
 * `registry/actionRegistry.assertExecutable`.
 *
 * Two independent gates, both of which must pass. Collapsing them into one
 * looks tidier and gives you a single point of failure.
 */
const disabled = new Set<Capability>();

for (const c of (process.env.DISABLED_CAPABILITIES ?? '').split(',').map((s) => s.trim())) {
  if (CAPABILITIES.includes(c as Capability)) disabled.add(c as Capability);
}

export const isEnabled = (c: Capability): boolean => !disabled.has(c);

export function disable(c: Capability): void {
  disabled.add(c);
}

export function enable(c: Capability): void {
  disabled.delete(c);
}

export const snapshot = (): Record<string, boolean> =>
  Object.fromEntries(CAPABILITIES.map((c) => [c, isEnabled(c)]));

export function resetKillSwitches(): void {
  disabled.clear();
}
