import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.ts';
import { POOLS_CHANGED, getIdentity } from '../identity.ts';
import { poolTitle, type PoolListItem } from '../../../shared/types.ts';
import { ResultsPanel } from './Results.tsx';

interface MyPool {
  pool: PoolListItem;
  title: string;
  mySubmitted: boolean;
  submitted: number;
}

const dayKey = (iso: string) => new Date(iso).toDateString();
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Pools this player has a deck in, newest first. */
function myPools(all: PoolListItem[]): MyPool[] {
  const out: MyPool[] = [];
  for (const p of all) {
    const me = getIdentity(p.id);
    const mine = me && p.players.find((x) => x.deckId === me.deckId);
    if (!mine) continue;
    out.push({ pool: p, title: poolTitle(p), mySubmitted: mine.submitted, submitted: p.players.filter((x) => x.submitted).length });
  }
  return out.sort((a, b) => b.pool.createdAt.localeCompare(a.pool.createdAt));
}

/**
 * Past Pools: the pools you're in down the left (grouped by day, searchable),
 * and the selected pool's results on the right.
 */
export default function Pools() {
  const { poolId } = useParams();
  const [pools, setPools] = useState<MyPool[] | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const load = () =>
      api
        .pools()
        .then((all) => setPools(myPools(all)))
        .catch((e) => setError(e.message));
    load();
    window.addEventListener(POOLS_CHANGED, load);
    return () => window.removeEventListener(POOLS_CHANGED, load);
  }, []);

  const q = search.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (pools ?? []).filter(
        (p) => !q || `${p.title} ${p.pool.setName} ${p.pool.players.map((x) => x.playerName).join(' ')}`.toLowerCase().includes(q),
      ),
    [pools, q],
  );
  const days = useMemo(() => {
    const groups: { key: string; label: string; items: MyPool[] }[] = [];
    for (const p of shown) {
      const key = dayKey(p.pool.createdAt);
      const last = groups[groups.length - 1];
      if (last?.key === key) last.items.push(p);
      else groups.push({ key, label: dayLabel(p.pool.createdAt), items: [p] });
    }
    return groups;
  }, [shown]);

  // Opening the page without a pool picked shows the most recent one.
  const selected = poolId ?? pools?.[0]?.pool.id;

  return (
    <main className="pools-page">
      <aside className="pool-list" aria-label="Your pools">
        <div className="pool-list-head">
          <h2>
            Your pools <span className="muted">{pools?.length ?? ''}</span>
          </h2>
          <input type="search" placeholder="Search pools and players" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search pools and players" />
        </div>
        {error && <div className="error">{error}</div>}
        {!pools && !error && <p className="muted pool-list-note">Loading…</p>}
        {pools && pools.length === 0 && (
          <p className="muted pool-list-note">
            Pools you open or join will show up here. <Link to="/">Open a pool</Link>
          </p>
        )}
        {pools && pools.length > 0 && shown.length === 0 && <p className="muted pool-list-note">No pools match “{search}”.</p>}
        {days.map((d) => (
          <section key={d.key} className="pool-day">
            <div className="pool-day-head">
              <span>{d.label}</span>
              <span>{d.items.length}</span>
            </div>
            <ul>
              {d.items.map((p) => (
                <li key={p.pool.id}>
                  <Link to={`/pools/${p.pool.id}`} className={`pool-item ${p.pool.id === selected ? 'on' : ''}`} aria-current={p.pool.id === selected ? 'page' : undefined}>
                    <span className="pool-item-main">
                      <span className="pool-item-title">{p.title}</span>
                      <span className="pool-item-sub">
                        {p.pool.players.map((x) => x.playerName).join(', ')} · {timeLabel(p.pool.createdAt)}
                      </span>
                    </span>
                    <span className="pool-item-side">
                      {p.mySubmitted ? (
                        <span title={`${p.submitted} of ${p.pool.players.length} decks submitted`}>
                          <b>{p.submitted}</b>/{p.pool.players.length}
                        </span>
                      ) : (
                        <span className="pill">Building</span>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </aside>
      <section className="pool-detail">{selected ? <ResultsPanel key={selected} poolId={selected} /> : pools && <p className="muted">Pick a pool on the left.</p>}</section>
    </main>
  );
}
