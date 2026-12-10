import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import type { DB } from './db.ts';
import { generatePool } from '../shared/booster.ts';
import { collationRefs, generateCollationPool, type Collation } from '../shared/collation.ts';
import { COLORS, cleanPoolName, emptyBasics, type Basics, type BasicLands, type BoosterType, type CardTemplate, type PoolCard, type Deck, type DeckSummary, type Pool, type PoolListItem, type SetInfo, type SavedBuild, type DeckComment, MAX_COMMENT, MAX_SAVED_BUILDS, MAX_BUILD_NAME, poolTitle } from '../shared/types.ts';
import { sanitizeLayout } from '../shared/layout.ts';
import type { Authenticator } from './access.ts';
import { applyName } from './users.ts';
import { BASIC_LAND_NAMES, isBasicName, parsePoolImport, type ImportEntry } from '../shared/importPool.ts';

export interface CardSource {
  fetchSets(): Promise<SetInfo[]>;
  fetchSetCards(code: string): Promise<CardTemplate[]>;
  fetchBasics(code: string): Promise<BasicLands>;
  /** Exact printings, keyed "set:collector_number". */
  fetchCards(refs: { set: string; collectorNumber: string }[]): Promise<Record<string, CardTemplate>>;
  /** Cards by name (for imported pools); names it doesn't know are left out. */
  fetchCardsByName?(ids: { name: string; set?: string }[]): Promise<CardTemplate[]>;
}

export interface AppOptions {
  db: DB;
  cards: CardSource;
  staticDir?: string;
  setCacheMs?: number;
  /** The set the New Pool page starts on. */
  setCode?: string;
  /** Exact booster collation for the default set (same as collations[setCode]). */
  collation?: Collation;
  /** Exact booster collations by set code; other sets use the generic pack approximation. */
  collations?: Record<string, Collation>;
  /**
   * Sign-in (e.g. Cloudflare Access). When set, every API request must come from a
   * signed-in user and decks belong to that user's email. Without it, decks are
   * identified only by the secret token each browser keeps.
   */
  auth?: Authenticator;
  /**
   * Signed-in emails with owner powers (delete any pool, or all of them).
   * Only takes effect with sign-in on, so nobody can claim it without proving the email.
   */
  adminEmails?: string[];
}

/** The signed-in user's email, set by the auth middleware. */
const userOf = (req: Request): string | null => (req as any).userEmail ?? null;

const id = (bytes = 6) => crypto.randomBytes(bytes).toString('base64url');
const now = () => new Date().toISOString();

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const cleanName = (v: unknown, field = 'Name') => {
  const s = typeof v === 'string' ? v.trim().slice(0, 40) : '';
  if (!s) throw new HttpError(400, `${field} is required`);
  return s;
};

