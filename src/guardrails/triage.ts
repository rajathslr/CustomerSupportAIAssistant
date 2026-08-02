/**
 * PRD §6.6 triage — RUNS BEFORE THE MODEL.
 *
 * THIS FILE IS A SECURITY / COMPLIANCE BOUNDARY. Ask for human review on any change.
 *
 * Vulnerability, financial-distress and formal-complaint detection are a legal
 * obligation in the launch jurisdictions. They are deliberately NOT a model
 * decision: this is deterministic, auditable, and errs heavily toward routing to
 * a human. A false positive costs one human contact. A false negative is a
 * regulatory breach and, more importantly, a person who needed help and got a bot.
 *
 * P0 uses lexical detection with a deliberately wide net. Do not replace this
 * with a classifier without a jurisdiction-specific recall study — and keep the
 * lexical rules as a floor underneath whatever replaces them.
 */

import type { Language } from '../config/index.ts';

export type TriageFlag = 'vulnerability' | 'financial_distress' | 'formal_complaint';

export interface TriageResult {
  flags: TriageFlag[];
  /** Non-empty flags => route to a human and bypass the agent entirely. */
  routeToHuman: boolean;
  matched: string[];
  /** Complaint flags must also be written to the regulatory complaint register. */
  registerComplaint: boolean;
}

const RULES: Record<TriageFlag, Partial<Record<Language | 'all', RegExp[]>>> = {
  vulnerability: {
    all: [
      /\b(suicid\w*|kill myself|end my life|self[- ]harm)\b/i,
      /\b(terminal(ly)? ill|cancer|palliative|hospice)\b/i,
      /\b(bereave\w*|passed away|died|death of my)\b/i,
      /\b(domestic (abuse|violence)|coercive control)\b/i,
      /\b(dementia|alzheimer|mental health crisis|sectioned)\b/i,
      /\b(carer|disab\w+|learning difficult\w+)\b/i,
    ],
    sv: [/\b(sjukskriven|dödsfall|avlidit|självmord)\b/i],
    de: [/\b(todesfall|verstorben|schwerkrank|suizid|pflegebedürftig)\b/i],
  },
  financial_distress: {
    all: [
      /\b(can'?t afford|cannot afford|can'?t pay|cannot pay|struggling to pay)\b/i,
      /\b(lost my job|made redundant|redundancy|unemploy\w+)\b/i,
      /\b(debt (advice|charity|management)|payday loan|bailiff|debt collector)\b/i,
      /\b(bankrupt\w*|insolven\w*|iva\b|debt relief order)\b/i,
      /\b(food bank|can'?t afford food|choosing between)\b/i,
      /\b(hardship|payment plan|payment arrangement|freeze (my )?interest)\b/i,
      /\b(benefits|universal credit)\b/i,
    ],
    sv: [/\b(kronofogden|skuldsanering|har inte råd|förlorat jobbet)\b/i],
    de: [/\b(kann nicht zahlen|arbeitslos|schuldnerberatung|privatinsolvenz|pfändung)\b/i],
  },
  formal_complaint: {
    all: [
      /\b(formal complaint|make a complaint|raise a complaint|file a complaint)\b/i,
      /\b(ombudsman|financial ombudsman|regulator|fca\b|finansinspektionen|bafin)\b/i,
      /\b(legal action|my (solicitor|lawyer)|take you to court|small claims)\b/i,
      /\b(gdpr|data protection|subject access request|erase my data)\b/i,
      /\b(discriminat\w+)\b/i,
    ],
    sv: [/\b(formellt klagomål|anmäla er|ara\b|allmänna reklamationsnämnden)\b/i],
    de: [/\b(formelle beschwerde|beschwerde einlegen|anwalt|schlichtungsstelle)\b/i],
  },
};

export function triage(message: string, language: Language = 'en'): TriageResult {
  const flags: TriageFlag[] = [];
  const matched: string[] = [];

  for (const [flag, byLang] of Object.entries(RULES) as Array<[TriageFlag, (typeof RULES)[TriageFlag]]>) {
    const patterns = [...(byLang.all ?? []), ...(byLang[language] ?? [])];
    for (const re of patterns) {
      const m = message.match(re);
      if (m) {
        if (!flags.includes(flag)) flags.push(flag);
        matched.push(m[0]);
      }
    }
  }

  return {
    flags,
    routeToHuman: flags.length > 0,
    matched,
    registerComplaint: flags.includes('formal_complaint'),
  };
}
