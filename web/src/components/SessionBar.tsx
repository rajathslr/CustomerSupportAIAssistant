import { useEffect, useState } from 'react';
import { api, type OpenSessionInput } from '../api.ts';
import type { Jurisdiction, SeededCustomer, SessionContext } from '../types.ts';

export function SessionBar({
  session,
  onOpen,
  onEnd,
  error,
}: {
  session: SessionContext | null;
  onOpen: (input: OpenSessionInput) => void;
  onEnd: () => void;
  error: string | null;
}) {
  const [customers, setCustomers] = useState<SeededCustomer[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [supervised, setSupervised] = useState(true);

  useEffect(() => {
    api
      .customers()
      .then((cs) => {
        setCustomers(cs);
        if (cs.length && !customerId) setCustomerId(cs[0]!.id);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (session) {
    return (
      <div className="sessionbar open">
        <div className="session-meta">
          <span className={session.authenticated ? 'badge badge-ok' : 'badge badge-muted'}>
            {session.authenticated ? `auth · ${session.customerId}` : 'unauthenticated'}
          </span>
          {session.supervised && <span className="badge badge-warn">supervised</span>}
          <span className="badge badge-muted">{session.jurisdiction}</span>
          <span className="session-id" title={session.sessionId}>
            session {session.sessionId.slice(0, 8)}
          </span>
        </div>
        <button className="btn btn-ghost" onClick={onEnd}>
          End session
        </button>
      </div>
    );
  }

  const chosen = customers.find((c) => c.id === customerId);

  return (
    <div className="sessionbar">
      <div className="field field-grow">
        <label>Customer</label>
        <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
          {customers.length === 0 && <option value="">(loading…)</option>}
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} — {c.jurisdiction} · {c.loyaltyTier}
            </option>
          ))}
        </select>
      </div>
      <div className="field field-check">
        <label title="Route risk items (writes, low-confidence, escalations) to the approval queue">
          <input type="checkbox" checked={supervised} onChange={(e) => setSupervised(e.target.checked)} />
          Supervised
        </label>
      </div>
      <button
        className="btn btn-primary"
        disabled={!customerId}
        onClick={() =>
          onOpen({
            customerId,
            jurisdiction: (chosen?.jurisdiction ?? 'GB') as Jurisdiction,
            supervised,
          })
        }
      >
        Open session
      </button>
      {error && <p className="error-inline">{error}</p>}
    </div>
  );
}
