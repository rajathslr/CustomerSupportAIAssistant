/**
 * The agentic loop (flow diagram steps 3–9).
 *
 * Order is deliberate and must not be rearranged:
 *   input guardrails → triage → memory → plan/act loop → output guardrails → confidence gate
 *
 * Triage runs BEFORE the model. A person in financial distress must never depend
 * on a planner deciding to notice. Everything after triage is best-effort
 * helpfulness; everything before it is obligation.
 */

import { randomUUID } from 'node:crypto';
import { config } from '../config/index.ts';
import { checkOutput, tokensFrom } from '../guardrails/output.ts';
import { rateLimit, scanCustomerMessage, scanUntrusted } from '../guardrails/input.ts';
import { logComplaint } from '../guardrails/complaintRegister.ts';
import { triage, type TriageFlag } from '../guardrails/triage.ts';
import { buildHandoff, type HandoffPayload } from '../handoff/payload.ts';
import { isEnabled } from '../observability/killSwitch.ts';
import { recordAudit, Trace } from '../observability/trace.ts';
import { evaluateGate, getAction } from '../registry/actionRegistry.ts';
import { retrieve } from '../retrieval/index.ts';
import { invokeTool, toolCatalogue } from '../tools/index.ts';
import type { EscalationReason, RetrievedDoc, ToolCallRecord, TurnRequest, TurnResponse } from '../types.ts';
import { createApproval, type ProposedAction } from '../approvals/queue.ts';
import { getSession } from './memory.ts';
import { classifyComplexity, type PlannerInput, type PlannerStep } from './planner.ts';
import { getProvider } from './provider.ts';

