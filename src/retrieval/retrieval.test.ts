import { describe, expect, it } from 'vitest';
import { retrieve, isGrounded } from './index.ts';

describe('time-pinned retrieval', () => {
  it('returns the 30-day policy for a purchase made while v1 was in force', () => {
    const r = retrieve({ text: 'return refund', jurisdiction: 'SE', asOf: '2026-06-02' });
    expect(r.docs.map((d) => d.sourceId)).toContain('doc_returns_se_v1');
    expect(r.docs.map((d) => d.sourceId)).not.toContain('doc_returns_se_v2');
  });

  it('returns the 14-day policy for a purchase made after v2 took effect', () => {
    const r = retrieve({ text: 'return refund', jurisdiction: 'SE', asOf: '2026-07-19' });
    expect(r.docs.map((d) => d.sourceId)).toContain('doc_returns_se_v2');
    expect(r.docs.map((d) => d.sourceId)).not.toContain('doc_returns_se_v1');
  });

  it('ranks the merchant overlay above the generic policy', () => {
    const r = retrieve({ text: 'return refund', jurisdiction: 'SE', merchantId: 'mer_nordic', asOf: '2026-06-02' });
    expect(r.docs[0]?.sourceId).toBe('doc_returns_se_nordic_v1');
  });

  it('does not leak one merchant’s overlay into another merchant’s answer', () => {
    const r = retrieve({ text: 'return refund', jurisdiction: 'SE', merchantId: 'mer_sportsline', asOf: '2026-06-02' });
    expect(r.docs.map((d) => d.sourceId)).not.toContain('doc_returns_se_nordic_v1');
  });

  it('does not return another jurisdiction’s policy', () => {
    const r = retrieve({ text: 'return refund', jurisdiction: 'DE', asOf: '2026-06-02' });
    expect(r.docs.every((d) => d.jurisdiction === 'DE' || d.jurisdiction === 'ALL')).toBe(true);
  });

  it('returns empty rather than a loose match when nothing applies', () => {
    const r = retrieve({ text: 'what is the capital of France', jurisdiction: 'SE', asOf: '2026-07-01' });
    expect(r.empty).toBe(true);
  });

  it('grounds a general UK returns question in the UK policy', () => {
    const r = retrieve({ text: 'what is your return policy', jurisdiction: 'GB', asOf: '2026-08-01' });
    expect(r.docs.map((d) => d.sourceId)).toContain('doc_returns_gb_v1');
    expect(r.docs.every((d) => d.jurisdiction === 'GB' || d.jurisdiction === 'ALL')).toBe(true);
  });

  it('grounds a general US returns question in the US policy', () => {
    const r = retrieve({ text: 'return policy refund', jurisdiction: 'US', asOf: '2026-08-01' });
    expect(r.docs.map((d) => d.sourceId)).toContain('doc_returns_us_v1');
  });

  it('surfaces the cancellation policy for a cancel request, ranked above returns', () => {
    const r = retrieve({ text: 'can I cancel my order that has not shipped', jurisdiction: 'GB', asOf: '2026-08-01' });
    expect(r.docs[0]?.sourceId).toBe('doc_cancellation_v1');
  });

  it('routes each edge-case intent to its own policy document', () => {
    const top = (text: string, jurisdiction: Parameters<typeof retrieve>[0]['jurisdiction'] = 'GB') =>
      retrieve({ text, jurisdiction, asOf: '2026-08-01' }).docs[0]?.sourceId;
    expect(top('I missed a payment, will I get a late fee?')).toBe('doc_late_payment_v1');
    expect(top('can I change the delivery address on my order')).toBe('doc_address_change_v1');
    expect(top('my item arrived damaged and faulty')).toBe('doc_damaged_item_v1');
    expect(top('my card was stolen, can you freeze card')).toBe('doc_card_security_v1');
    expect(top('please resend my statement')).toBe('doc_statements_v1');
    expect(top('how do I opt out of marketing notifications')).toBe('doc_contact_preferences_v1');
    expect(top('how do instalments work, is there interest')).toBe('doc_payment_plan_v1');
    expect(top('under gdpr please delete my data')).toBe('doc_data_privacy_v1');
  });
});

describe('grounding check', () => {
  const docs = retrieve({ text: 'return refund', jurisdiction: 'SE', asOf: '2026-06-02' }).docs;

  it('is ungrounded when no documents were retrieved', () => {
    expect(isGrounded('You have 30 days.', []).grounded).toBe(false);
  });

  it('catches a number that contradicts the source', () => {
    expect(isGrounded('You may return the item within 90 days of delivery.', docs).grounded).toBe(false);
  });

  it('accepts a faithful restatement', () => {
    expect(isGrounded('You may return the item within 30 days of delivery for a full refund.', docs).grounded).toBe(true);
  });
});
