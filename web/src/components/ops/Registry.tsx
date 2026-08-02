import { useEffect, useState } from 'react';
import { api } from '../../api.ts';
import type { ActionSummary } from '../../types.ts';

export function Registry() {
  const [actions, setActions] = useState<ActionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .actions()
      .then(setActions)
      .catch((e) => setError(String(e instanceof Error ? e.message : e)));
  }, []);

  return (
    <section className="card">
      <div className="card-head">
        <h2>Action registry</h2>
        <p className="muted small">
          Every write action, its risk tier, value ceiling, and rollback path. None executable in P0.
        </p>
      </div>
      {error && <p className="error-inline">{error}</p>}
      {actions && (
        <table className="registry">
          <thead>
            <tr>
              <th>tier</th>
              <th>action</th>
              <th>ceiling</th>
              <th>rollback</th>
            </tr>
          </thead>
          <tbody>
            {actions.map((a) => (
              <tr key={a.name}>
                <td>
                  <span className={`badge tier tier-${a.tier}`}>{a.tier}</span>
                </td>
                <td>
                  <code>{a.name}</code>
                </td>
                <td className="mono">{a.valueCeiling ?? '—'}</td>
                <td className="mono rollback" title={a.rollback.kind}>
                  {a.rollback.ref}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
