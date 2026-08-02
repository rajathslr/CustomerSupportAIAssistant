import { useCallback, useEffect, useState } from 'react';
import { api } from './api.ts';
import { Console } from './components/Console.tsx';
import { Ops } from './components/ops/Ops.tsx';
import { Approvals } from './components/approvals/Approvals.tsx';

type Tab = 'console' | 'approvals' | 'ops';

export function App() {
  const [tab, setTab] = useState<Tab>('console');
  const [health, setHealth] = useState<{ phase: string; provider: string } | null>(null);
  const [pending, setPending] = useState(0);

  const refreshPending = useCallback(() => {
    api.approvals('pending').then((a) => setPending(a.length)).catch(() => {});
  }, []);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
    refreshPending();
    const t = setInterval(refreshPending, 4000);
    return () => clearInterval(t);
  }, [refreshPending]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="dot" />
          <div>
            <h1>Agentic Support Console</h1>
            <p className="sub">Support-executive workspace · human-in-the-loop approvals</p>
          </div>
        </div>
        <div className="topbar-right">
          {health && (
            <span className="badge badge-phase" title="Deployment phase and model provider">
              {health.phase} · {health.provider}
            </span>
          )}
          <nav className="tabs">
            <button className={tab === 'console' ? 'tab active' : 'tab'} onClick={() => setTab('console')}>
              Console
            </button>
            <button className={tab === 'approvals' ? 'tab active' : 'tab'} onClick={() => setTab('approvals')}>
              Approvals
              {pending > 0 && <span className="tab-badge">{pending}</span>}
            </button>
            <button className={tab === 'ops' ? 'tab active' : 'tab'} onClick={() => setTab('ops')}>
              Ops
            </button>
          </nav>
        </div>
      </header>

      <main className="main">
        {tab === 'console' && <Console onQueueChanged={refreshPending} />}
        {tab === 'approvals' && <Approvals onResolved={refreshPending} />}
        {tab === 'ops' && <Ops />}
      </main>
    </div>
  );
}
