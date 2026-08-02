import type { HandoffPayload } from '../types.ts';

export function Handoff({ handoff }: { handoff: HandoffPayload }) {
  const h = handoff.workingHypothesis;
  return (
    <section className="inspect-section handoff">
      <div className="handoff-head">
        <h3>Human handoff</h3>
        <span className={`badge priority-${handoff.priority}`}>{handoff.priority}</span>
      </div>

      <dl className="kv">
        <dt>reason</dt>
        <dd>{handoff.reason}</dd>
        <dt>queue position</dt>
        <dd>{handoff.queuePosition}</dd>
        {handoff.triageFlags.length > 0 && (
          <>
            <dt>triage flags</dt>
            <dd>
              {handoff.triageFlags.map((f) => (
                <span key={f} className="badge badge-warn">
                  {f}
                </span>
              ))}
            </dd>
          </>
        )}
      </dl>

      <div className="hypothesis">
        <p className="hypo-summary">{h.summary}</p>
        {h.evidence.length > 0 && (
          <div className="hypo-block">
            <span className="hypo-label">evidence</span>
            <ul>
              {h.evidence.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="hypo-block">
          <span className="hypo-label">proposed next step</span>
          <p>{h.proposedNextStep}</p>
        </div>
        {h.unresolved.length > 0 && (
          <div className="hypo-block">
            <span className="hypo-label">unresolved</span>
            <ul>
              {h.unresolved.map((u, i) => (
                <li key={i}>{u}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {handoff.policySourcesConsulted.length > 0 && (
        <p className="muted small">
          policy consulted: {handoff.policySourcesConsulted.join(', ')}
        </p>
      )}
    </section>
  );
}
