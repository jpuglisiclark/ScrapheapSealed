import type { Identity } from '../../shared/types.ts';

// Browser storage is a convenience; every read/write tolerates it being unavailable.
function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

export const getIdentity = (poolId: string): Identity | null => read<Record<string, Identity>>('st:identities', {})[poolId] ?? null;
export function setIdentity(poolId: string, id: Identity) {
  write('st:identities', { ...read<Record<string, Identity>>('st:identities', {}), [poolId]: id });
  markOpened(poolId);
}

export const getAllIdentities = () => read<Record<string, Identity>>('st:identities', {});

/** Add decks known to the server (e.g. from another device) without marking their pools as opened here. */
export function mergeIdentities(list: { poolId: string; deckId: string; token: string; playerName: string }[]) {
  const all = getAllIdentities();
  let changed = false;
  for (const d of list) {
    const cur = all[d.poolId];
    if (cur?.deckId === d.deckId && cur.token === d.token) continue;
    all[d.poolId] = { deckId: d.deckId, token: d.token, playerName: d.playerName };
    changed = true;
  }
  if (changed) {
    write('st:identities', all);
    notifyPoolsChanged();
  }
}

/** Fired whenever the set of open pools (or their names/status) may have changed, so the top bar refreshes. */
export const POOLS_CHANGED = 'st:pools-changed';
export const notifyPoolsChanged = () => window.dispatchEvent(new Event(POOLS_CHANGED));

/** Pools this browser has opened (created, followed a link to, or joined), with when each was first opened. */
export const getOpened = () => read<Record<string, number>>('st:opened', {});
export const getClosedTabs = () => read<string[]>('st:closedTabs', []);

/** Remember that this pool was opened; opening it again also brings back a tab that was closed. */
export function markOpened(poolId: string) {
  const opened = getOpened();
  if (!opened[poolId]) write('st:opened', { ...opened, [poolId]: Date.now() });
  const closed = getClosedTabs();
  if (closed.includes(poolId)) write('st:closedTabs', closed.filter((id) => id !== poolId));
  notifyPoolsChanged();
}

/** Submitted decks this browser is editing again: they keep a tab in the top bar until resubmitted. */
export const getEditing = () => read<string[]>('st:editing', []);
export function setEditingFlag(poolId: string, on: boolean) {
  const list = getEditing();
  if (on === list.includes(poolId)) return;
  write('st:editing', on ? [...list, poolId] : list.filter((id) => id !== poolId));
  notifyPoolsChanged();
}

/** Hide a pool's tab from the top bar (the pool itself is untouched). */
export function closeTab(poolId: string) {
  write('st:closedTabs', [...new Set([...getClosedTabs(), poolId])]);
  notifyPoolsChanged();
}

export const getLastName = () => read<string>('st:name', '');
export const setLastName = (n: string) => write('st:name', n);

/** A link that restores a player's identity on another device. */
export const resumeUrl = (poolId: string, id: Identity) =>
  `${location.origin}/p/${poolId}/resume#${encodeURIComponent(JSON.stringify(id))}`;
