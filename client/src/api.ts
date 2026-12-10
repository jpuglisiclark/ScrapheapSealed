import type { Basics, BoosterType, Deck, Layout, PoolListItem, PoolWithDecks, SavedBuild, SetInfo, DeckComment } from '../../shared/types.ts';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['X-Deck-Token'] = token;
  const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export interface DeckUpdate {
  main?: string[];
  basics?: Basics;
  notes?: string;
  layout?: Layout;
  rating?: number;
  playerName?: string;
  submitted?: boolean;
  builds?: SavedBuild[];
}

export interface Me {
  authEnabled: boolean;
  email?: string;
  displayName?: string | null;
  /** When no name is chosen yet: the name on their latest deck, to prefill. */
  suggestedName?: string | null;
  decks?: { poolId: string; deckId: string; token: string; playerName: string }[];
  /** Site owner (ADMIN_EMAILS): may delete any pool, or all of them. */
  isAdmin?: boolean;
}

export type OpenableSet = SetInfo & { boosterType: BoosterType };

export const api = {
  /** Who's signed in (if sign-in is on), attaching decks this browser holds; returns all their decks. */
  syncMe: (identities: { deckId: string; token: string }[]) => call<Me>('POST', '/me/sync', { identities }),
  setDisplayName: (displayName: string) => call<Me>('PUT', '/me', { displayName }),
  /** The default set and every set pools can be opened from (newest first). */
  config: () => call<{ set: OpenableSet; sets: OpenableSet[] }>('GET', '/config'),
  pools: () => call<PoolListItem[]>('GET', '/pools'),
  createPool: (b: { packCount: number; createdBy: string; setCode?: string }) => call<{ id: string }>('POST', '/pools', b),
  /** Import a pool pasted from MTG Arena / MTGO; the importer's deck is created (and pre-built if a deck was included). */
  importPool: (b: { text: string; createdBy: string }) =>
    call<{ id: string; deck: { deckId: string; token: string; playerName: string }; cardCount: number; deckBuilt: boolean }>('POST', '/pools/import', b),
  pool: (id: string) => call<PoolWithDecks>('GET', `/pools/${id}`),
  renamePool: (id: string, name: string, token: string) => call<PoolWithDecks>('PUT', `/pools/${id}`, { name }, token),
  join: (poolId: string, playerName: string) =>
    call<{ deckId: string; token: string; playerName: string }>('POST', `/pools/${poolId}/decks`, { playerName }),
  deck: (deckId: string, token: string) => call<Deck>('GET', `/decks/${deckId}`, undefined, token),
  saveDeck: (deckId: string, token: string, update: DeckUpdate) => call<Deck>('PUT', `/decks/${deckId}`, update, token),
  /** Fire-and-forget save that still completes while the page is closing or reloading. */
  saveDeckOnExit: (deckId: string, token: string, update: DeckUpdate) => {
    fetch(`/api/decks/${deckId}`, {
      method: 'PUT',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', 'X-Deck-Token': token },
      body: JSON.stringify(update),
    }).catch(() => {});
  },
  deletePool: (poolId: string, token?: string) => call<void>('DELETE', `/pools/${poolId}`, undefined, token),
  deleteAllPools: () => call<{ deleted: number }>('DELETE', '/pools'),
  results: (poolId: string, token: string) =>
    call<{ pool: PoolWithDecks; decks: Deck[]; comments: DeckComment[] }>('GET', `/pools/${poolId}/results`, undefined, token),
  comments: (poolId: string, token: string) => call<DeckComment[]>('GET', `/pools/${poolId}/comments`, undefined, token),
  addComment: (poolId: string, token: string, deckId: string, text: string) =>
    call<DeckComment>('POST', `/pools/${poolId}/comments`, { deckId, text }, token),
  deleteComment: (commentId: string, token: string) => call<void>('DELETE', `/comments/${commentId}`, undefined, token),
};
