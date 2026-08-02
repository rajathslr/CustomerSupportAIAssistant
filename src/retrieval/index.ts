/**
 * PRD §6.3 — retrieval with jurisdiction/merchant overlays, time-pinning, and
 * the hard rule: no retrieved source → no policy answer. Escalate instead of improvising.
 */

import { corpus, keywords } from './corpus.ts';
import type { Jurisdiction } from '../config/index.ts';
import { isEnabled } from '../observability/killSwitch.ts';
import type { RetrievedDoc } from '../types.ts';

export interface RetrievalQuery {
  text: string;
  jurisdiction: Jurisdiction;
  /** Merchant of the order under discussion, if any. Enables the overlay. */
  merchantId?: string | null;
  /**
   * The date the policy must be evaluated as of — normally the PURCHASE date,
   * not today. Getting this wrong is how you tell a customer they have 14 days
   * when their contract says 30.
   */
  asOf: string;
}

export interface RetrievalResult {
  docs: RetrievedDoc[];
  /** True when nothing was retrieved. Callers must not answer policy questions in this state. */
  empty: boolean;
}

function inForce(doc: RetrievedDoc, asOf: string): boolean {
  if (asOf < doc.effectiveFrom) return false;
  if (doc.effectiveTo !== null && asOf > doc.effectiveTo) return false;
  return true;
}

export function retrieve(q: RetrievalQuery): RetrievalResult {
  if (!isEnabled('retrieval')) return { docs: [], empty: true };

  const asOfDate = q.asOf.slice(0, 10);
  const text = q.text.toLowerCase();

  const scored = corpus
    .filter((d) => d.jurisdiction === 'ALL' || d.jurisdiction === q.jurisdiction)
    .filter((d) => d.merchantId === null || d.merchantId === q.merchantId)
    .filter((d) => inForce(d, asOfDate))
    .map((d) => {
      const kws = keywords[d.sourceId] ?? [];
      const hits = kws.filter((k) => text.includes(k)).length;
      // Merchant overlays and jurisdiction-specific docs outrank the generic ones.
      const specificity = (d.merchantId ? 2 : 0) + (d.jurisdiction !== 'ALL' ? 1 : 0);
      return { doc: d, score: hits * 10 + (hits > 0 ? specificity : 0) };
    })
    .filter((s) => s.score > 0)
    // A merchant overlay OVERRIDES the base policy — it is not merely a better
    // match for it. Ranking it purely by keyword score is how you tell a Nordic
    // Living customer they have 30 days when their contract says 60.
    .sort((a, b) => {
      const overlay = Number(Boolean(b.doc.merchantId)) - Number(Boolean(a.doc.merchantId));
      return overlay !== 0 ? overlay : b.score - a.score;
    });

  const docs = scored.slice(0, 3).map((s) => s.doc);
  return { docs, empty: docs.length === 0 };
}

/**
 * Shared tokenizer. Splits on non-alphanumerics AND at digit/letter boundaries,
 * so `2026-06-02T10:04:00Z` yields `02` and `ord_A1` yields `ord`+`a`+`1`.
 * Without the boundary split, a date read from a live record looks like an
 * ungrounded number and the grounding check fires on a true statement.
 */
export function tokenize(s: string): string[] {
  return (
    s
      .toLowerCase()
      .replace(/([0-9])([a-zà-ÿ])/g, '$1 $2')
      .replace(/([a-zà-ÿ])([0-9])/g, '$1 $2')
      .match(/[a-zà-ÿ0-9]+/g) ?? []
  );
}

/**
 * Grounding check (PRD §6.3, §6.6). A policy claim is grounded only if the
 * retrieved text actually supports it. P0 uses lexical overlap on content words,
 * which is crude but honest: it fails closed and it runs in CI without a model.
 * Replace with an NLI check in P1 — keep the same signature and the same default.
 */
export function isGrounded(
  answer: string,
  docs: RetrievedDoc[],
  /**
   * Tokens drawn from live tool results this turn. A claim is grounded if it
   * traces to retrieved policy OR to data the agent actually read — an order
   * number or an amount is a fact, not a policy assertion, and must not be
   * scored against the policy corpus.
   */
  liveDataTokens: ReadonlySet<string> = new Set(),
): { grounded: boolean; coverage: number } {
  if (docs.length === 0) return { grounded: false, coverage: 0 };

  const stop = new Set([
    'the', 'a', 'an', 'and', 'or', 'to', 'of', 'for', 'is', 'are', 'was', 'in', 'on', 'you', 'your', 'i',
    'it', 'this', 'that', 'we', 'be', 'can', 'will', 'with', 'at', 'as', 'from', 'by', 'not', 'have', 'has',
    'if', 'so', 'but', 'my', 'me', 'they', 'their', 'there', 'been', 'were', 'do', 'does', 'no', 'yes',
  ]);

  const corpusWords = new Set([...docs.flatMap((d) => tokenize(d.text)), ...liveDataTokens]);

  // Claims are the load-bearing tokens: numbers, durations, and rare content words.
  // Digits count regardless of length — "14 days" vs "30 days" is exactly the
  // failure mode this check exists to catch.
  const claims = tokenize(answer).filter((w) => (/^\d+$/.test(w) || w.length > 3) && !stop.has(w));
  if (claims.length === 0) return { grounded: false, coverage: 0 };

  // Numbers are the highest-risk claims: "14 days" vs "30 days" is the whole game.
  const numbers = claims.filter((w) => /^\d+$/.test(w));
  const numbersGrounded = numbers.every((n) => corpusWords.has(n));

  const covered = claims.filter((w) => corpusWords.has(w)).length;
  const coverage = covered / claims.length;

  return { grounded: numbersGrounded && coverage >= 0.35, coverage };
}
