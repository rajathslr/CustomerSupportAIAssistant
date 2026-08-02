/**
 * PRD §6.9 — end-to-end trace of every LLM call, tool invocation and decision,
 * plus an append-only audit log pinned to model/prompt/policy versions.
 *
 * P0 keeps both in memory behind an interface. Swap the sink for OTLP + an
 * append-only store before P1; nothing above this file needs to change.
 */

import { randomUUID } from 'node:crypto';
import { config } from '../config/index.ts';

export type SpanKind = 'llm' | 'tool' | 'guardrail' | 'retrieval' | 'decision' | 'triage' | 'handoff';

export interface Span {
  id: string;
  traceId: string;
  parentId: string | null;
  kind: SpanKind;
  name: string;
  startedAt: string;
  durationMs: number;
  attributes: Record<string, unknown>;
  error?: string;
}

export interface AuditEntry {
  id: string;
  traceId: string;
  sessionId: string;
  customerId: string | null;
  at: string;
  event: string;
  detail: Record<string, unknown>;
  modelVersion: string;
  promptVersion: string;
  policyVersions: string[];
}

const spans: Span[] = [];
const audit: AuditEntry[] = [];

export class Trace {
  readonly traceId = randomUUID();
  private stack: string[] = [];
  costUsd = 0;

  span<T>(kind: SpanKind, name: string, attributes: Record<string, unknown>, fn: () => T): T;
  span<T>(kind: SpanKind, name: string, attributes: Record<string, unknown>, fn: () => Promise<T>): Promise<T>;
  span<T>(kind: SpanKind, name: string, attributes: Record<string, unknown>, fn: () => T | Promise<T>): T | Promise<T> {
    const id = randomUUID();
    const parentId = this.stack.at(-1) ?? null;
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    this.stack.push(id);

    const finish = (error?: unknown) => {
      this.stack.pop();
      spans.push({
        id,
        traceId: this.traceId,
        parentId,
        kind,
        name,
        startedAt,
        durationMs: Date.now() - t0,
        attributes,
        ...(error ? { error: String(error) } : {}),
      });
    };

    try {
      const out = fn();
      if (out instanceof Promise) {
        return out.then(
          (v) => {
            finish();
            return v;
          },
          (e) => {
            finish(e);
            throw e;
          },
        );
      }
      finish();
      return out;
    } catch (e) {
      finish(e);
      throw e;
    }
  }

  addCost(usd: number): void {
    this.costUsd += usd;
  }

  budgetExceeded(): boolean {
    return this.costUsd > config.costCeilingUsdPerConversation.value;
  }
}

export function recordAudit(
  entry: Omit<AuditEntry, 'id' | 'at' | 'modelVersion' | 'promptVersion'> & { modelVersion?: string },
): AuditEntry {
  const e: AuditEntry = {
    id: randomUUID(),
    at: new Date().toISOString(),
    modelVersion: entry.modelVersion ?? config.model.strong,
    promptVersion: config.model.promptVersion,
    ...entry,
  };
  audit.push(e);
  return e;
}

export const spansForTrace = (traceId: string): Span[] => spans.filter((s) => s.traceId === traceId);
export const auditForSession = (sessionId: string): AuditEntry[] => audit.filter((a) => a.sessionId === sessionId);
export const allSpans = (): readonly Span[] => spans;
export function resetTelemetry(): void {
  spans.length = 0;
  audit.length = 0;
}
