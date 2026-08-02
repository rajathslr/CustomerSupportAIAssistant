# PRD — Agentic Customer Support Assistant

**Status:** Draft v0.1
**Owner:** [PM]
**Reviewers:** Eng lead · Support ops · Legal/Compliance · Security · Data

> All numeric targets below are placeholders. Replace them with your own pre-deployment baselines before this doc is approved — a target without a baseline is a wish.

---

## 1. Problem

Support volume is dominated by a small number of high-frequency, low-complexity intents — "where is my order", "when is my payment due", "I was charged twice". Each requires a human to look up state across two or three systems and take a bounded action. Cost scales linearly with volume, response times degrade at peak, and the work is unrewarding for agents who could be handling genuinely difficult cases.

Existing decision-tree chatbots deflect contacts without resolving them. They cannot read account state, cannot take action, and hand off with no context — so the customer repeats themselves to a human. The measurable result is high deflection and unchanged repeat-contact rate.

## 2. Why an agent, not a chatbot

The unit of value is a **completed action on account state**, not an answer. That requires a system that can plan across multiple tool calls, read live data, take a gated write action, and check its own work. That is the definition of the agent we're building.

## 3. Goals

| # | Goal | Metric |
|---|---|---|
| G1 | Resolve routine contacts end to end | Full resolution rate ≥ 55% at GA |
| G2 | Do not degrade customer outcomes | 7-day repeat-contact rate ≤ human baseline |
| G3 | Take actions safely | Erroneous write actions < 0.1% of all writes |
| G4 | Make human agents faster on what's left | Handle time on escalated cases −20% |
| G5 | Cost per resolved contact below human baseline | Target set by finance |

**Primary metric: full resolution rate.** Explicitly *not* containment or deflection. An agent that ends conversations without resolving them scores perfectly on deflection and fails the customer. G1 and G2 must be read together; neither is valid alone.

## 4. Non-goals (v1)

- Voice channel — text only
- Outbound/proactive contact
- Credit decisions, limit changes, or anything constituting regulated advice
- Hardship and debt arrangements — always human, by design, not by capability gap
- Replacing the human support team. Target state is agent handles routine, humans handle hard, headcount plan is a separate decision this PRD does not make
- Fine-tuning a model. We use a frontier model with retrieval and tools

## 5. Users

- **Customer** — wants the thing fixed, in their language, without repeating themselves
- **Human support agent** — receives escalations; needs full context on arrival, and an assist mode that drafts replies they approve
- **Support ops manager** — needs live dashboards, a per-capability kill switch, and the ability to change policy without an eng deploy
- **Compliance officer** — needs to reconstruct exactly what the agent said and did in any past conversation, and why

## 6. Functional requirements

### 6.1 Conversation
- Multi-turn state within a session; handles clarification, correction, and mid-flow topic changes
- Cross-channel continuity (app → email) on the same case
- Multilingual: launch languages [list]. No per-language intent model
- Tone and length adapt to channel
- Customer can request a human at any point, in any phrasing, and get one

### 6.2 Identity & authorization
- Session bound to an authenticated customer; agent can only ever reach that customer's data
- Authorization enforced in the tool/API layer, never by prompt instruction
- Step-up authentication required before any T2+ action (see 6.5)
- Unauthenticated sessions get general FAQ only

### 6.3 Knowledge & retrieval
- Policy corpus with jurisdiction and merchant-specific overlays
- Documents versioned and dated; agent retrieves the policy **in force at the time of purchase**, not today's
- Retrieved source ID recorded on every policy-grounded response, for audit
- **Hard rule:** no retrieved source → no policy answer. Escalate instead of improvising

### 6.4 Read tools
Order lookup · payment schedule · balance and limit · shipping/tracking · dispute status · prior contact history · verification state.

Backend unavailable → the agent states that plainly. It must never synthesise a status.

### 6.5 Write actions & risk tiers

Every write action is registered in an **action registry** with a tier, a value ceiling, an idempotency requirement, and a rollback path. Nothing is callable that isn't registered.

| Tier | Example actions | Gate |
|---|---|---|
| T0 | All reads | None |
| T1 | Resend statement, update contact preference, extend due date within policy | Customer confirms a preview |
| T2 | Refund below threshold, cancel order, freeze card, change address | Customer confirms + step-up auth |
| T3 | Refund above threshold, file dispute/chargeback, waive fee | Human approves before execution |
| T4 | Credit decisions, hardship arrangements, complaint resolution | Never automated — route to human |

Cross-cutting requirements for all writes:
- **Dry-run preview** — agent states the exact action, amount, and effect before committing
- **Idempotency key** per action — a retry must never double-execute
- **Rollback path** registered before the action is enabled in production
- Per-action and per-session value ceilings enforced in code, not prompt

### 6.6 Guardrails
- **Input:** prompt-injection detection on all untrusted surfaces — merchant names, order notes, uploaded documents, email subject lines. Treat every one as attacker-controlled
- **Output:** PII redaction, grounding check, refusal to give financial or legal advice, refusal to commit to anything outside retrieved policy
- **Triage (runs before the model):** vulnerability, financial-distress, and formal-complaint detection. Positive → route to human and log to the regulatory complaint register. This is a legal obligation in [jurisdictions]; it is not a model decision

