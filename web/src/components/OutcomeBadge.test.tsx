import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OutcomeBadge } from './OutcomeBadge.tsx';

describe('OutcomeBadge', () => {
  it('renders an answered outcome with no reason suffix', () => {
    render(<OutcomeBadge outcome={{ kind: 'answered', text: 'ok', sources: [], confidence: 0.9 }} />);
    expect(screen.getByText('answered')).toBeInTheDocument();
  });

  it('renders an escalated outcome with its reason', () => {
    render(
      <OutcomeBadge
        outcome={{ kind: 'escalated', reason: 'triage_financial_distress', text: 'handing off' }}
      />,
    );
    expect(screen.getByText(/escalated: triage_financial_distress/)).toBeInTheDocument();
  });

  it('carries the outcome kind as a class for styling', () => {
    const { container } = render(
      <OutcomeBadge outcome={{ kind: 'blocked', reason: 'unauthenticated', text: 'sign in' }} />,
    );
    expect(container.querySelector('.outcome-blocked')).not.toBeNull();
  });
});