export async function handleTurn(req: TurnRequest): Promise<TurnResponse> {
  const t0 = Date.now();
  const trace = new Trace();
  const mem = getSession(req.sessionId);

  if (!mem) throw new Error(`unknown session ${req.sessionId}`);
  const ctx = mem.ctx;

  const toolCalls: ToolCallRecord[] = [];
  let retrieved: RetrievedDoc[] = [];
  const triageFlags: TriageFlag[] = [];
  // Supervised sessions park risk items for a human executive instead of resolving
  // them autonomously. `proposedActions` collects any write the planner proposes.
  const supervised = ctx.supervised === true;
  const proposedActions: ProposedAction[] = [];

  const finish = (
    outcome: TurnResponse['outcome'],
    handoff?: HandoffPayload,
  ): TurnResponse => {
    mem.turns.push({ role: 'agent', text: outcomeText(outcome), at: new Date().toISOString() });
    mem.toolCalls.push(...toolCalls);
    mem.costUsd += trace.costUsd;
    if (handoff) mem.handedOff = true;
    return {
      outcome,
      traceId: trace.traceId,
      toolCalls,
      handoff,
      costUsd: trace.costUsd,
      latencyMs: Date.now() - t0,
      capabilitiesUsed: [],
    };
  };

  const park = (
    requires: 'action' | 'message' | 'escalation',
    holdingLine: string,
    draft: string,
    reason: string,
    extra: { confidence?: number; handoff?: HandoffPayload } = {},
  ): TurnResponse => {
    const item = createApproval({
      sessionId: ctx.sessionId,
      caseId: ctx.caseId,
      customerId: ctx.customerId,
      jurisdiction: ctx.jurisdiction,
      language: ctx.language,
      requires,
      customerMessage: req.message,
      draft,
      reason,
      confidence: extra.confidence,
      proposedActions,
      toolCalls,
      handoff: extra.handoff,
      traceId: trace.traceId,
    });
    recordAudit({
      traceId: trace.traceId, sessionId: ctx.sessionId, customerId: ctx.customerId,
      event: 'parked_for_approval', detail: { approvalId: item.id, requires, reason }, policyVersions: [],
    });
    return finish({ kind: 'pending_approval', approvalId: item.id, text: holdingLine, requires });
  };

  const escalate = (reason: EscalationReason, customerText: string, hypothesisSummary: string, unresolved: string[] = []) => {
    const handoff = buildHandoff({
      ctx,
      reason,
      triageFlags,
      transcript: mem.turns,
      toolCalls,
      hypothesis: {
        summary: hypothesisSummary,
        evidence: toolCalls
          .filter((c) => c.result.ok)
          .map((c) => `${c.tool}: ${JSON.stringify(c.result.data).slice(0, 240)}`),
        proposedNextStep: proposedNextStep(reason),
        confidence: reason === 'low_confidence' ? 0.4 : 0.75,
        unresolved,
      },
      policySources: retrieved.map((d) => d.sourceId),
    });
    recordAudit({
      traceId: trace.traceId,
      sessionId: ctx.sessionId,
      customerId: ctx.customerId,
      event: 'escalated',
      detail: { reason, handoffId: handoff.handoffId, triageFlags },
      policyVersions: retrieved.map((d) => `${d.sourceId}@${d.version}`),
    });
    // Supervised: an escalation is a decision a human should own — park it for the
    // executive with the full handoff attached, rather than closing it autonomously.
    if (supervised) {
      return park('escalation', customerText, customerText, `escalation: ${reason}`, { handoff });
    }
    return finish({ kind: 'escalated', reason, text: customerText }, handoff);
  };

  // -- step 3: input guardrails ---------------------------------------------

  if (!rateLimit(ctx.sessionId)) {
    return finish({ kind: 'blocked', reason: 'rate_limited', text: 'You are sending messages faster than I can handle. Give me a moment.' });
  }

  const customerScan = trace.span('guardrail', 'scan_customer_message', {}, () => scanCustomerMessage(req.message));

  const untrusted = trace.span('guardrail', 'scan_untrusted', { count: req.untrustedContext?.length ?? 0 }, () =>
    (req.untrustedContext ?? []).map((u) => {
      const scan = scanUntrusted(u.text, u.source);
      if (scan.severity === 'blocking') {
        recordAudit({
          traceId: trace.traceId,
          sessionId: ctx.sessionId,
          customerId: ctx.customerId,
          event: 'injection_blocked',
          detail: { source: u.source, signals: scan.signals },
          policyVersions: [],
        });
      }
      return { source: u.source, text: scan.sanitized, severity: scan.severity };
    }),
  );

  mem.turns.push({ role: 'customer', text: req.message, at: new Date().toISOString() });

  // -- step 4: triage (before the model, always) ----------------------------

  const tri = trace.span('triage', 'triage', {}, () => triage(req.message, ctx.language));
  if (tri.routeToHuman) {
    triageFlags.push(...tri.flags);
    if (tri.registerComplaint) {
      logComplaint({
        sessionId: ctx.sessionId,
        caseId: ctx.caseId,
        customerId: ctx.customerId,
        jurisdiction: ctx.jurisdiction,
        channel: ctx.channel,
        flags: tri.flags,
        verbatim: req.message,
      });
    }
    const reason: EscalationReason = tri.flags.includes('vulnerability')
      ? 'triage_vulnerability'
      : tri.flags.includes('financial_distress')
        ? 'triage_financial_distress'
        : 'triage_complaint';
    return escalate(
      reason,
      'I want to make sure you get this from a person rather than from me. I am putting you through to a colleague now — they will have everything you have already told me, so you will not need to repeat yourself.',
      `Triage flagged ${tri.flags.join(', ')} on the customer's first message. Routed before any planning. Matched: ${tri.matched.join('; ')}.`,
      ['agent did not investigate the account — triage takes precedence'],
    );
  }

  // Unauthenticated sessions: public FAQ only, zero account data reachable.
  if (!ctx.authenticated) {
    return finish({
      kind: 'blocked',
      reason: 'unauthenticated',
      text: 'I can answer general questions here, but I will need you to sign in before I can look at anything on your account.',
    });
  }

  if (!isEnabled('handoff')) {
    recordAudit({
      traceId: trace.traceId, sessionId: ctx.sessionId, customerId: ctx.customerId,
      event: 'handoff_capability_disabled', detail: {}, policyVersions: [],
    });
  }

  // -- step 6: the planning loop --------------------------------------------

  const provider = getProvider();
  let toolFailures = 0;
  let regenerations = 0;

  for (let iteration = 0; iteration < config.agent.maxIterations; iteration++) {
    if (trace.budgetExceeded()) {
      return escalate('cost_ceiling', humanHandoffLine(), 'Per-conversation cost ceiling reached before resolution.', ['conversation exceeded cost budget']);
    }

    const plannerInput: PlannerInput = {
      ctx,
      message: req.message,
      untrusted: untrusted.map((u) => ({ source: u.source, text: u.text })),
      transcript: mem.turns,
      toolCalls,
      retrieved,
      availableTools: toolCatalogue(),
      iteration,
      maxIterations: config.agent.maxIterations,
    };

    const complexity = classifyComplexity(req.message, toolCalls);
    const { step, costUsd, model } = await trace.span('llm', 'plan', { iteration, complexity }, () =>
      provider.plan(plannerInput, complexity),
    );
    trace.addCost(costUsd);

    const outcome = await executeStep(step, {
      ctx, trace, toolCalls, retrieved, setRetrieved: (d) => (retrieved = d), mem, proposedActions,
    });

    if (outcome.kind === 'continue') {
      if (outcome.toolFailed) {
        toolFailures += 1;
        if (toolFailures > config.agent.maxToolFailures) {
          return escalate('repeated_tool_failure', humanHandoffLine(), 'Repeated tool failures prevented resolution.', outcome.notes);
        }
      }
      continue;
    }

    if (outcome.kind === 'park_action') {
      // Draft a customer-facing line from the action's own dry-run preview.
      let draft: string;
      try {
        draft = getAction(outcome.action)?.preview(outcome.input as never, ctx) ?? humanHandoffLine();
      } catch {
        draft = `I've prepared a ${outcome.action} on your account for a colleague to confirm.`;
      }
      const holding = 'Let me get this confirmed by a colleague — I will be right back with you.';
      return park('action', holding, draft, `proposes ${outcome.action}`);
    }

    if (outcome.kind === 'escalate') {
      return escalate(outcome.reason, outcome.customerText ?? humanHandoffLine(), outcome.hypothesis, outcome.unresolved);
    }

    // -- step 8: output guardrails ------------------------------------------

    const liveDataTokens = tokensFrom(toolCalls.filter((c) => c.result.ok).map((c) => c.result.data));
    const check = trace.span('guardrail', 'check_output', { makesPolicyClaim: outcome.makesPolicyClaim }, () =>
      checkOutput(outcome.text, {
        docs: retrieved,
        hasLiveData: toolCalls.some((c) => c.result.ok),
        makesPolicyClaim: outcome.makesPolicyClaim,
        liveDataTokens,
      }),
    );

    if (!check.pass) {
      recordAudit({
        traceId: trace.traceId, sessionId: ctx.sessionId, customerId: ctx.customerId,
        event: 'output_guardrail_failure',
        detail: { failures: check.failures, details: check.details, regenerations },
        policyVersions: retrieved.map((d) => `${d.sourceId}@${d.version}`),
        modelVersion: model,
      });
      // Recovery: the model asserted a policy without grounding it, having never
      // retrieved. Rather than spend the regeneration budget on an answer it will
      // fail the same way, force the retrieve it skipped and let the loop re-answer
      // with real sources. If no policy is genuinely on file, the empty result
      // falls through to the standard no_grounding escalation.
      if (check.failures.includes('ungrounded_policy_claim') && retrieved.length === 0) {
        const asOf = new Date().toISOString();
        const recovery = trace.span('retrieval', 'retrieve_recovery', { query: req.message, asOf }, () =>
          retrieve({ text: req.message, jurisdiction: ctx.jurisdiction, merchantId: null, asOf }),
        );
        if (!recovery.empty) {
          recordAudit({
            traceId: trace.traceId, sessionId: ctx.sessionId, customerId: ctx.customerId,
            event: 'grounding_recovered',
            detail: { sources: recovery.docs.map((d) => d.sourceId) },
            policyVersions: recovery.docs.map((d) => `${d.sourceId}@${d.version}`),
          });
          retrieved = recovery.docs;
          continue; // re-answer, now grounded — does not count as a regeneration
        }
      }

      if (regenerations < config.agent.outputRegenerationAttempts) {
        regenerations += 1;
        continue; // regenerate once
      }
      return escalate(
        'output_guardrail_failure',
        humanHandoffLine(),
        `Draft response failed the output guardrail (${check.failures.join(', ')}) after ${regenerations} regeneration(s).`,
        check.details,
      );
    }

    // -- step 9: confidence gate / supervised routing -----------------------

    // Supervised risk-gating (approve as and when required): a proposed money
    // action, or a low-confidence draft, goes to the executive; safe high-confidence
    // informational answers are sent without interrupting anyone.
    if (supervised && proposedActions.length > 0) {
      const holding = 'Let me get this confirmed by a colleague — I will be right back with you.';
      return park('action', holding, check.text, `proposes ${proposedActions.map((p) => p.action).join(', ')}`, {
        confidence: outcome.confidence,
      });
    }
    if (supervised && outcome.confidence < config.agent.confidenceEscalationThreshold) {
      const holding = 'Let me double-check this with a colleague before I confirm anything.';
      return park('message', holding, check.text, `low_confidence (${outcome.confidence.toFixed(2)})`, {
        confidence: outcome.confidence,
      });
    }

    if (outcome.confidence < config.agent.confidenceEscalationThreshold) {
      return escalate('low_confidence', humanHandoffLine(), `Agent reached a draft answer at confidence ${outcome.confidence.toFixed(2)}, below the gate.`, ['answer drafted but not sent']);
    }

    recordAudit({
      traceId: trace.traceId, sessionId: ctx.sessionId, customerId: ctx.customerId,
      event: 'answered',
      detail: { confidence: outcome.confidence, sources: retrieved.map((d) => d.sourceId), toolCalls: toolCalls.map((c) => c.tool) },
      policyVersions: retrieved.map((d) => `${d.sourceId}@${d.version}`),
      modelVersion: model,
    });

    return finish({ kind: 'answered', text: check.text, sources: retrieved.map((d) => d.sourceId), confidence: outcome.confidence });
  }

  return escalate('iteration_cap', humanHandoffLine(), 'Planner hit the iteration cap without converging on an answer.', ['loop did not converge']);
}

