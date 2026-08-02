import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { Span } from '../types.ts';

export function TraceView({ traceId, onBack }: { traceId: string; onBack: () => void }) {
  const [spans, setSpans] = useState<Span[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .trace(traceId)
      .then((s) => live && setSpans(s))
      .catch((e) => live && setError(String(e instanceof Error ? e.message : e)));
    return () => {
      live = false;
    };
  }, [traceId]);

  return (
    <div className="inspector traceview">
      <div className="inspector-head">
        <h2>Trace</h2>
        <button className="link" onClick={onBack}>
          ← back
        </button>
      </div>
      <p className="muted small mono">{traceId}</p>

      {error && <p className="error-inline">{error}</p>}
      {!spans && !error && <p className="muted">Loading…</p>}
      {spans && spans.length === 0 && <p className="muted">No spans recorded.</p>}

      {spans && spans.length > 0 && (
        <ul className="spans">
          {spans.map((s) => (
            <li key={s.id} className={`span span-${s.kind}${s.error ? ' span-err' : ''}`}>
              <span className="span-kind">{s.kind}</span>
              <span className="span-name">{s.name}</span>
              <span className="span-dur">{s.durationMs}ms</span>
              {s.error && <span className="span-error">{s.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
