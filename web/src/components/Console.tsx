import { useState } from 'react';
import { api, SessionExpiredError, type OpenSessionInput } from '../api.ts';
import type { SessionContext, TurnResponse } from '../types.ts';
import { SessionBar } from './SessionBar.tsx';
import { Chat, type ChatEntry } from './Chat.tsx';
import { Inspector } from './Inspector.tsx';
import { TraceView } from './TraceView.tsx';

export function Console({ onQueueChanged }: { onQueueChanged?: () => void }) {
  const [session, setSession] = useState<SessionContext | null>(null);
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [selected, setSelected] = useState<TurnResponse | null>(null);
  const [traceId, setTraceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openSession(input: OpenSessionInput) {
    setError(null);
    try {
      const ctx = await api.openSession(input);
      setSession(ctx);
      setEntries([]);
      setSelected(null);
      setTraceId(null);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  }

  function endSession() {
    setSession(null);
    setEntries([]);
    setSelected(null);
    setTraceId(null);
  }

  async function send(message: string, untrusted?: { source: string; text: string }) {
    if (!session) return;
    setBusy(true);
    setError(null);
    const untrustedContext = untrusted?.text ? [untrusted] : undefined;
    setEntries((e) => [...e, { role: 'customer', text: message }]);
    try {
      const res = await api.turn(session.sessionId, message, untrustedContext);
      setEntries((e) => [...e, { role: 'agent', text: res.outcome.text, response: res }]);
      setSelected(res);
      if (res.outcome.kind === 'pending_approval') onQueueChanged?.();
    } catch (e) {
      if (e instanceof SessionExpiredError) {
        // The server restarted (or the session was erased). Drop the dead session
        // so the Open-session bar returns, and tell the user plainly.
        setSession(null);
        setEntries([]);
        setSelected(null);
        setError('Your session expired (the server was restarted). Please open a new session and try again.');
        return;
      }
      const msg = String(e instanceof Error ? e.message : e);
      setEntries((prev) => [...prev, { role: 'agent', text: `⚠ ${msg}`, error: true }]);
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  function handleApprovalResolved(decision: 'approved' | 'rejected', finalText?: string) {
    // Reflect the executive's decision back in the conversation: an approved reply
    // is what the customer now receives, so it joins the thread as an agent turn.
    if (decision === 'approved' && finalText) {
      setEntries((e) => [...e, { role: 'agent', text: finalText }]);
    }
    onQueueChanged?.();
  }

  return (
    <div className="console">
      <section className="pane pane-chat">
        <SessionBar session={session} onOpen={openSession} onEnd={endSession} error={error} />
        {session && (
          <Chat
            entries={entries}
            busy={busy}
            authenticated={session.authenticated}
            onSend={send}
            onSelect={(r) => {
              setSelected(r);
              setTraceId(null);
            }}
            onApprovalResolved={handleApprovalResolved}
          />
        )}
      </section>

      <section className="pane pane-inspect">
        {traceId ? (
          <TraceView traceId={traceId} onBack={() => setTraceId(null)} />
        ) : (
          <Inspector response={selected} onOpenTrace={(id) => setTraceId(id)} />
        )}
      </section>
    </div>
  );
}