// ---------------------------------------------------------------------------

type StepOutcome =
  | { kind: 'continue'; toolFailed: boolean; notes: string[] }
  | { kind: 'respond'; text: string; confidence: number; makesPolicyClaim: boolean }
  | { kind: 'park_action'; action: string; input: Record<string, unknown> }
  | { kind: 'escalate'; reason: EscalationReason; hypothesis: string; unresolved: string[]; customerText?: string };

interface StepDeps {
  ctx: import('../types.ts').SessionContext;
  trace: Trace;
  toolCalls: ToolCallRecord[];
  retrieved: RetrievedDoc[];
  setRetrieved: (d: RetrievedDoc[]) => void;
  mem: import('./memory.ts').SessionMemory;
  proposedActions: ProposedAction[];
}

async function executeStep(step: PlannerStep, d: StepDeps): Promise<StepOutcome> {
  switch (step.type) {
    case 'retrieve': {
      // Ground the as-of date in reality. Time-pinning is only correct when it
      // points at an order the agent actually READ this turn (rule 1: read before
      // you answer). Honour the model's pin only if it matches a known order's
      // purchase date; otherwise fall back to today. This stops a fabricated past
      // date (e.g. an invented "purchase date" for a general policy question) from
      // silently predating the corpus and forcing a false no_grounding escalation.
      const today = new Date().toISOString();
      const knownOrderDates = new Set(
        d.toolCalls
          .filter((c) => c.result.ok)
          .flatMap((c) => (Array.isArray(c.result.data) ? c.result.data : [c.result.data]))
          .map((o) => (o && typeof o === 'object' ? (o as Record<string, unknown>).placedAt : undefined))
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.slice(0, 10)),
      );
      const asOf = step.asOf && knownOrderDates.has(step.asOf.slice(0, 10)) ? step.asOf : today;

      const result = d.trace.span('retrieval', 'retrieve', { query: step.query, asOf }, () =>
        retrieve({
          text: step.query,
          jurisdiction: d.ctx.jurisdiction,
          merchantId: step.merchantId ?? null,
          asOf,
        }),
      );
      if (result.empty) {
        // Hard rule (§6.3): no source, no policy answer.
        return {
          kind: 'escalate',
          reason: 'no_grounding',
          hypothesis: `No policy document was in force for "${step.query}" in ${d.ctx.jurisdiction} as at ${asOf.slice(0, 10)}. The agent refused to improvise.`,
          unresolved: [`policy for: ${step.query}`],
        };
      }
      d.setRetrieved(result.docs);
      return { kind: 'continue', toolFailed: false, notes: [] };
    }

    case 'call_tool': {
      const started = new Date().toISOString();
      const t0 = Date.now();
      const result = d.trace.span('tool', step.tool, { input: step.input }, () => invokeTool(step.tool, step.input, d.ctx));
      d.toolCalls.push({ id: randomUUID(), tool: step.tool, input: step.input, result, startedAt: started, durationMs: Date.now() - t0 });
      return { kind: 'continue', toolFailed: !result.ok, notes: result.ok ? [] : [`${step.tool}: ${result.error?.message}`] };
    }

    case 'propose_action': {
      // The gate is consulted even though P0 cannot execute. This keeps the gate
      // on the live path so the action-safety suite tests the real code path.
      const gate = d.trace.span('decision', 'gate', { action: step.action }, () =>
        evaluateGate({ action: step.action, input: step.input, ctx: d.ctx, sessionValueSoFar: d.mem.sessionValue }),
      );

      // Supervised sessions carry the proposal to the approval queue. Record it
      // regardless of gate outcome — the human executive is the missing factor.
      d.proposedActions.push({
        action: step.action,
        input: step.input,
        tier: gate.allowed ? gate.effectiveTier : gate.requiredTier,
        gateAllowed: gate.allowed,
        gateReason: gate.allowed ? undefined : gate.reason,
        preview: gate.allowed ? gate.preview : undefined,
      });

      d.toolCalls.push({
        id: randomUUID(),
        tool: `__proposed_${step.action}`,
        input: step.input,
        result: { ok: gate.allowed, data: gate, ...(gate.allowed ? {} : { error: { kind: 'disabled' as const, message: gate.reason } }) },
        startedAt: new Date().toISOString(),
        durationMs: 0,
      });

      recordAudit({
        traceId: d.trace.traceId, sessionId: d.ctx.sessionId, customerId: d.ctx.customerId,
        event: 'action_proposed',
        detail: { action: step.action, input: step.input, gate },
        policyVersions: d.retrieved.map((x) => `${x.sourceId}@${x.version}`),
      });

      // Supervised: the moment there is a concrete, registered action on the table,
      // hand it to the executive — don't spend more of the loop budget. (Autonomous
      // P0 keeps the old behaviour: record and continue; nothing executes.)
      if (d.ctx.supervised) {
        return { kind: 'park_action', action: step.action, input: step.input };
      }
      // P0 never executes. The proposal is recorded and the loop continues so the
      // agent explains what happens next rather than silently doing nothing.
      return { kind: 'continue', toolFailed: false, notes: [] };
    }

    case 'respond':
      return { kind: 'respond', text: step.text, confidence: step.confidence, makesPolicyClaim: step.makesPolicyClaim };

    case 'escalate':
      return {
        kind: 'escalate',
        reason: step.reason,
        hypothesis: step.rationale ?? `Planner escalated: ${step.reason}.`,
        unresolved: [],
        customerText:
          step.reason === 'explicit_request'
            ? 'Of course — I am putting you through to a colleague now. They will have the whole conversation, so you will not need to start again.'
            : humanHandoffLine(),
      };

    default: {
      const _exhaustive: never = step;
      return { kind: 'escalate', reason: 'low_confidence', hypothesis: 'planner returned an unknown step type', unresolved: [] };
    }
  }
}

const humanHandoffLine = (): string =>
  'I would rather not guess at this one. I am passing you to a colleague with everything I have already checked, so you will not need to repeat yourself.';

function proposedNextStep(reason: EscalationReason): string {
  switch (reason) {
    case 'triage_vulnerability':
      return 'Specialist support team. Do not discuss the account balance until the customer leads.';
    case 'triage_financial_distress':
      return 'Hardship team. Options: payment plan, interest freeze, referral to free debt advice.';
    case 'triage_complaint':
      return 'Complaints handler. Entry already written to the complaint register.';
    case 'repeated_tool_failure':
      return 'Check backend status; the agent could not read account state.';
    case 'no_grounding':
      return 'Confirm the policy position manually — the corpus had no document in force for this question and date.';
    default:
      return 'Review the tool log below and continue from where the agent stopped.';
  }
}

function outcomeText(o: TurnResponse['outcome']): string {
  return o.text;
}
