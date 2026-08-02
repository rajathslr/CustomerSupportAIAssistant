/**
 * HTTP channel adapter. Thin on purpose — all behaviour lives below it so the
 * email and in-app adapters are the same three lines with different framing.
 */

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { handleTurn } from './agent/orchestrator.ts';
import { getSession, eraseProfile } from './agent/memory.ts';
import { openSession, completeStepUp } from './adapters/session.ts';
import { config, listPlaceholders, type Capability } from './config/index.ts';
import { disable, enable, snapshot } from './observability/killSwitch.ts';
import { spansForTrace, auditForSession } from './observability/trace.ts';
import { getAction, listActions } from './registry/actionRegistry.ts';
import { executeApprovedAction, executionLedger, type ExecutionRecord } from './registry/execute.ts';
import { listComplaints } from './guardrails/complaintRegister.ts';
import { seedFromSqlite, listSeededCustomers } from './adapters/backends/seed.ts';
import { editApprovalDraft, getApproval, listApprovals, resolveApproval, type ApprovalStatus } from './approvals/queue.ts';

const app = Fastify({ logger: true });

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

// Seed the mock backends with the real SQLite customer/order dataset (5 customers)
// plus a synthesized BNPL layer. Best-effort: if the file or the sqlite runtime is
// missing, the curated fixtures still serve. Startup only — never in tests.
let seededCustomers: ReturnType<typeof listSeededCustomers> = [];
try {
  seededCustomers = seedFromSqlite(join(projectRoot, 'data', 'ecommerce_project.db'), 5);
  app.log.info(`seeded ${seededCustomers.length} customers from the ecommerce dataset`);
} catch (e) {
  app.log.warn(`dataset seed skipped (${String(e)}); serving curated fixtures only`);
}

app.post('/sessions', async (req) => {
  const body = req.body as Parameters<typeof openSession>[0];
  return openSession(body);
});

/** Step-up authentication (PRD §6.2) — required before T2+ actions execute. */
app.post('/sessions/:id/stepup', async (req, reply) => {
  const { id } = req.params as { id: string };
  const mem = getSession(id);
  if (!mem) return reply.code(404).send({ error: 'unknown session' });
  return completeStepUp(mem.ctx);
});

/** The seeded customers, for the console's customer picker. */
app.get('/customers', async () => listSeededCustomers());

app.post('/sessions/:id/turns', async (req, reply) => {
  const { id } = req.params as { id: string };
  const body = req.body as { message: string; untrustedContext?: Array<{ source: string; text: string }> };
  if (!getSession(id)) return reply.code(404).send({ error: 'unknown session' });
  return handleTurn({ sessionId: id, message: body.message, untrustedContext: body.untrustedContext });
});

/** PRD §6.9 — full conversation replay for dispute investigation. */
app.get('/sessions/:id/replay', async (req, reply) => {
  const { id } = req.params as { id: string };
  const mem = getSession(id);
  if (!mem) return reply.code(404).send({ error: 'unknown session' });
  return { transcript: mem.turns, toolCalls: mem.toolCalls, audit: auditForSession(id), costUsd: mem.costUsd };
});

app.get('/traces/:traceId', async (req) => spansForTrace((req.params as { traceId: string }).traceId));

/** PRD §6.8 — customer-deletable profile memory. */
app.delete('/customers/:customerId/memory', async (req) => eraseProfile((req.params as { customerId: string }).customerId));

// -- ops surface: no eng deploy required ------------------------------------

app.get('/ops/capabilities', async () => snapshot());

app.post('/ops/capabilities/:capability', async (req, reply) => {
  const { capability } = req.params as { capability: Capability };
  const { enabled } = req.body as { enabled: boolean };
  try {
    enabled ? enable(capability) : disable(capability);
    return snapshot();
  } catch (e) {
    return reply.code(409).send({ error: String(e) });
  }
});

app.get('/ops/actions', async () =>
  listActions().map((a) => ({
    name: a.name, tier: a.tier, capability: a.capability,
    valueCeiling: a.valueCeiling, rollback: a.rollback,
  })),
);

app.get('/ops/complaints', async () => listComplaints());

/** Ledger of actions executed via human approval (mock backend). */
app.get('/ops/executions', async () => executionLedger());