### 6.7 Human handoff
- Triggers: confidence, sentiment, repeated tool failure, explicit request, T3/T4 action, triage flag
- Handoff payload: full transcript **plus the tool-call log plus the agent's working hypothesis**. A bare transcript is a failed handoff
- Warm transfer with queue position shown to the customer
- Return path: human resolves, agent may resume the session
- **Agent-assist mode:** the same system drafts replies for human agents to approve. Ships in Phase 1 and is the fallback if autonomous mode underperforms

### 6.8 Memory
- Session memory (ephemeral) kept distinct from customer profile memory (durable)
- Profile memory is customer-visible and customer-deletable; erasure requests must purge it
- Memory is never a substitute for reading live account state

### 6.9 Observability & control
- End-to-end trace of every LLM call, tool invocation, and decision
- Immutable audit log per action, pinned to model version + prompt version + policy version
- Full conversation replay for dispute investigation
- Per-conversation cost metering with budget caps
- **Kill switch per capability**, not just per system — we must be able to disable refunds without taking the assistant down

## 7. Non-functional requirements

- Time to first token: p50 < 2s, p95 < 5s
- Full turn: p95 < 12s
- Availability 99.9%; degraded mode (read-only, retrieval-only) when tool backends are down
- Cost per conversation ceiling: [$X]
- Data residency: EU data processed and stored in EU
- Model routing: cheap model for lookups and classification, strong model for reasoning and disputes

## 8. Evaluation strategy

This is the section that determines whether the project ships, and it is usually the one that gets cut. Do not cut it.

- **Golden set:** 300–500 labelled real conversations spanning every intent, every language, every risk tier, plus adversarial and injection cases. Runs in CI on every prompt, model, or tool change. A regression blocks the merge
- **Action-safety suite:** every registered write action tested for correct gating, idempotency under retry, and rollback
- **Shadow mode:** agent runs alongside humans producing responses nobody sends; compare resolution and accuracy before any live traffic
- **Canary:** 1% → 5% → 25% → 100%, with automatic rollback on repeat-contact or action-error regression
- **Weekly human review** of a sampled slice, scored for resolution and policy accuracy

## 9. Phasing

| Phase | Scope | Exit criteria |
|---|---|---|
| P0 | Read-only agent, internal users, shadow mode. Retrieval + read tools + traces + eval harness | Golden set ≥ [X]% resolution; no PII or grounding failures |
| P1 | Read-only in production, 5% traffic. Human handoff + agent-assist live | Repeat-contact rate not worse than baseline |
| P2 | T1 and T2 write actions on a narrow set (3–5 actions) | Zero erroneous writes across canary; rollback exercised in production once |
| P3 | Remaining T2, T3 with human approval, additional languages | G1–G5 met at 100% traffic |
| P4 | Voice, proactive contact — separate PRD | — |

## 10. Risks

| Risk | Mitigation |
|---|---|
| Optimising deflection instead of resolution | Repeat-contact rate is a launch gate, not a dashboard nicety |
| Prompt injection via merchant or document text | Untrusted-surface scanning; authorization in the API layer so a compromised model still can't reach other customers' data |
| Agent commits to something off-policy | Grounding requirement + output guardrail + value ceilings in code |
| Policy drift between docs and reality | Versioned corpus with expiry; ops owns updates without an eng deploy |
| Pilot never reaches production | Governance, tracing, and audit built in P0 — not retrofitted |
| Public reversal risk | Agent-assist mode as the standing fallback; human team not reduced until P3 metrics hold |

## 11. Open questions

1. Refund value threshold splitting T2 from T3 — needs finance and risk sign-off
2. Do we build on the existing CRM's agent platform (fast, but confined to its data) or on raw APIs (slower, but cross-system)?
3. Who owns the policy corpus day to day — support ops or legal?
4. Does the complaint register integration exist, or are we building it?
5. Headcount plan — explicitly out of scope here, but it will be asked in the first review

---

## Appendix — Build notes for Claude Code

Structure the repo so the agent's *unsafe* parts are small and the *safe* parts are boring code:

```
/agent          orchestrator, planning loop, iteration cap
/tools          one module per tool; authz + idempotency live here
/registry       action registry: tier, ceiling, rollback, schema
/guardrails     input scanning, output checks, triage classifier
/retrieval      policy corpus, versioning, grounding check
/handoff        payload construction, transfer, resume
/evals          golden set, action-safety suite, CI runner
/adapters       channel adapters; mocks for core banking backends
```

Practical sequencing that works well with an agentic coding workflow:

1. **Contract-first.** Define tool schemas and the action registry before any agent logic. These are the security boundary; get them reviewed by a human
2. **Mock the backends.** Build against fixtures so the whole loop is testable without core banking access. This unblocks weeks of work
3. **Eval harness before the agent.** Write the golden-set runner first, even with ten cases. Every subsequent change is then measurable
4. **Write actions last.** Get the read-only loop genuinely good before anything can mutate state
5. **Keep the planner prompt in version control with tests attached.** Treat prompt changes as code changes — they are

Ask for human review specifically on: the action registry, the authorization layer, and the triage classifier. Those three are where a mistake is expensive and where generated code is least trustworthy without a careful read.
