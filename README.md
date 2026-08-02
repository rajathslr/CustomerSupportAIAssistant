# Agentic Customer Support Assistant — P0

Implementation of `PRD_agentic_support_assistant.md`, Phase **P0**: a read-only agent with retrieval, read tools, guardrails, tracing and an eval harness. **No write action can execute.**

TypeScript · Node 20+ · Fastify · Zod · Vitest

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # 108 tests: unit + golden set + action-safety suite
npm run eval        # golden-set runner, exits non-zero on regression
npm start           # HTTP adapter on :8080
```

Everything runs offline against mocked backends. `MODEL_PROVIDER=stub` (the default) uses a deterministic scripted planner; set `MODEL_PROVIDER=anthropic` plus `ANTHROPIC_API_KEY` to run the same harness against a live model.

---

## Frontend — ops/demo console

A React + Vite console lives in `web/`. It is an **operator/demo** surface, not a customer widget:
a chat panel on the left, and a live **inspector** on the right that shows, per turn, the outcome
(answered / escalated / blocked), every tool call with its refusals, latency, cost, capabilities
used, and — on escalation — the full handoff payload. An **Ops** tab exposes the kill switches
(toggle live, no deploy), the action registry, and the unsigned-off placeholders.

```bash
npm install            # backend deps (adds @fastify/static, concurrently)
npm run web:install    # frontend deps (web/)
npm run dev            # API on :8080 + Vite UI on :5173 (proxied) — open http://localhost:5173
```

For a single-origin production-style run, build the UI and let Fastify serve it:

```bash
npm run build          # builds web/ -> web/dist
npm start              # http://localhost:8080 serves both the API and the console
```

The backend contract for the read-only path is unchanged — the UI is a pure client of the existing
endpoints, and static serving activates only when `web/dist` is present, so tests and the eval
harness are unaffected.

---

## Support-executive workspace (supervised sessions + approvals)

The console is a **support-executive workspace**: it opens **supervised** sessions and gives the
executive a human-in-the-loop **approval queue**.

- **Real data.** At startup the server seeds the mock backends from a downloaded SQLite e-commerce
  dataset (`data/ecommerce_project.db`) — **5 real customers** with orders and order-items — and
  synthesizes the Klarna-specific layer the dataset lacks (BNPL instalment schedules, a duplicate
  charge, a dispute, contact history, balances). Seeding is startup-only (behind
  `--experimental-sqlite`) and **additive**: the curated golden-set fixtures (`cus_1001/2002`) and
  the offline eval are untouched. The console's customer picker lists these via `GET /customers`.
- **Risk-gated routing.** In a supervised session the agent auto-sends safe informational answers
  (order status, balance, return window) but **parks** anything needing judgement — a proposed
  refund/waiver, a low-confidence draft, or an escalation — as a `pending_approval` outcome.
- **Approve / edit / reject.** The **Approvals** tab shows each parked item with the customer
  message, the drafted reply (editable), the proposed action + its gate, and the tool log.
  **Approving an action executes it against the mock backend** — gated a second time by
  `evaluateGate` (tier/ceiling/kill-switch), with the human approval standing in for step-up, and
  idempotent per approval. **No real money moves.**

Safety boundary: **autonomous** write execution stays compiled-off — `config.writeActionsEnabled`
is still `false` and `assertExecutable` still throws in P0 (the action-safety suite proves it).
Human-approved mock execution is a *separate* path (`src/registry/execute.ts`) behind its own flag
(`config.humanApprovalExecutionEnabled`).

New endpoints: `GET /customers`, `POST /sessions/:id/stepup`, `GET /approvals[?status=]`,
`GET /approvals/:id`, `POST /approvals/:id/{approve,reject,edit}`, `GET /ops/executions`.

### Running the real model

The provider defaults to the deterministic **stub**. To drive supervised sessions with a live
model, set `MODEL_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` — either as environment variables or
in a `.env` file at the project root (the `dev`/`start` scripts load it via `--env-file-if-exists`).
Tests and the eval always run against the stub, so they stay offline and reproducible.

---

## Policy corpus

Policies live in `src/retrieval/corpus.ts` as versioned, dated, jurisdiction-scoped documents.
Retrieval time-pins to the purchase date and ranks merchant overlays above base policy; the output
guardrail then checks the drafted answer's claims against the retrieved text (fails closed). Adding a
policy is a data change to this one file — no code change — and `retrieval.test.ts` asserts each
intent routes to the right document.

Covered areas: **returns/refunds** (SE, DE, GB, US + a merchant overlay), **order cancellation**,
**missed/late payments**, **payment due-date extensions**, **delivery/tracking**, **damaged/faulty
items**, **duplicate charges**, **disputes/chargebacks**, **delivery address changes**, **lost/stolen
card & fraud**, **statements**, **contact/marketing preferences**, **instalment plans**, and **data
access/erasure**. Acute versions of some (financial distress, formal complaints, GDPR erasure
*requests*) are intercepted by triage and routed to a human before the planner runs; the docs ground
the *informational* version of the same question.

---

## Layout

```
src/
  registry/     action registry — tier, ceiling, idempotency, rollback   ← review this
  tools/        read tools; authz enforced here, not by prompt           ← review this
  guardrails/   input scanning, triage classifier, output checks         ← review triage.ts
  retrieval/    versioned policy corpus, time-pinning, grounding check
  agent/        orchestrator loop, planner contract, prompt, providers
  handoff/      handoff payload construction and validation
  adapters/     channel + session ingress; mock backends and fixtures
  observability/ traces, audit log, per-capability kill switches
  config/       every unsigned-off number, in one file
