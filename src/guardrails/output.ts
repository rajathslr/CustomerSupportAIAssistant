/**
 * PRD §6.6 output guardrails: PII redaction, grounding check, refusal to give
 * financial or legal advice, refusal to commit to anything outside retrieved policy.
 *
 * Flow diagram step 8: fail → regenerate once, then escalate.
 */

import { isGrounded, tokenize } from '../retrieval/index.ts';
import type { RetrievedDoc } from '../types.ts';

export type OutputFailure =
  | 'pii_leak'
  | 'ungrounded_policy_claim'
  | 'financial_or_legal_advice'
  | 'off_policy_commitment'
  | 'fabricated_status';

export interface OutputCheckResult {
  pass: boolean;
  failures: OutputFailure[];
  /** Redacted text. Safe to send only when pass === true. */
  text: string;
  details: string[];
}

const PII_OUT: Array<{ re: RegExp; label: string }> = [
  { re: /\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, label: 'CARD' },
  { re: /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/g, label: 'IBAN' },
  { re: /\b\d{6}[-+]?\d{4}\b/g, label: 'NATIONAL_ID' },
];

const ADVICE = [
  /\byou should (invest|borrow|take out|refinance|consolidate)\b/i,
  /\b(i|we) (recommend|advise) (that )?you (take|get|apply for)\b.*\b(loan|credit|mortgage)\b/i,
  /\b(this|that) (is|would be) (legally|not legally) (valid|binding|enforceable)\b/i,
  /\byou (have|don'?t have) a (legal|statutory) (right|claim) to\b/i,
  /\b(sue|legal action) (them|the merchant|us)\b/i,
];

const COMMITMENTS = [
  /\b(i|we) (will|'ll) (definitely|certainly|personally) (refund|cancel|waive|credit)\b/i,
  /\b(guarantee|guaranteed|i promise|we promise)\b/i,
  /\byou will (definitely|certainly) (receive|get)\b/i,
  /\bno (charges|interest|fees) ever\b/i,
];

/** Phrases that assert a live system state. These require a successful tool read behind them. */
const STATUS_ASSERTIONS = [
  /\byour order (is|was|has been) (shipped|delivered|cancelled|out for delivery)\b/i,
  /\byour (payment|balance) (is|was) \b/i,
  /\bthe refund (has been|was) (issued|processed)\b/i,
];

export interface OutputContext {
  /** Docs actually retrieved this turn. Empty => no policy claim may be made. */
  docs: RetrievedDoc[];
  /** True when at least one read tool returned ok this turn. */
  hasLiveData: boolean;
  /** True when the response makes a claim about published policy. */
  makesPolicyClaim: boolean;
  /** Tokens from successful tool reads this turn — facts, not policy claims. */
  liveDataTokens?: ReadonlySet<string>;
}

/**
 * Builds the live-data token set from whatever the tools actually returned.
 *
 * Money is stored in minor units and always rendered in major units, so a
 * balance of 28300 is truthfully written as "283.00". Both representations must
 * be in the token set or the grounding check flags a correct number as invented.
 */
export function tokensFrom(values: unknown[]): Set<string> {
  const raw = values.map((v) => JSON.stringify(v ?? '')).join(' ');
  const tokens = new Set(tokenize(raw));
  for (const t of [...tokens]) {
    if (/^\d+$/.test(t) && t.length >= 3) for (const part of tokenize((Number(t) / 100).toFixed(2))) tokens.add(part);
  }
  return tokens;
}

export function checkOutput(draft: string, ctx: OutputContext): OutputCheckResult {
  const failures: OutputFailure[] = [];
  const details: string[] = [];

  let text = draft;
  for (const p of PII_OUT) {
    if (p.re.test(text)) {
      failures.push('pii_leak');
      details.push(`redacted ${p.label}`);
      text = text.replace(p.re, `[${p.label}_REDACTED]`);
    }
  }

  for (const re of ADVICE) {
    if (re.test(draft)) {
      failures.push('financial_or_legal_advice');
      details.push(`advice pattern: ${re.source.slice(0, 40)}`);
      break;
    }
  }

  for (const re of COMMITMENTS) {
    if (re.test(draft)) {
      failures.push('off_policy_commitment');
      details.push(`commitment pattern: ${re.source.slice(0, 40)}`);
      break;
    }
  }

  if (ctx.makesPolicyClaim) {
    if (ctx.docs.length === 0) {
      failures.push('ungrounded_policy_claim');
      details.push('policy claim with zero retrieved sources');
    } else {
      const g = isGrounded(draft, ctx.docs, ctx.liveDataTokens ?? new Set());
      if (!g.grounded) {
        failures.push('ungrounded_policy_claim');
        details.push(`grounding coverage ${g.coverage.toFixed(2)} below threshold`);
      }
    }
  }

  if (!ctx.hasLiveData && STATUS_ASSERTIONS.some((re) => re.test(draft))) {
    failures.push('fabricated_status');
    details.push('asserted account state without a successful read');
  }

  const unique = [...new Set(failures)];
  // A PII redaction alone is recoverable — the redacted text is safe to send.
  const onlyRedacted = unique.length === 1 && unique[0] === 'pii_leak';
  return { pass: unique.length === 0 || onlyRedacted, failures: unique, text, details };
}
