import { useState } from 'react';
import { api } from '../../api.ts';
import type { ApprovalItem } from '../../types.ts';

const money = (input: Record<string, unknown>): string => {
  const amt = input.amount;
  const ccy = input.currency;
  return typeof amt === 'number' && typeof ccy === 'string' ? `${(amt / 100).toFixed(2)} ${ccy}` : '';
};

export function ApprovalCard({ item, onDecision }: { item: ApprovalItem; onDecision: () => void }) {
  const [draft, setDraft] = useState(item.draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const decided = item.status !== 'pending';
  const edited = draft !== item.draft;

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.approve(item.id, edited ? { response: draft } : {});
      const ex = res.executions?.[0];
      setResult(ex ? `Executed ${ex.action} (${ex.tier}) — ${ex.effect}` : 'Response released to the customer.');
      onDecision();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    setBusy(true);
    setError(null);
    try {
      await api.reject(item.id, {});
      onDecision();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`approval-card requires-${item.requires} status-${item.status}`}>
      <div className="ac-head">
        <div className="ac-title">
          <span className={`badge requires-badge rq-${item.requires}`}>{item.requires}</span>
          <span className="ac-customer">{item.customerName ?? item.customerId}</span>
          <span className="badge badge-muted">{item.jurisdiction}</span>
        </div>
        <span className={`badge status-badge st-${item.status}`}>{item.status}</span>
      </div>

      <p className="ac-reason">{item.reason}</p>

      <div className="ac-msg">
        <span className="ac-label">customer</span>
        <p>“{item.customerMessage}”</p>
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

      <div className="ac-draft">
        <span className="ac-label">
          reply to customer {edited && !decided && <em className="edited">· edited</em>}
        </span>
        {decided ? (
          <p className="ac-final">{item.finalResponse ?? item.draft}</p>
        ) : (
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} />
        )}
      </div>

      {item.confidence !== undefined && (
        <p className="muted small">agent confidence {item.confidence.toFixed(2)}</p>
      )}

      {error && <p className="error-inline">{error}</p>}
      {result && <p className="ac-result">✓ {result}</p>}

      {!decided && !result && (
        <div className="ac-buttons">
          <button className="btn btn-primary" disabled={busy} onClick={approve}>
            {item.requires === 'action' ? 'Approve & execute' : edited ? 'Approve edited reply' : 'Approve'}
          </button>
          <button className="btn btn-danger" disabled={busy} onClick={reject}>
            Reject
          </button>
        </div>
      )}

      {decided && (
        <p className="muted small">
          {item.status} by {item.decidedBy} · {item.executions?.length ? `${item.executions.length} execution(s)` : 'no execution'}
        </p>
      )}
    </div>
  );
}
