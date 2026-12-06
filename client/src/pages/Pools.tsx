import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.ts';
import { POOLS_CHANGED, getIdentity, notifyPoolsChanged } from '../identity.ts';
import { poolTitle, type PoolListItem } from '../../../shared/types.ts';
import { ResultsPanel } from './Results.tsx';
import { useMe } from '../me.tsx';
import { useConfirm } from '../components/ConfirmDialog.tsx';

interface MyPool {
  pool: PoolListItem;
  title: string;
  /** Whether this player has a deck in the pool, and whether it's submitted. */
  mine: boolean;
  mySubmitted: boolean;
  isCreator: boolean;
  submitted: number;
}

const dayKey = (iso: string) => new Date(iso).toDateString();
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Every pool, newest first, marking the ones this player has a deck in. */
function listPools(all: PoolListItem[]): MyPool[] {
  return all
    .map((p) => {
      const me = getIdentity(p.id);
      const mine = me ? p.players.find((x) => x.deckId === me.deckId) : undefined;
      return {
        pool: p,
        title: poolTitle(p),
        mine: !!mine,
        mySubmitted: !!mine?.submitted,
        isCreator: !!me && p.creatorDeckId === me.deckId,
        submitted: p.players.filter((x) => x.inResults).length,
      };
    })
    .sort((a, b) => b.pool.createdAt.localeCompare(a.pool.createdAt));
}

/**
 * Past Pools: the pools you're in down the left (grouped by day, searchable),
 * and the selected pool's results on the right.
 */
export default function Pools() {
  const { poolId } = useParams();
  const nav = useNavigate();
  const { me } = useMe();
  const isAdmin = !!me?.isAdmin;
  const [dialog, confirmInApp] = useConfirm();
  const [wiping, setWiping] = useState(false);

  /** Site owner only: delete every pool, after confirming. */
  async function deleteAll() {
    const n = pools?.length ?? 0;
    const ok = await confirmInApp({
      title: 'Delete all pools?',
      message: `All ${n} ${n === 1 ? 'pool' : 'pools'} and every deck in them will be deleted for everyone. Players’ accounts and names are kept. This can’t be undone.`,
      confirmLabel: `Delete ${n} ${n === 1 ? 'pool' : 'pools'}`,
      danger: true,
    });
    if (!ok) return;
    setWiping(true);
    try {
      await api.deleteAllPools();
      notifyPoolsChanged();
      nav('/pools', { replace: true });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setWiping(false);
    }
  }
  const [pools, setPools] = useState<MyPool[] | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const load = () =>
      api
        .pools()
        .then((all) => setPools(listPools(all)))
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

  // Opening the page without a pool picked shows your most recent one (or the newest pool).
  const selected = poolId ?? (pools?.find((p) => p.mine) ?? pools?.[0])?.pool.id;
  const selectedEntry = pools?.find((p) => p.pool.id === selected);

  return (
    <main className="pools-page">
      {dialog}
      <aside className="pool-list" aria-label="All pools">
        <div className="pool-list-head">
          <div className="pool-list-title">
            <h2>
              All pools <span className="muted">{pools?.length ?? ''}</span>
            </h2>
            {isAdmin && !!pools?.length && (
              <button type="button" className="btn small danger" onClick={deleteAll} disabled={wiping}>
                {wiping ? 'Deleting…' : 'Delete all'}
              </button>
            )}
          </div>
          <input type="search" placeholder="Search pools and players" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search pools and players" />
        </div>
        {error && <div className="error">{error}</div>}
        {!pools && !error && <p className="muted pool-list-note">Loading…</p>}
        {pools && pools.length === 0 && (
          <p className="muted pool-list-note">
            No pools yet. <Link to="/">Open the first one</Link>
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
                  <Link
                    to={`/pools/${p.pool.id}`}
                    className={`pool-item ${p.pool.id === selected ? 'on' : ''} ${p.mine ? 'mine' : ''}`}
                    aria-current={p.pool.id === selected ? 'page' : undefined}
                  >
                    <span className="pool-item-main">
                      <span className="pool-item-title">{p.title}</span>
                      <span className="pool-item-sub">
                        {p.pool.players.filter((x) => x.inResults).map((x) => x.playerName).join(', ') || p.pool.createdBy} · {timeLabel(p.pool.createdAt)}
                      </span>
                    </span>
                    <span className="pool-item-side">
                      {p.mine && !p.mySubmitted ? (
                        <span className="pill">Building</span>
                      ) : !p.mine ? (
                        <span className="pill ghost" title="You’re not in this pool">Join</span>
                      ) : (
                        <span title={`${p.submitted} ${p.submitted === 1 ? 'deck' : 'decks'} submitted`}>
                          <b>{p.submitted}</b>
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </aside>
      <section className="pool-detail">
        {selected ? (
          <ResultsPanel
            key={selected}
            poolId={selected}
            title={selectedEntry?.title}
            isCreator={selectedEntry?.isCreator || isAdmin}
            deckCount={selectedEntry?.pool.players.length}
            onDeleted={() => nav('/pools', { replace: true })}
          />
        ) : (
          pools && <p className="muted">Pick a pool on the left.</p>
        )}
      </section>
    </main>
  );
}
