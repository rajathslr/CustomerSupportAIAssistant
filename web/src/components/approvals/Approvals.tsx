import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.ts';
import type { ApprovalItem } from '../../types.ts';
import { ApprovalCard } from './ApprovalCard.tsx';

type Filter = 'pending' | 'approved' | 'rejected';

export function Approvals({ onResolved }: { onResolved?: () => void }) {
  const [filter, setFilter] = useState<Filter>('pending');
  const [items, setItems] = useState<ApprovalItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .approvals(filter)
      .then(setItems)
      .catch((e) => setError(String(e instanceof Error ? e.message : e)));
  }, [filter]);

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  function afterDecision() {
    load();
    onResolved?.();
  }

  return (
    <div className="approvals">
      <div className="approvals-head">
        <h2>Approval queue</h2>
        <div className="seg">
          {(['pending', 'approved', 'rejected'] as Filter[]).map((f) => (
            <button key={f} className={filter === f ? 'seg-btn on' : 'seg-btn'} onClick={() => setFilter(f)}>
              {f}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="error-inline">{error}</p>}

      {items.length === 0 ? (
        <div className="empty-queue">
          <p className="empty-title">Nothing {filter}</p>
          <p className="muted">
            {filter === 'pending'
              ? 'When a supervised conversation proposes a refund, hits low confidence, or escalates, it lands here for your decision.'
              : `No ${filter} items yet.`}
          </p>
        </div>
      ) : (
        <div className="approval-list">
          {items.map((item) => (
            <ApprovalCard key={item.id} item={item} onDecision={afterDecision} />
          ))}
        </div>
      )}
    </div>
  );
}
