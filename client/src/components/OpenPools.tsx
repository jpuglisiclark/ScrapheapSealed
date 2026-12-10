import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api.ts';
import { POOLS_CHANGED, closeTab, getClosedTabs, getEditing, getIdentity, getOpened } from '../identity.ts';
import { poolTitle, type PoolListItem } from '../../../shared/types.ts';

interface OpenPool {
  id: string;
  title: string;
  /** Joined pools go to the builder; pools only visited via a link go to the join page. */
  to: string;
  openedAt: number;
}

/**
 * Pools this browser has open and hasn't submitted a deck for yet, or is editing a submitted
 * deck in. Once a deck is (re)submitted the pool drops out of here and lives only in Past Pools.
 */
function openPools(all: PoolListItem[], pathname: string): OpenPool[] {
  const opened = getOpened();
  const closed = new Set(getClosedTabs());
  const editing = new Set(getEditing());
  const out: OpenPool[] = [];
  for (const p of all) {
    if (closed.has(p.id)) continue;
    const me = getIdentity(p.id);
    const myDeck = me && p.players.find((x) => x.deckId === me.deckId);
    if (myDeck) {
      // A submitted deck keeps its tab while it has unsubmitted changes, or while it's being
      // edited right now (the flag alone could be stale after a reload, so the route must match).
      const editingNow = editing.has(p.id) && pathname.startsWith(`/p/${p.id}/build`);
      if (!myDeck.submitted || myDeck.editing || editingNow) out.push({ id: p.id, title: poolTitle(p), to: `/p/${p.id}/build`, openedAt: opened[p.id] ?? Date.parse(p.createdAt) });
    } else if (opened[p.id]) {
      out.push({ id: p.id, title: poolTitle(p), to: `/p/${p.id}`, openedAt: opened[p.id] });
    }
  }
  // Oldest first, so tabs stay in the order they were opened.
  return out.sort((a, b) => a.openedAt - b.openedAt);
}

export function OpenPoolTabs() {
  const { pathname, search } = useLocation();
  const [pools, setPools] = useState<OpenPool[]>([]);

  useEffect(() => {
    let live = true;
    const load = () =>
      api
        .pools()
        .then((all) => live && setPools(openPools(all, pathname)))
        .catch(() => {});
    load();
    window.addEventListener(POOLS_CHANGED, load);
    return () => {
      live = false;
      window.removeEventListener(POOLS_CHANGED, load);
    };
  }, [pathname, search]);

  if (pools.length === 0) return null;
  return (
    <div className="open-pools" role="list" aria-label="Pools you're building">
      {pools.map((p) => {
        const current = pathname === p.to || pathname.startsWith(`/p/${p.id}/`) || pathname === `/p/${p.id}`;
        return (
          <span key={p.id} role="listitem" className={`open-pool ${current ? 'on' : ''}`}>
            <Link to={p.to} title={p.title} aria-current={current ? 'page' : undefined}>
              {p.title}
            </Link>
            <button
              type="button"
              className="open-pool-close"
              aria-label={`Hide ${p.title} from the top bar`}
              title="Hide from the top bar (it stays in Past Pools)"
              onClick={() => closeTab(p.id)}
            >
              ×
            </button>
          </span>
        );
      })}
    </div>
  );
}
