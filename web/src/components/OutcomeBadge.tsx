import type { TurnOutcome } from '../types.ts';

const LABELS: Record<TurnOutcome['kind'], string> = {
  answered: 'answered',
  escalated: 'escalated',
  blocked: 'blocked',
  pending_approval: 'awaiting approval',
};

export function OutcomeBadge({ outcome }: { outcome: TurnOutcome }) {
  const detail =
    outcome.kind === 'escalated' || outcome.kind === 'blocked'
      ? `: ${outcome.reason}`
      : outcome.kind === 'pending_approval'
        ? `: ${outcome.requires}`
        : '';
  return (
    <span className={`badge outcome outcome-${outcome.kind}`} title={outcome.kind + detail}>
      {LABELS[outcome.kind]}
      {detail}
    </span>
  );
}
