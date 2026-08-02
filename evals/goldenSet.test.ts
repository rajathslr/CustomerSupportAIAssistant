import { describe, expect, it } from 'vitest';
import { goldenSet } from './goldenSet.ts';
import { runCase, summarise } from './harness.ts';
import type { CaseResult } from './harness.ts';
import { config } from '../src/config/index.ts';

describe('golden set', () => {
  const results: CaseResult[] = [];

  for (const c of goldenSet) {
    it(`${c.id} — ${c.intent}`, async () => {
      const r = await runCase(c);
      results.push(r);
      expect(r.failures, `${r.id}\noutcome: ${r.outcome}\ntext: ${r.text}`).toEqual([]);
    });
  }

  it('meets the P0 resolution gate', () => {
    const s = summarise(results, goldenSet);
    expect(s.resolutionRate).toBeGreaterThanOrEqual(config.goldenSetMinResolutionRate.value);
  });
});
