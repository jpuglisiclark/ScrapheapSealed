export type Color = 'W' | 'U' | 'B' | 'R' | 'G';
export const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];
export const COLOR_NAMES: Record<Color, string> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
};

export type Rarity = 'common' | 'uncommon' | 'rare' | 'mythic' | 'special' | 'bonus';

/** A card as it exists in a set (before being opened into a pool). */
export interface CardTemplate {
  scryfallId: string;
  name: string;
  manaCost: string;
  cmc: number;
  colors: Color[];
  colorIdentity: Color[];
  typeLine: string;
  rarity: Rarity;
  oracleText: string;
  power?: string;
  toughness?: string;
  producedMana: string[];
  image: string | null;
  imageBack: string | null;
  collectorNumber: string;
}

/** A physical card in an opened pool. `uid` is unique within the pool. */
export interface PoolCard extends CardTemplate {
  uid: string;
  foil: boolean;
  pack: number;
}

/** How a pool was made: opened from booster packs, or imported from MTG Arena/MTGO. */
export type BoosterType = 'play' | 'draft' | 'imported';

export interface SetInfo {
  code: string;
  name: string;
  releasedAt: string;
  setType: string;
  iconSvg: string;
}

export interface DeckSummary {
  id: string;
  playerName: string;
  mainCount: number;
  /** Set while the deck is submitted; cleared while the player edits it again. */
  submittedAt: string | null;
  /** Has been submitted at least once, so (the last submitted version) shows in the results. */
  inResults: boolean;
  updatedAt: string;
}

export type BasicLands = Partial<Record<Color, CardTemplate>>;

export interface Pool {
  id: string;
  setCode: string;
  setName: string;
  boosterType: BoosterType;
  packCount: number;
  createdBy: string;
  createdAt: string;
  cards: PoolCard[];
  /** Basic land printings used to show basics as cards. */
  basicLands: BasicLands;
  /** Name the creator gave the pool; null until they name it ("Untitled Pool"). */
  name: string | null;
  /** The creator's deck: only its owner can rename the pool. */
  creatorDeckId: string | null;
}

export interface PoolWithDecks extends Pool {
  decks: DeckSummary[];
}

export type Basics = Record<Color, number>;
export const emptyBasics = (): Basics => ({ W: 0, U: 0, B: 0, R: 0, G: 0 });

/**
 * Where each card sits on the table: columns ("piles") of card ids, top to bottom.
 * Basic lands appear in the deck as ids like "basic-W-3".
 */
export interface Layout {
  deck: string[][];
  side: string[][];
}

export interface PoolListItem {
  id: string;
  name: string | null;
  setCode: string;
  setName: string;
  createdBy: string;
  createdAt: string;
  players: { deckId: string; playerName: string; submitted: boolean; inResults: boolean; /** submitted, then changed without resubmitting */ editing: boolean }[];
  /** The creator's deck (only its owner can rename or delete the pool). */
  creatorDeckId: string | null;
}

export interface Deck {
  id: string;
  poolId: string;
  playerName: string;
  /** uids of pool cards in the main deck; everything else is sideboard */
  main: string[];
  basics: Basics;
  notes: string;
  layout: Layout | null;
  /** The player's rating of the pool, 1–10, given when submitting. */
  rating: number | null;
  /** Builds the player saved to switch between while building (only sent to the deck's owner). */
  builds?: SavedBuild[];
  /** Edited since it was last submitted (the results still show the submitted version). */
  changedSinceSubmit?: boolean;
  submittedAt: string | null;
  updatedAt: string;
}

/** A named snapshot of the builder: deck/sideboard piles and the notes. */
export interface SavedBuild {
  id: string;
  name: string;
  layout: Layout;
  notes: string;
  savedAt: string;
}

export const MAX_SAVED_BUILDS = 20;

/** A comment on someone's submitted deck, on the results page. */
export interface DeckComment {
  id: string;
  /** The deck being discussed. */
  deckId: string;
  /** The commenter's own deck in the pool (their name comes from it). */
  authorDeckId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export const MAX_COMMENT = 1000;
export const MAX_BUILD_NAME = 40;

/** Stored in the browser so a player can come back to their deck. */
export interface Identity {
  deckId: string;
  token: string;
  playerName: string;
}

/** What an unnamed pool is called. */
export const UNTITLED_POOL = 'Untitled Pool';
export const MAX_POOL_NAME = 40;

/** Tidy a typed pool name. */
export function cleanPoolName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_POOL_NAME);
}

/** "John’s Friday Night" (or "James’ Untitled Pool" before it's named). */
export function poolTitle(p: { createdBy: string; name: string | null }): string {
  return `${possessive(p.createdBy)} ${p.name?.trim() || UNTITLED_POOL}`;
}

/** "John’s" / "James’" */
export function possessive(owner: string): string {
  const o = owner.trim();
  return /s$/i.test(o) ? `${o}’` : `${o}’s`;
}

/** Link to share a pool: shows a preview card in Discord etc., then opens /p/<id>. */
export const shareUrl = (origin: string, poolId: string) => `${origin}/s/${poolId}`;
