import { useEffect, useState } from 'react';
import { api } from '../../api.ts';
import type { CapabilitySnapshot } from '../../types.ts';

export function Capabilities() {
  const [caps, setCaps] = useState<CapabilitySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  function load() {
    api
      .capabilities()
      .then(setCaps)
      .catch((e) => setError(String(e instanceof Error ? e.message : e)));
  }

  useEffect(load, []);

  async function toggle(capability: string, enabled: boolean) {
    setPending(capability);
    setError(null);
    try {
      const next = await api.toggleCapability(capability, enabled);
      setCaps(next);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setPending(null);
    }
  }

  const names = caps ? Object.keys(caps).sort() : [];

  return (
    <section className="card">
      <div className="card-head">
        <h2>Kill switches</h2>
        <p className="muted small">Per-capability. Toggling takes effect immediately — no deploy.</p>
      </div>
      {error && <p className="error-inline">{error}</p>}
      <ul className="cap-list">
        {names.map((name) => {
          const on = caps![name];
          return (
            <li key={name} className="cap-row">
              <code className={on ? 'cap-name' : 'cap-name off'}>{name}</code>
              <button
                className={`switch ${on ? 'on' : 'off'}`}
                disabled={pending === name}
                onClick={() => toggle(name, !on)}
                aria-label={`toggle ${name}`}
              >
                <span className="knob" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