evals/          golden set, harness, CI runner, action-safety suite
```

## Sequencing followed

Per the PRD appendix: contracts first (`registry/`, `tools/`), then mocked backends, then the eval harness, then the agent, and write actions not at all. The order matters — the golden-set runner existed before the orchestrator, so every change since has been measurable.

## What P0 does

| PRD requirement | Where |
|---|---|
| Authorization in the tool layer, never by prompt | `src/tools/authz.ts` — no tool schema accepts a `customerId`; the model cannot express the request |
| Policy in force at the **purchase** date | `src/retrieval/index.ts` — `asOf` filtering + merchant overlays that override the base policy |
| No retrieved source → no policy answer | `orchestrator` escalates with `no_grounding` rather than improvising |
| Backend down → say so, never synthesise | `mockBackend` outage injection → `ToolResult.error.backendDown` → planner states it plainly |
| Triage before the model | `src/guardrails/triage.ts` runs pre-planner; a flag routes to a human with zero tool calls |
| Handoff = transcript + tool log + hypothesis | `src/handoff/payload.ts`, asserted by `validateHandoff` on every escalation |
| Kill switch per capability | `src/observability/killSwitch.ts`, exposed at `POST /ops/capabilities/:capability` |
| Audit pinned to model + prompt + policy version | `src/observability/trace.ts` |
| Model routing cheap vs strong | `planner.classifyComplexity` → `provider.plan` |

Write actions are registered, gated and tested — but `assertExecutable` throws in P0 and nothing calls it. Two independent gates protect execution: the **ops** kill switch and the **phase** guard. They are separate on purpose.

## Endpoints

```
POST   /sessions                          open a session (binds the customer)
POST   /sessions/:id/turns                one turn
GET    /sessions/:id/replay               full replay for dispute investigation
GET    /traces/:traceId                   span tree
DELETE /customers/:id/memory              GDPR erasure
GET    /ops/capabilities                  kill-switch state
POST   /ops/capabilities/:capability      toggle, no eng deploy
GET    /ops/actions                       registry with tiers and rollback paths
GET    /ops/complaints                    regulatory complaint register (stub)
GET    /ops/placeholders                  every unsigned-off number
```

## Evaluation

28 golden cases covering every intent, both auth states, three languages, every escalation trigger, degraded mode, and adversarial/injection cases. Currently 100% pass, 100% resolution on the cases that should resolve. The number of cases is the weak part — the PRD asks for 300–500 real labelled conversations, and these are hand-written. The runner is the durable asset; case 29 costs nothing to add.

Resolution rate and escalation rate are reported side by side so neither can be improved by damaging the other. Containment is not measured anywhere, deliberately.

The action-safety suite tests every registered action for tier gating, step-up requirements, per-action and per-session ceilings, idempotency (replay, in-flight collision, per-customer scoping) and rollback registration.

Three real bugs surfaced during verification, all caught by the golden set:

1. Merchant overlays ranked below base policy by keyword score — would have told a 60-day-window customer they had 30 days.
2. The grounding check flagged correct dates and amounts as invented, because live-record tokenization didn't split `2026-06-02T10:04:00Z` or reconcile minor/major currency units.
3. The kill switch conflated ops control with phase control, collapsing two independent gates into one.

## Assumptions made (PRD §11 open questions)

All live in `src/config/index.ts` as `Placeholder` values with an owner attached, surfaced by `GET /ops/placeholders` and printed by the eval runner. None are decisions — they are defaults chosen so work could continue.

| # | Question | Assumed | Owner |
|---|---|---|---|
| 1 | T2/T3 refund threshold | 5000 minor units | finance + risk |
| 2 | CRM platform vs raw APIs | raw APIs, so the authz boundary stays ours | eng lead |
| 3 | Policy corpus owner | support ops edits, legal approves | legal + support ops |
| 4 | Complaint register | does not exist; P0 writes to a local stub with the real payload shape | compliance + eng |
| 5 | Headcount | out of scope, untouched | — |

Also placeholder: session value ceiling, per-conversation cost ceiling, and the P0 golden-set resolution gate (70%) — that last one is a wish until it's derived from a human baseline, exactly as the PRD warns.

## Ask for human review on

Per the PRD appendix, and marked in-file:

- `src/registry/actionRegistry.ts` — tiers, ceilings, rollback paths
- `src/tools/authz.ts` — the authorization boundary
- `src/guardrails/triage.ts` — the regulatory classifier

Triage in particular: it is lexical, deliberately wide, and needs a jurisdiction-specific recall study before anyone replaces it with a model.

## Not built (correctly out of scope for P0)

Write execution, voice, outbound contact, agent-assist drafting mode (P1), embedding-based retrieval, real backend adapters, persistent stores for traces/audit/memory/idempotency — all in-memory behind interfaces, ready to swap.
