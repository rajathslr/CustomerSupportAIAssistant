import type { ToolCallRecord, TurnResponse } from '../types.ts';
import { OutcomeBadge } from './OutcomeBadge.tsx';
import { Handoff } from './Handoff.tsx';

function ToolCall({ call }: { call: ToolCallRecord }) {
  const ok = call.result.ok;
  const err = call.result.error;
  const input = JSON.stringify(call.input ?? {});
  return (
    <li className={ok ? 'toolcall ok' : 'toolcall refused'}>
      <div className="toolcall-head">
        <code className="tool-name">{call.tool}</code>
        <span className={ok ? 'badge badge-ok' : 'badge badge-refused'}>{ok ? 'ok' : 'REFUSED'}</span>
      </div>
      <code className="tool-input">{input}</code>
      {!ok && err && (
        <p className="tool-error">
          {err.kind}: {err.message}
        </p>
      )}
    </li>
  );
}

export function Inspector({
  response,
  onOpenTrace,
}: {
  response: TurnResponse | null;
  onOpenTrace: (traceId: string) => void;
}) {
  if (!response) {
    return (
      <div className="inspector empty-inspector">
        <h2>Inspector</h2>
        <p className="muted">
          Send a message, or click <em>inspect</em> on any agent reply, to see the tool calls,
          outcome, cost, and — on escalation — the full handoff payload.
        </p>
      </div>
    );
  }

  const { outcome, toolCalls, handoff, costUsd, latencyMs, capabilitiesUsed, traceId } = response;

  return (
    <div className="inspector">
      <div className="inspector-head">
        <h2>Inspector</h2>
        <OutcomeBadge outcome={outcome} />
      </div>

      <dl className="stats">
        <div>
          <dt>latency</dt>
          <dd>{latencyMs} ms</dd>
        </div>
        <div>
          <dt>cost</dt>
          <dd>${costUsd.toFixed(4)}</dd>
        </div>
        <div>
          <dt>tool calls</dt>
          <dd>{toolCalls.length}</dd>
        </div>
      </dl>

      <div className="reply-text">{outcome.text}</div>

      <section className="inspect-section">
        <h3>Tool calls</h3>
        {toolCalls.length === 0 ? (
          <p className="muted small">No tools called — triage or guardrail routed before planning.</p>
        ) : (
          <ul className="toolcalls">
            {toolCalls.map((c) => (
              <ToolCall key={c.id} call={c} />
            ))}
          </ul>
        )}
      </section>

      {capabilitiesUsed.length > 0 && (
        <section className="inspect-section">
          <h3>Capabilities used</h3>
          <div className="caps">
            {capabilitiesUsed.map((c) => (
              <span key={c} className="badge badge-muted">
                {c}
              </span>
            ))}
          </div>
        </section>
      )}

      {handoff && <Handoff handoff={handoff} />}

      <button className="link trace-link" onClick={() => onOpenTrace(traceId)}>
        view trace {traceId.slice(0, 8)} →
      </button>
    </div>
  );
}
