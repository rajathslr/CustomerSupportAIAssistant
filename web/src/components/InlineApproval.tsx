import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { ApprovalItem } from '../types.ts';

const money = (input: Record<string, unknown>): string => {
  const amt = input.amount;
  const ccy = input.currency;
  return typeof amt === 'number' && typeof ccy === 'string' ? `${(amt / 100).toFixed(2)} ${ccy}` : '';
};

/**
 * The approve/edit/reject controls, surfaced inline on a parked message in the
 * Console so a support executive can resolve it without switching to the
 * Approvals tab. Shares the backend routes (and semantics) with ApprovalCard.
 */
export function InlineApproval({
  approvalId,
  onResolved,
}: {
  approvalId: string;
  /** Fires after a decision: finalText is the released reply on approve, undefined on reject. */
  onResolved: (decision: 'approved' | 'rejected', finalText?: string) => void;
}) {
  const [item, setItem] = useState<ApprovalItem | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .approval(approvalId)
      .then((it) => {
        if (!live) return;
        setItem(it);
        setDraft(it.draft);
        if (it.status !== 'pending') setDone(`Already ${it.status}.`);
      })
      .catch((e) => live && setError(String(e instanceof Error ? e.message : e)));
    return () => {
      live = false;
    };
  }, [approvalId]);

  if (done) return <p className="inline-approval-done">✓ {done}</p>;
  if (error && !item) return <p className="error-inline">{error}</p>;
  if (!item) return <p className="muted small">loading approval…</p>;

  const edited = draft !== item.draft;

  async function approve() {
    if (!item) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.approve(item.id, edited ? { response: draft } : {});
      const ex = res.executions?.[0];
      setDone(ex ? `Executed ${ex.action} (${ex.tier}) — ${ex.effect}` : 'Reply sent to the customer.');
      onResolved('approved', res.finalResponse ?? draft);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!item) return;
    setBusy(true);
    setError(null);
    try {
      await api.reject(item.id, {});
      setDone('Rejected — nothing sent to the customer.');
      onResolved('rejected');
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`inline-approval rq-border-${item.requires}`}>
      <div className="ia-head">
        <span className={`badge requires-badge rq-${item.requires}`}>{item.requires}</span>
        <span className="ia-reason">{item.reason}</span>
        {item.confidence !== undefined && (
          <span className="muted small">confidence {item.confidence.toFixed(2)}</span>
        )}
      </div>

      {item.proposedActions.length > 0 && (
        <div className="ac-actions">
          <span className="ac-label">proposed action</span>
          {item.proposedActions.map((p, i) => (
            <div key={i} className="ac-action">
              <code>{p.action}</code>
              {money(p.input) && <strong className="ac-amount">{money(p.input)}</strong>}
              <span className={`badge tier tier-${p.tier}`}>{p.tier}</span>
              <span className={p.gateAllowed ? 'badge badge-ok' : 'badge badge-warn'}>
                {p.gateAllowed ? 'gate ok' : `needs approval: ${p.gateReason}`}
              </span>
            </div>
          ))}
        </div>
      )}

      <span className="ac-label">
        reply to customer {edited && <em className="edited">· edited</em>}
      </span>
      <textarea
        className="ia-draft"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={3}
        disabled={busy}
      />

      {error && <p className="error-inline">{error}</p>}

      <div className="ia-buttons">
        <button className="btn btn-primary" disabled={busy} onClick={approve}>
          {item.requires === 'action'
            ? 'Approve & execute'
            : edited
              ? 'Approve edited reply'
              : 'Approve & send'}
        </button>
        <button className="btn btn-danger" disabled={busy} onClick={reject}>
          Reject
        </button>
      </div>
    </div>
  );
}
