/**
 * Pluggable model provider.
 *
 * Two implementations behind one interface:
 *   - 'stub'      deterministic scripted planner. No network. This is what CI and
 *                 the golden set run against, so every eval result is reproducible.
 *   - 'anthropic' live Claude via the Messages API, with §7 model routing:
 *                 fast model for lookups/classification, strong model for reasoning.
 *
 * The planner prompt lives in `prompt.ts`, in version control, with tests attached.
 */

import { config } from '../config/index.ts';
import type { PlannerInput, PlannerStep } from './planner.ts';
import { planWithRules } from './stubPlanner.ts';
import { PLANNER_SYSTEM_PROMPT, renderPlannerUserMessage } from './prompt.ts';

export type Complexity = 'simple' | 'reasoning';

export interface ModelProvider {
  readonly name: string;
  plan(input: PlannerInput, complexity: Complexity): Promise<{ step: PlannerStep; costUsd: number; model: string }>;
}

export const stubProvider: ModelProvider = {
  name: 'stub',
  async plan(input) {
    return { step: planWithRules(input), costUsd: 0, model: 'stub-v1' };
  },
};

/** Rough per-token prices, USD per 1M tokens. Used only for budget metering. */
const PRICES: Record<string, { in: number; out: number }> = {
  [config.model.fast]: { in: 1.0, out: 5.0 },
  [config.model.strong]: { in: 3.0, out: 15.0 },
};

export const anthropicProvider: ModelProvider = {
  name: 'anthropic',
  async plan(input, complexity) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');

    const model = complexity === 'reasoning' ? config.model.strong : config.model.fast;
    const client = new Anthropic({ apiKey });

    const res = await client.messages.create({
      model,
      max_tokens: 1024,
      system: PLANNER_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: renderPlannerUserMessage(input) }],
    });

    const textBlock = res.content.find((c): c is { type: 'text'; text: string; citations: never } => c.type === 'text');
    const step = parsePlannerStep(textBlock?.text ?? '');

    const price = PRICES[model] ?? { in: 3, out: 15 };
    const costUsd =
      (res.usage.input_tokens / 1_000_000) * price.in + (res.usage.output_tokens / 1_000_000) * price.out;

    return { step, costUsd, model };
  },
};

/**
 * The model returns JSON. Anything unparseable is treated as an escalation, not
 * as free text to send to a customer — a malformed plan is a failed plan.
 */
export function parsePlannerStep(raw: string): PlannerStep {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return { type: 'escalate', reason: 'low_confidence', rationale: 'planner returned no parseable step' };
  try {
    const obj = JSON.parse(match[0]) as PlannerStep;
    if (!obj || typeof obj !== 'object' || !('type' in obj)) throw new Error('missing type');
    return obj;
  } catch {
    return { type: 'escalate', reason: 'low_confidence', rationale: 'planner returned malformed JSON' };
  }
}

export function getProvider(): ModelProvider {
  return config.model.provider === 'anthropic' ? anthropicProvider : stubProvider;
}