function tokensMatch(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function createApp({ db, cards, staticDir, setCacheMs = 7 * 24 * 3600 * 1000, setCode = 'trk', collation, collations = {}, auth, adminEmails = [] }: AppOptions) {
  const admins = new Set(adminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const isAdmin = (req: Request) => !!auth && admins.has(userOf(req) ?? '');
  // Exact collations by set; each one's saved card data is keyed by a hash of its card list.
  const allCollations: Record<string, Collation> = { ...collations, ...(collation ? { [setCode]: collation } : {}) };
  const collationInfo = new Map(
    Object.entries(allCollations).map(([code, c]) => {
      const refs = collationRefs(c);
      return [code, { collation: c, refs, key: `collation:${crypto.createHash('sha1').update(JSON.stringify(refs)).digest('hex').slice(0, 12)}` }];
    }),
  );
  const app = express();
  app.use(express.json({ limit: '200kb' }));

  if (auth) {
    // Every API call needs a verified sign-in; Cloudflare Access adds it to each request.
    app.use('/api', (req, res, next) => {
      auth(req)
        .then((email) => {
          if (!email) return res.status(401).json({ error: 'Please sign in' });
          (req as any).userEmail = email;
          db.prepare('INSERT OR IGNORE INTO users (email, display_name, created_at) VALUES (?, NULL, ?)').run(email, now());
          next();
        })
        .catch(next);
    });
  }
  const displayNameOf = (email: string): string | null =>
    ((db.prepare('SELECT display_name FROM users WHERE email = ?').get(email) as any)?.display_name as string | null) ?? null;
  /** A signed-in user's permanent name; they must have chosen one before opening or joining pools. */
  const accountName = (email: string): string => {
    const name = displayNameOf(email);
    if (!name) throw new HttpError(409, 'Choose your name first');
    return name;
  };

  /**
   * Whether this request may act as the owner of a deck row. Signed in: the deck must
   * belong to the user's email, or be an unclaimed deck whose token they hold (it's then
   * claimed). Not signed in: the token must match.
   */
  function owns(req: Request, row: any): boolean {
    const email = userOf(req);
    const tokenOk = tokensMatch(req.header('x-deck-token') ?? '', row.token);
    if (!email) return tokenOk;
    if (row.user_email) return row.user_email === email;
    if (!tokenOk) return false;
    db.prepare('UPDATE decks SET user_email = ? WHERE id = ? AND user_email IS NULL').run(email, row.id);
    row.user_email = email;
    return true;
  }

  // ---- data access -------------------------------------------------------
  /** The deck differs from the version last submitted (which is what the results show). */
  function changedSinceSubmit(r: any): boolean {
    if (!r.published) return false;
    const p = JSON.parse(r.published);
    const sameList = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
    return !sameList(JSON.parse(r.main), p.main ?? []) || JSON.stringify(JSON.parse(r.basics)) !== JSON.stringify(p.basics) || (r.notes ?? '') !== (p.notes ?? '');
  }
  const rowToDeck = (r: any): Deck => ({
    id: r.id,
    poolId: r.pool_id,
    playerName: r.player_name,
    main: JSON.parse(r.main),
    basics: JSON.parse(r.basics),
    notes: r.notes,
    layout: r.layout ? JSON.parse(r.layout) : null,
    rating: r.rating ?? null,
    builds: r.builds ? JSON.parse(r.builds) : [],
    changedSinceSubmit: changedSinceSubmit(r),
    submittedAt: r.submitted_at,
    updatedAt: r.updated_at,
  });

  function loadPool(poolId: string): Pool {
    const r: any = db.prepare('SELECT * FROM pools WHERE id = ?').get(poolId);
    if (!r) throw new HttpError(404, 'Pool not found');
    return {
      id: r.id,
      setCode: r.set_code,
      setName: r.set_name,
      boosterType: r.booster_type,
      packCount: r.pack_count,
      createdBy: r.created_by,
      createdAt: r.created_at,
      cards: JSON.parse(r.cards),
      basicLands: JSON.parse(r.basic_lands ?? '{}'),
      name: r.name ?? null,
      creatorDeckId: r.creator_deck_id ?? null,
    };
  }

  function deckSummaries(poolId: string): DeckSummary[] {
    return (db.prepare('SELECT * FROM decks WHERE pool_id = ? ORDER BY created_at').all(poolId) as any[]).map((r) => ({
      id: r.id,
      playerName: r.player_name,
      mainCount: JSON.parse(r.main).length,
      submittedAt: r.submitted_at,
      inResults: !!r.published,
      updatedAt: r.updated_at,
    }));
  }

  /** Loads a deck and verifies the caller's token. */
  function authDeck(req: Request): { row: any; deck: Deck } {
    const row: any = db.prepare('SELECT * FROM decks WHERE id = ?').get(req.params.deckId);
    if (!row) throw new HttpError(404, 'Deck not found');
    if (!owns(req, row)) throw new HttpError(403, 'Not your deck');
    return { row, deck: rowToDeck(row) };
  }

  /**
   * Scryfall data, saved in the database. When the saved copy is older than `maxAgeMs` it's
   * still used straight away while a fresh copy is fetched in the background, so a slow or
   * down Scryfall never holds up the site. Only data that was never saved waits for Scryfall.
   */
  const scryfallFailedAt = new Map<string, number>();
  const refreshing = new Set<string>();
  const RETRY_AFTER_MS = 10 * 60 * 1000; // after a failure, don't ask again for a while

  async function fetchAndSave<T>(key: string, load: () => Promise<T>): Promise<T> {
    try {
      const value = await load();
      db.prepare('INSERT OR REPLACE INTO set_cache (code, fetched_at, data) VALUES (?, ?, ?)').run(key, Date.now(), JSON.stringify(value));
      scryfallFailedAt.delete(key);
      return value;
    } catch (e) {
      scryfallFailedAt.set(key, Date.now());
      throw e;
    }
  }

  async function cached<T>(key: string, load: () => Promise<T>, maxAgeMs = setCacheMs): Promise<T> {
    const r: any = db.prepare('SELECT * FROM set_cache WHERE code = ?').get(key);
    const failedRecently = Date.now() - (scryfallFailedAt.get(key) ?? 0) < RETRY_AFTER_MS;
    if (r) {
      if (Date.now() - r.fetched_at >= maxAgeMs && !failedRecently && !refreshing.has(key)) {
        refreshing.add(key);
        fetchAndSave(key, load)
          .catch((e) => console.warn(`Couldn't refresh ${key} from Scryfall (${e?.message ?? e}); using saved data`))
          .finally(() => refreshing.delete(key));
      }
      return JSON.parse(r.data);
    }
    if (failedRecently) throw new HttpError(503, 'Scryfall is unavailable right now. Please try again in a few minutes.');
    return fetchAndSave(key, load);
  }

  /** Set names to fall back on if Scryfall has never been reachable. */
  const KNOWN_SETS: Record<string, { name: string; releasedAt: string }> = { trk: { name: 'Star Trek', releasedAt: '2026-11-13' } };

  /** Every set pools can be opened from (newest first), always including the default set. */
  async function availableSets(): Promise<SetInfo[]> {
    let sets: SetInfo[] = [];
    const loadSets = () => cached('sets', () => cards.fetchSets(), 24 * 3600 * 1000);
    const saved = db.prepare("SELECT 1 FROM set_cache WHERE code = 'sets'").get();
    if (!saved && KNOWN_SETS[setCode]) {
      // Nothing saved yet: answer now with the default set, fetch the list in the background.
      loadSets().catch((e) => console.warn(`Couldn't load the set list from Scryfall (${e?.message ?? e})`));
    } else {
      try {
        sets = await loadSets();
      } catch (e: any) {
        console.warn(`Couldn't load the set list from Scryfall (${e?.message ?? e})`);
      }
    }
    if (!sets.some((s) => s.code === setCode)) {
      if (sets.length && !KNOWN_SETS[setCode]) throw new HttpError(500, `Set ${setCode.toUpperCase()} is not available`);
      sets = [{ code: setCode, name: KNOWN_SETS[setCode]?.name ?? setCode.toUpperCase(), releasedAt: KNOWN_SETS[setCode]?.releasedAt ?? '', setType: 'expansion', iconSvg: '' }, ...sets];
    }
    return sets;
  }

  async function findSet(code: string): Promise<SetInfo> {
    const set = (await availableSets()).find((s) => s.code === code);
    if (!set) throw new HttpError(400, 'Unknown set');
    return set;
  }
  const currentSet = () => findSet(setCode);

  /**
   * Which boosters a set's pools use: its exact collation if we have one, otherwise Play
   * Boosters for sets from Murders at Karlov Manor (Feb 2024) on, Draft Boosters before.
   */
  const boosterFor = (set: SetInfo): BoosterType =>
    collationInfo.has(set.code) || !set.releasedAt || set.releasedAt >= '2024-02-09' ? 'play' : 'draft';

  const wrap = (fn: (req: Request, res: Response) => unknown) => (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

  // ---- routes ------------------------------------------------------------
  /**
   * Who's signed in, and all their decks (so they follow the user to any device).
   * `identities` are decks this browser already holds: unclaimed ones are attached to the user.
   */
  app.post(
    '/api/me/sync',
    wrap((req, res) => {
      const email = userOf(req);
      if (!email) return res.json({ authEnabled: false });
      const held: unknown = req.body?.identities;
      if (Array.isArray(held)) {
        for (const h of held.slice(0, 500)) {
          if (!h || typeof h.deckId !== 'string' || typeof h.token !== 'string') continue;
          const row: any = db.prepare('SELECT * FROM decks WHERE id = ?').get(h.deckId);
          if (row && !row.user_email && tokensMatch(h.token, row.token)) db.prepare('UPDATE decks SET user_email = ? WHERE id = ?').run(email, row.id);
        }
      }
      const decks = (db.prepare('SELECT id, pool_id, token, player_name FROM decks WHERE user_email = ? ORDER BY created_at').all(email) as any[]).map((d) => ({
        poolId: d.pool_id,
        deckId: d.id,
        token: d.token,
        playerName: d.player_name,
      }));
      const displayName = displayNameOf(email);
      // No name yet: they'll be asked to choose one. Suggest the name on their latest deck, if any.
      const suggestedName = displayName ? null : (decks[decks.length - 1]?.playerName ?? null);
      res.json({ authEnabled: true, email, displayName, suggestedName, decks, isAdmin: isAdmin(req) });
    }),
  );

  app.put(
    '/api/me',
    wrap((req, res) => {
      const email = userOf(req);
      if (!email) throw new HttpError(400, 'Sign-in is not enabled');
      // Names are chosen once, on first sign-in, and can't be changed afterwards.
      if (displayNameOf(email)) throw new HttpError(409, 'Your name is already set and can’t be changed');
      const name = cleanName(req.body?.displayName);
      // Decks (and pools) they made before choosing a name show it too.
      applyName(db, email, name);
      res.json({ authEnabled: true, email, displayName: name });
    }),
  );

  app.get(
    '/api/config',
    wrap(async (_req, res) => {
      const sets = (await availableSets()).map((s) => ({ ...s, boosterType: boosterFor(s) }));
      res.json({ set: sets.find((s) => s.code === setCode), sets });
    }),
  );

  app.get(
    '/api/pools',
    wrap((_req, res) => {
      const pools = db.prepare('SELECT id, name, set_code, set_name, created_by, created_at, creator_deck_id FROM pools ORDER BY created_at DESC LIMIT 200').all() as any[];
      const decks = db.prepare('SELECT id, pool_id, player_name, submitted_at, main, basics, notes, published, published IS NOT NULL AS in_results FROM decks ORDER BY created_at').all() as any[];
      const out: PoolListItem[] = pools.map((p) => ({
        id: p.id,
        name: p.name ?? null,
        setCode: p.set_code,
        setName: p.set_name,
        createdBy: p.created_by,
        createdAt: p.created_at,
        players: decks.filter((d) => d.pool_id === p.id).map((d) => ({ deckId: d.id, playerName: d.player_name, submitted: !!d.submitted_at, inResults: !!d.in_results, editing: !!d.submitted_at && changedSinceSubmit(d) })),
        creatorDeckId: p.creator_deck_id ?? null,
      }));
      res.json(out);
    }),
  );

  app.post(
    '/api/pools',
    wrap(async (req, res) => {
      const { packCount = 6, createdBy, setCode: requested } = req.body ?? {};
      const email = userOf(req);
      // Signed in: always the account's name, whatever the form sent.
      const name = email ? accountName(email) : cleanName(createdBy, 'Your name');
      const packs = Number(packCount);
      if (!Number.isInteger(packs) || packs < 1 || packs > 12) throw new HttpError(400, 'Pack count must be 1–12');
      const set = await findSet(typeof requested === 'string' && requested ? requested : setCode);
      const boosterType = boosterFor(set);
      const basicLands = await cached(`basics:${set.code}`, () => cards.fetchBasics(set.code));
      const exact = collationInfo.get(set.code);
      const pool = exact
        ? generateCollationPool(exact.collation, await cached(exact.key, () => cards.fetchCards(exact.refs)), packs)
        : generatePool(await cached(set.code, () => cards.fetchSetCards(set.code)), boosterType, packs);
      const poolId = id();
      db.prepare(
        'INSERT INTO pools (id, set_code, set_name, booster_type, pack_count, created_by, created_at, cards, basic_lands) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(poolId, set.code, set.name, boosterType, packs, name, now(), JSON.stringify(pool), JSON.stringify(basicLands));
      res.status(201).json({ id: poolId });
    }),
  );

  app.get('/api/pools/:poolId', wrap((req, res) => res.json({ ...loadPool(req.params.poolId), decks: deckSummaries(req.params.poolId) })));

  app.post(
    '/api/pools/:poolId/decks',
    wrap((req, res) => {
      const pool = loadPool(req.params.poolId);
      const email = userOf(req);
      if (email) {
        // Already in this pool (e.g. joined on another device): hand back that deck.
        const mine: any = db.prepare('SELECT id, token, player_name FROM decks WHERE pool_id = ? AND user_email = ?').get(pool.id, email);
        if (mine) return res.json({ deckId: mine.id, token: mine.token, playerName: mine.player_name });
      }
      const playerName = email ? accountName(email) : cleanName(req.body?.playerName);
      const deckId = id();
      const token = id(24);
      const t = now();
      db.prepare(
        'INSERT INTO decks (id, pool_id, player_name, token, user_email, main, basics, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(deckId, pool.id, playerName, token, email, '[]', JSON.stringify(emptyBasics()), '', t, t);
      // Whoever opens a pool joins it straight away, so the first deck is the creator's.
      if (!pool.creatorDeckId) db.prepare('UPDATE pools SET creator_deck_id = ? WHERE id = ?').run(deckId, pool.id);
      res.status(201).json({ deckId, token, playerName });
    }),
  );

  /**
   * Import a pool exported from MTG Arena or MTGO. The importer becomes its creator, and if
   * the paste included a deck, their deck starts with it already built.
   */
  app.post(
    '/api/pools/import',
    wrap(async (req, res) => {
      const email = userOf(req);
      const playerName = email ? accountName(email) : cleanName(req.body?.createdBy, 'Your name');
      const text = typeof req.body?.text === 'string' ? req.body.text : '';
      if (text.length > 100_000) throw new HttpError(400, 'That’s too much text to be a pool.');
      let parsed;
      try {
        parsed = parsePoolImport(text);
      } catch (e: any) {
        throw new HttpError(400, e.message);
      }

      // Basics are free in sealed: basics in the deck become basic land counts, others are dropped.
      const basics = emptyBasics();
      const keep = (entries: ImportEntry[], inDeck: boolean) =>
        entries.filter((e) => {
          if (!isBasicName(e.name)) return true;
          const i = BASIC_LAND_NAMES.findIndex((b) => e.name.endsWith(b));
          if (inDeck && i >= 0) basics[COLORS[i]] += e.count;
          return false;
        });
      const deckEntries = keep(parsed.deck, true);
      const sideEntries = keep(parsed.sideboard, false);
      if (deckEntries.length + sideEntries.length === 0) throw new HttpError(400, 'No cards found besides basic lands.');

      // Find each card: first in this site's saved card data (works even if Scryfall is down),
      // then on Scryfall by name.
      const norm = (n: string) => n.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
      const byName = new Map<string, CardTemplate>();
      const byPrint = new Map<string, CardTemplate>();
      const index = (c: CardTemplate, printKey?: string) => {
        if (!byName.has(norm(c.name))) byName.set(norm(c.name), c);
        const front = c.name.split(' // ')[0];
        if (!byName.has(norm(front))) byName.set(norm(front), c);
        if (printKey) byPrint.set(printKey, c);
      };
      // Saved card data for every set this site has opened packs from.
      const setOf = new Map<CardTemplate, string>();
      const keyToSet = new Map([...collationInfo].map(([code, info]) => [info.key, code]));
      for (const row of db.prepare("SELECT code, data FROM set_cache WHERE code != 'sets' AND code NOT LIKE 'basics:%'").all() as any[]) {
        const data = JSON.parse(row.data);
        const code = keyToSet.get(row.code) ?? (row.code.startsWith('collation:') ? null : row.code);
        if (!code) continue;
        const entries: [string | undefined, CardTemplate][] = Array.isArray(data) ? data.map((c: CardTemplate) => [undefined, c]) : Object.entries(data);
        for (const [key, c] of entries) {
          index(c, key);
          setOf.set(c, code);
        }
      }
      const all = [...deckEntries, ...sideEntries];
      const find = (e: ImportEntry) => (e.set && e.collectorNumber ? byPrint.get(`${e.set}:${e.collectorNumber}`) : undefined) ?? byName.get(norm(e.name));
      const unknown = [...new Map(all.filter((e) => !find(e)).map((e) => [norm(e.name), { name: e.name, set: e.set }])).values()];
      if (unknown.length) {
        let found: CardTemplate[] = [];
        try {
          found = (await cards.fetchCardsByName?.(unknown)) ?? [];
        } catch (e: any) {
          throw new HttpError(503, `Couldn’t look up ${unknown.length} card${unknown.length === 1 ? '' : 's'} on Scryfall right now (${e.message}). Please try again later.`);
        }
        for (const c of found) index(c);
      }
      const missing = [...new Set(all.filter((e) => !find(e)).map((e) => e.name))];
      if (missing.length) throw new HttpError(400, `Couldn’t find ${missing.length === 1 ? 'this card' : 'these cards'}: ${missing.join(', ')}`);

      // Build the pool: deck cards first, then the sideboard.
      const cardsOut: PoolCard[] = [];
      const main: string[] = [];
      const add = (entries: ImportEntry[], inDeck: boolean) => {
        for (const e of entries)
          for (let k = 0; k < e.count; k++) {
            const uid = `i-${cardsOut.length}`;
            cardsOut.push({ ...find(e)!, uid, foil: false, pack: 0 });
            if (inDeck) main.push(uid);
          }
      };
      add(deckEntries, parsed.hasDeck);
      add(sideEntries, false);

      // All cards from one set this site knows: call the pool that set; otherwise "Imported".
      const codes = new Set(all.map((e) => setOf.get(find(e)!) ?? '?'));
      const only = codes.size === 1 ? [...codes][0] : '?';
      const set = only !== '?' ? await findSet(only).catch(() => ({ code: 'imp', name: 'Imported' })) : { code: 'imp', name: 'Imported' };
      let basicLands: BasicLands = {};
      try {
        const basicsSet = set.code === 'imp' ? setCode : set.code;
        basicLands = await cached(`basics:${basicsSet}`, () => cards.fetchBasics(basicsSet));
      } catch {
        /* basics then show as plain text cards */
      }

      const poolId = id();
      const deckId = id();
      const token = id(24);
      const t = now();
      db.exec('BEGIN');
      try {
        db.prepare(
          'INSERT INTO pools (id, set_code, set_name, booster_type, pack_count, created_by, created_at, cards, basic_lands, creator_deck_id, name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(poolId, set.code, set.name, 'imported', 0, playerName, t, JSON.stringify(cardsOut), JSON.stringify(basicLands), deckId, parsed.name ? cleanPoolName(parsed.name) || null : null);
        db.prepare(
          'INSERT INTO decks (id, pool_id, player_name, token, user_email, main, basics, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(deckId, poolId, playerName, token, email, JSON.stringify(main), JSON.stringify(parsed.hasDeck ? basics : emptyBasics()), '', t, t);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      res.status(201).json({ id: poolId, deck: { deckId, token, playerName }, cardCount: cardsOut.length, deckBuilt: parsed.hasDeck && main.length > 0 });
    }),
  );

  /** Owner only: delete every pool and every deck (players' accounts and names are kept). */
  app.delete(
    '/api/pools',
    wrap((req, res) => {
      if (!isAdmin(req)) throw new HttpError(403, 'Only the site owner can delete all pools');
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM decks').run();
        const { changes } = db.prepare('DELETE FROM pools').run();
        db.exec('COMMIT');
        res.json({ deleted: Number(changes) });
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }),
  );

  /** Delete a pool and every deck in it. Only the creator (or the site owner) may do this. */
  app.delete(
    '/api/pools/:poolId',
    wrap((req, res) => {
      const pool = loadPool(req.params.poolId);
      const creator: any = pool.creatorDeckId ? db.prepare('SELECT * FROM decks WHERE id = ?').get(pool.creatorDeckId) : null;
      if (!isAdmin(req) && (!creator || !owns(req, creator))) throw new HttpError(403, 'Only the pool’s creator can delete it');
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM decks WHERE pool_id = ?').run(pool.id);
        db.prepare('DELETE FROM pools WHERE id = ?').run(pool.id);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      res.status(204).end();
    }),
  );

  /** Rename a pool. Only the creator (holder of the creator deck's token) may do this. */
  app.put(
    '/api/pools/:poolId',
    wrap((req, res) => {
      const pool = loadPool(req.params.poolId);
      const creator: any = pool.creatorDeckId ? db.prepare('SELECT * FROM decks WHERE id = ?').get(pool.creatorDeckId) : null;
      if (!creator || !owns(req, creator)) throw new HttpError(403, 'Only the pool’s creator can rename it');
      const name = typeof req.body?.name === 'string' ? cleanPoolName(req.body.name) : '';
      if (!name) throw new HttpError(400, 'Pool name is required');
      db.prepare('UPDATE pools SET name = ? WHERE id = ?').run(name, pool.id);
      res.json({ ...loadPool(pool.id), decks: deckSummaries(pool.id) });
    }),
  );

  app.get('/api/decks/:deckId', wrap((req, res) => res.json(authDeck(req).deck)));

  app.put(
    '/api/decks/:deckId',
    wrap((req, res) => {
      const { row, deck } = authDeck(req);
      const pool = loadPool(row.pool_id);
      const body = req.body ?? {};
      const submit: boolean | undefined = body.submitted;

      // A submitted deck can be edited: it stays submitted, and the results keep showing the
      // version last submitted (`published`) until it's submitted again.
      let main = deck.main;
      if (body.main !== undefined) {
        if (!Array.isArray(body.main)) throw new HttpError(400, 'main must be a list');
        const valid = new Set(pool.cards.map((c) => c.uid));
        main = [...new Set(body.main as unknown[])].filter((u): u is string => typeof u === 'string' && valid.has(u));
      }
      let basics: Basics = deck.basics;
      if (body.basics !== undefined) {
        basics = emptyBasics();
        for (const c of COLORS) {
          const n = Number(body.basics?.[c] ?? 0);
          basics[c] = Number.isInteger(n) ? Math.max(0, Math.min(60, n)) : 0;
        }
      }
      const layout = body.layout !== undefined ? sanitizeLayout(body.layout) : deck.layout;
      const notes = typeof body.notes === 'string' ? body.notes.slice(0, 2000) : deck.notes;
      let rating = deck.rating;
      if (body.rating !== undefined) {
        const r = Number(body.rating);
        if (!Number.isInteger(r) || r < 1 || r > 10) throw new HttpError(400, 'Rating must be a whole number from 1 to 10');
        rating = r;
      }
      // Saved builds can be changed even while the deck is submitted (they don't change the deck).
      let builds = deck.builds ?? [];
      if (body.builds !== undefined) {
        if (!Array.isArray(body.builds)) throw new HttpError(400, 'builds must be a list');
        if (body.builds.length > MAX_SAVED_BUILDS) throw new HttpError(400, `You can save up to ${MAX_SAVED_BUILDS} builds`);
        builds = body.builds.map((b: any, i: number): SavedBuild => {
          const layout = sanitizeLayout(b?.layout);
          const name = typeof b?.name === 'string' ? b.name.replace(/\s+/g, ' ').trim().slice(0, MAX_BUILD_NAME) : '';
          if (!layout || !name) throw new HttpError(400, 'Each saved build needs a name and a layout');
          return {
            id: typeof b.id === 'string' && /^[\w-]{1,32}$/.test(b.id) ? b.id : crypto.randomBytes(6).toString('base64url'),
            name,
            layout,
            notes: typeof b.notes === 'string' ? b.notes.slice(0, 2000) : '',
            savedAt: typeof b.savedAt === 'string' && !Number.isNaN(Date.parse(b.savedAt)) ? b.savedAt : now(),
          };
        });
        if (new Set(builds.map((b) => b.id)).size !== builds.length) throw new HttpError(400, 'Duplicate build id');
      }
      // Signed-in players keep their account name; it can't be changed per deck either.
      const playerName = body.playerName !== undefined && !userOf(req) ? cleanName(body.playerName) : deck.playerName;
      let submittedAt = deck.submittedAt;
      if (submit === true) {
        const size = main.length + COLORS.reduce((n, c) => n + basics[c], 0);
        if (size < 40) throw new HttpError(400, 'Your deck must have a minimum of 40 cards in it.');
        submittedAt = now();
      }
      if (submit === false) submittedAt = null;
      // Submitting publishes this version to the results; editing again leaves the last one there.
      const published =
        submit === true
          ? JSON.stringify({ main, basics, layout, notes, rating, submittedAt })
          : row.published ?? null;

      db.prepare('UPDATE decks SET main = ?, basics = ?, layout = ?, builds = ?, rating = ?, notes = ?, player_name = ?, submitted_at = ?, published = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(main),
        JSON.stringify(basics),
        layout ? JSON.stringify(layout) : null,
        JSON.stringify(builds),
        rating,
        notes,
        playerName,
        submittedAt,
        published,
        now(),
        deck.id,
      );
      res.json(rowToDeck(db.prepare('SELECT * FROM decks WHERE id = ?').get(deck.id)));
    }),
  );

  /** Everyone's submitted decks. Only visible once you've submitted your own (no peeking!). */
  app.get(
    '/api/pools/:poolId/results',
    wrap((req, res) => {
      const pool = loadPool(req.params.poolId);
      const rows = db.prepare('SELECT * FROM decks WHERE pool_id = ?').all(pool.id) as any[];
      resultsViewer(req, rows);
      // Each player's last submitted version (even if they're editing it again); saved builds stay private.
      const asSubmitted = (r: any): Deck => {
        const { builds: _b, ...d } = rowToDeck(r);
        const p = JSON.parse(r.published);
        return { ...d, main: p.main, basics: p.basics, layout: p.layout ?? null, notes: p.notes ?? '', rating: p.rating ?? null, submittedAt: p.submittedAt };
      };
      res.json({
        pool: { ...pool, decks: deckSummaries(pool.id) },
        decks: rows.filter((r) => r.published).map(asSubmitted),
        comments: poolComments(pool.id),
      });
    }),
  );

  // ---- comments on submitted decks -------------------------------------------------
  /** The caller's deck in this pool; only players who have submitted can see (and discuss) results. */
  function resultsViewer(req: Request, rows: any[]) {
    const email = userOf(req);
    const me = (email && rows.find((r) => r.user_email === email)) || rows.find((r) => owns(req, r));
    if (!me) throw new HttpError(403, 'Build and submit a deck for this pool to see results.');
    if (!me.published) throw new HttpError(403, 'Submit your deck to unlock everyone else’s.');
    return me;
  }
  function poolComments(poolId: string): DeckComment[] {
    return (
      db
        .prepare(
          'SELECT c.*, d.player_name AS author_name FROM comments c JOIN decks d ON d.id = c.author_deck_id WHERE c.pool_id = ? ORDER BY c.created_at, c.rowid',
        )
        .all(poolId) as any[]
    ).map((r) => ({ id: r.id, deckId: r.deck_id, authorDeckId: r.author_deck_id, authorName: r.author_name, text: r.text, createdAt: r.created_at }));
  }

  app.get(
    '/api/pools/:poolId/comments',
    wrap((req, res) => {
      const pool = loadPool(req.params.poolId);
      resultsViewer(req, db.prepare('SELECT * FROM decks WHERE pool_id = ?').all(pool.id) as any[]);
      res.json(poolComments(pool.id));
    }),
  );

  app.post(
    '/api/pools/:poolId/comments',
    wrap((req, res) => {
      const pool = loadPool(req.params.poolId);
      const rows = db.prepare('SELECT * FROM decks WHERE pool_id = ?').all(pool.id) as any[];
      const me = resultsViewer(req, rows);
      const target = rows.find((r) => r.id === req.body?.deckId && r.published);
      if (!target) throw new HttpError(404, 'That deck isn’t in the results');
      const text = typeof req.body?.text === 'string' ? req.body.text.replace(/\r\n/g, '\n').trim() : '';
      if (!text) throw new HttpError(400, 'Write a comment first');
      if (text.length > MAX_COMMENT) throw new HttpError(400, `Comments can be up to ${MAX_COMMENT} characters`);
      const cid = id();
      db.prepare('INSERT INTO comments (id, pool_id, deck_id, author_deck_id, text, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(cid, pool.id, target.id, me.id, text, now());
      res.status(201).json(poolComments(pool.id).find((c) => c.id === cid));
    }),
  );

  app.delete(
    '/api/comments/:commentId',
    wrap((req, res) => {
      const c: any = db.prepare('SELECT * FROM comments WHERE id = ?').get(req.params.commentId);
      if (!c) throw new HttpError(404, 'Comment not found');
      const me = resultsViewer(req, db.prepare('SELECT * FROM decks WHERE pool_id = ?').all(c.pool_id) as any[]);
      if (me.id !== c.author_deck_id && !isAdmin(req)) throw new HttpError(403, 'You can only delete your own comments');
      db.prepare('DELETE FROM comments WHERE id = ?').run(c.id);
      res.status(204).end();
    }),
  );

  // Share links: /s/<pool id>. Chat apps (Discord, …) read this page's preview tags and image,
  // and people are sent on to the pool. Leave /s/ open to everyone in Cloudflare Access (see README)
  // so the preview works; the pool itself stays behind sign-in.
  const previewImage = fs.readFileSync(new URL('./share-preview.png', import.meta.url));
  app.get('/s/preview.png', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=86400').type('png').send(previewImage);
  });
  app.get('/s/:id', (req, res) => {
    const id = req.params.id;
    const row = db.prepare('SELECT name, created_by, set_name FROM pools WHERE id = ?').get(id) as
      | { name: string | null; created_by: string; set_name: string }
      | undefined;
    const origin = `${req.get('x-forwarded-proto')?.split(',')[0] ?? req.protocol}://${req.get('host')}`;
    const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const title = esc(row ? poolTitle({ createdBy: row.created_by, name: row.name }) : 'Scrapheap Sealed');
    const desc = esc(row ? `${row.set_name} sealed pool · build your deck on Scrapheap Sealed` : 'Build sealed decks together');
    const target = `/p/${encodeURIComponent(id)}`;
    res.set('Cache-Control', 'no-store').type('html').send(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<title>${title}</title>
<meta property="og:site_name" content="Scrapheap Sealed">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:url" content="${esc(origin + req.originalUrl)}">
<meta property="og:image" content="${esc(origin)}/s/preview.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#000000">
<meta http-equiv="refresh" content="0; url=${esc(target)}">
<style>body{background:#000;color:#fff;font-family:system-ui,sans-serif}a{color:#fff}</style>
</head><body><p>Opening <a href="${esc(target)}">${title}</a>…</p>
<script>location.replace(${JSON.stringify(target).replace(/</g, '\\u003c')})</script></body></html>`);
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  if (staticDir && fs.existsSync(staticDir)) {
    app.use(express.static(staticDir, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => res.sendFile(path.join(staticDir, 'index.html')));
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err instanceof HttpError ? err.status : err.status && err.status < 500 ? 502 : 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: err.message ?? 'Something went wrong' });
  });

  return app;
}
