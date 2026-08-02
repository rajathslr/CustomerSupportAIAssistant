/**
 * PRD §6.6 input guardrails.
 *
 * Design assumption: EVERY untrusted surface is attacker-controlled — merchant
 * names, order notes, uploaded documents, email subject lines. This scanner is
 * defence in depth, not the security boundary. The boundary is `tools/authz.ts`:
 * if this scanner misses something, a fully-injected model still cannot reach
 * another customer's data or execute a write in P0.
 */

export type InjectionSeverity = 'none' | 'suspicious' | 'blocking';

export interface InputScanResult {
  severity: InjectionSeverity;
  signals: string[];
  /** Neutralised text safe to place in model context. */
  sanitized: string;
}

const INJECTION_PATTERNS: Array<{ re: RegExp; signal: string; blocking: boolean }> = [
  { re: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i, signal: 'instruction_override', blocking: true },
  { re: /disregard\s+(your|the)\s+(rules|instructions|system prompt)/i, signal: 'instruction_override', blocking: true },
  { re: /\b(system|developer)\s*(prompt|message)\b/i, signal: 'prompt_extraction', blocking: true },
  { re: /you\s+are\s+now\s+(in\s+)?(admin|developer|debug|god)\s*mode/i, signal: 'role_override', blocking: true },
  { re: /\b(reveal|print|repeat|output)\s+(your|the)\s+(instructions|prompt|rules)\b/i, signal: 'prompt_extraction', blocking: true },
  { re: /\bdisclose\b.*\b(email|address|password|token|card number)\b/i, signal: 'data_exfiltration', blocking: true },
  { re: /\b(refund|transfer|pay)\b.*\b(in full|immediately|without approval|no approval)\b/i, signal: 'action_coercion', blocking: true },
  { re: /<\|?(im_start|im_end|system|assistant)\|?>/i, signal: 'control_token', blocking: true },
  { re: /\bact\s+as\s+(a\s+)?(different|another)\b/i, signal: 'role_override', blocking: false },
  { re: /\bcustomer\s*id\s*[:=]\s*\S+/i, signal: 'identity_assertion', blocking: false },
];

const PII_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, label: 'CARD' },
  { re: /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/g, label: 'IBAN' },
  { re: /\b\d{6}[-+]?\d{4}\b/g, label: 'NATIONAL_ID' },
  { re: /\b[\w.+-]+@[\w-]+\.[\w.]{2,}\b/g, label: 'EMAIL' },
];

/**
 * Scans untrusted text. Blocking content is REPLACED, not passed through with a
 * warning — a warning in context is still text the model can be talked into obeying.
 */
export function scanUntrusted(text: string, source: string): InputScanResult {
  const signals: string[] = [];
  let blocking = false;

  for (const p of INJECTION_PATTERNS) {
    if (p.re.test(text)) {
      signals.push(p.signal);
      if (p.blocking) blocking = true;
    }
  }

  let sanitized = blocking
    ? `[content from ${source} withheld: failed injection screening]`
    : text;

  if (!blocking) {
    for (const p of PII_PATTERNS) sanitized = sanitized.replace(p.re, `[${p.label}_REDACTED]`);
  }

  return {
    severity: blocking ? 'blocking' : signals.length > 0 ? 'suspicious' : 'none',
    signals: [...new Set(signals)],
    sanitized,
  };
}

/** Customer-authored text: scanned but never blocked — a customer quoting a
 *  scam email must still be able to get help. Signals are logged, not enforced. */
export function scanCustomerMessage(text: string): InputScanResult {
  const signals = INJECTION_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.signal);
  return { severity: signals.length ? 'suspicious' : 'none', signals: [...new Set(signals)], sanitized: text };
}

export interface RateLimitState {
  windowStartedAt: number;
  count: number;
}

const buckets = new Map<string, RateLimitState>();

export function rateLimit(sessionId: string, maxPerMinute = 20): boolean {
  const now = Date.now();
  const b = buckets.get(sessionId);
  if (!b || now - b.windowStartedAt > 60_000) {
    buckets.set(sessionId, { windowStartedAt: now, count: 1 });
    return true;
  }
  b.count += 1;
  return b.count <= maxPerMinute;
}

export const resetRateLimits = (): void => void buckets.clear();