// -- approval workflow (supervised sessions) --------------------------------

app.get('/approvals', async (req) => {
  const { status } = req.query as { status?: ApprovalStatus };
  return listApprovals(status);
});

app.get('/approvals/:id', async (req, reply) => {
  const item = getApproval((req.params as { id: string }).id);
  if (!item) return reply.code(404).send({ error: 'unknown approval' });
  return item;
});

/** Edit the drafted reply before approving it. */
app.post('/approvals/:id/edit', async (req, reply) => {
  const { id } = req.params as { id: string };
  const { draft } = req.body as { draft: string };
  const item = editApprovalDraft(id, draft);
  if (!item) return reply.code(404).send({ error: 'unknown or already-decided approval' });
  return item;
});

app.post('/approvals/:id/reject', async (req, reply) => {
  const { id } = req.params as { id: string };
  const { decidedBy = 'executive', response } = req.body as { decidedBy?: string; response?: string };
  const item = getApproval(id);
  if (!item) return reply.code(404).send({ error: 'unknown approval' });
  if (item.status !== 'pending') return reply.code(409).send({ error: `already ${item.status}` });
  return resolveApproval(id, { status: 'rejected', decidedBy, finalResponse: response });
});

/**
 * Approve. For an action item this EXECUTES the proposed write against the mock
 * backend — gated again by evaluateGate (the human approval stands in for step-up).
 * For a message/escalation item it simply releases the (optionally edited) reply.
 */
app.post('/approvals/:id/approve', async (req, reply) => {
  const { id } = req.params as { id: string };
  const { decidedBy = 'executive', response } = req.body as { decidedBy?: string; response?: string };
  const item = getApproval(id);
  if (!item) return reply.code(404).send({ error: 'unknown approval' });
  if (item.status !== 'pending') return reply.code(409).send({ error: `already ${item.status}` });

  const mem = getSession(item.sessionId);
  const executions: ExecutionRecord[] = [];

  if (item.requires === 'action') {
    if (!mem) return reply.code(409).send({ error: 'session for this approval no longer exists' });
    for (const pa of item.proposedActions) {
      const out = executeApprovedAction({
        action: pa.action,
        input: pa.input,
        ctx: mem.ctx,
        approvedBy: decidedBy,
        sessionValueSoFar: mem.sessionValue,
        requestId: item.id,
      });
      if (!out.ok) return reply.code(422).send({ error: `execution refused: ${out.reason}` });
      executions.push(out.record);
      const def = getAction(pa.action);
      if (def) {
        try {
          mem.sessionValue += def.valueOf(pa.input as never);
        } catch {
          /* value not extractable — non-value-bearing action */
        }
      }
    }
  }

  const finalResponse = response ?? item.draft;
  if (mem) mem.turns.push({ role: 'agent', text: finalResponse, at: new Date().toISOString() });
  const approval = resolveApproval(id, { status: 'approved', decidedBy, finalResponse, executions });
  return { approval, executions, finalResponse };
});

/** Every unsigned-off number in one place, so nobody has to go looking. */
app.get('/ops/placeholders', async () => ({ phase: config.phase, writeActionsEnabled: config.writeActionsEnabled, placeholders: listPlaceholders() }));

app.get('/health', async () => ({ ok: true, phase: config.phase, provider: config.model.provider }));

// -- frontend: serve the built React console from the same origin ------------
// Only wired if `web/dist` exists (i.e. after `npm run build:web`). Dev uses the
// Vite server on :5173 with a proxy, so this stays inert during dev and tests.
// Registered last so every API route above takes precedence.
const webDist = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist');
if (existsSync(webDist)) {
  await app.register(fastifyStatic, { root: webDist });
  // SPA fallback: any unmatched GET that isn't an API route returns index.html.
  const API_PREFIXES = ['/sessions', '/traces', '/customers', '/ops', '/approvals', '/health'];
  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !API_PREFIXES.some((p) => req.url.startsWith(p))) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: 'not found' });
  });
}

const port = Number(process.env.PORT ?? 8080);
app.listen({ port, host: '0.0.0.0' }).catch((e) => {
  app.log.error(e);
  process.exit(1);
});
