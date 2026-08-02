import { useEffect, useState } from 'react';
import { api } from '../../api.ts';
import type { PlaceholdersResponse } from '../../types.ts';

export function Placeholders() {
  const [data, setData] = useState<PlaceholdersResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .placeholders()
      .then(setData)
      .catch((e) => setError(String(e instanceof Error ? e.message : e)));
  }, []);

  return (
    <section className="card">
      <div className="card-head">
        <h2>Unsigned-off numbers</h2>
        <p className="muted small">
          Placeholder defaults, each with an owner. Must be resolved before the PRD is approved.
        </p>
      </div>
      {error && <p className="error-inline">{error}</p>}
      {data && (
        <ul className="placeholders">
          {data.placeholders.map((p) => (
            <li key={p.key}>
              <div className="ph-head">
                <code>{p.key}</code>
                <span className="badge badge-muted">{p.owner}</span>
              </div>
              <p className="muted small">{p.note}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
