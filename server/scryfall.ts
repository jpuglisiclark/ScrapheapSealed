import type { BasicLands, CardTemplate, Color, Rarity, SetInfo } from '../shared/types.ts';
import { BASIC_NAMES } from '../shared/cards.ts';

const API = 'https://api.scryfall.com';
const HEADERS = { 'User-Agent': 'ScrapheapSealed/0.1', Accept: 'application/json' };
const ALLOWED_SET_TYPES = new Set(['expansion', 'core', 'draft_innovation', 'masters']);

let lastRequest = 0;
/** Scryfall asks for 50–100ms between requests. */
async function get(url: string, body?: unknown): Promise<any> {
  const wait = lastRequest + 100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequest = Date.now();
  // Give up after 15s so a slow or down Scryfall shows an error instead of hanging the page.
  const signal = AbortSignal.timeout(15_000);
  const res = await fetch(
    url,
    body === undefined
      ? { headers: HEADERS, signal }
      : { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal },
  ).catch((e) => {
    const err = new Error(e?.name === 'TimeoutError' ? 'Scryfall didn’t respond in time' : `Couldn’t reach Scryfall (${e?.message ?? e})`) as Error & { status?: number };
    err.status = 503;
    throw err;
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.details ?? `Scryfall request failed (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function fetchSets(): Promise<SetInfo[]> {
  const body = await get(`${API}/sets`);
  const today = new Date().toISOString().slice(0, 10);
  return (body.data as any[])
    .filter((s) => ALLOWED_SET_TYPES.has(s.set_type) && !s.digital && !/commander|jumpstart/i.test(s.name) && s.card_count >= 60 && s.released_at <= today)
    .map((s) => ({ code: s.code, name: s.name, releasedAt: s.released_at, setType: s.set_type, iconSvg: s.icon_svg_uri }));
}

const COLOR_SET = new Set(['W', 'U', 'B', 'R', 'G']);
const asColors = (xs: unknown): Color[] => (Array.isArray(xs) ? xs.filter((x) => COLOR_SET.has(x)) : []) as Color[];

export function normalizeCard(c: any): CardTemplate {
  const faces: any[] = c.card_faces ?? [];
  const front = faces[0] ?? {};
  const colors = c.colors ?? [...new Set(faces.flatMap((f) => f.colors ?? []))];
  return {
    scryfallId: c.id,
    name: c.name,
    manaCost: c.mana_cost ?? front.mana_cost ?? '',
    cmc: c.cmc ?? 0,
    colors: asColors(colors),
    colorIdentity: asColors(c.color_identity),
    typeLine: c.type_line ?? front.type_line ?? '',
    rarity: c.rarity as Rarity,
    oracleText: c.oracle_text ?? faces.map((f) => f.oracle_text).filter(Boolean).join('\n—\n'),
    power: c.power ?? front.power,
    toughness: c.toughness ?? front.toughness,
    producedMana: c.produced_mana ?? [],
    image: c.image_uris?.normal ?? front.image_uris?.normal ?? null,
    imageBack: !c.image_uris && faces[1]?.image_uris?.normal ? faces[1].image_uris.normal : null,
    collectorNumber: c.collector_number,
  };
}

async function searchAll(query: string): Promise<any[]> {
  const out: any[] = [];
  let url: string | null = `${API}/cards/search?${new URLSearchParams({ q: query, unique: 'cards', order: 'set' })}`;
  while (url) {
    const page: any = await get(url);
    out.push(...page.data);
    url = page.has_more ? page.next_page : null;
  }
  return out;
}

/** All cards that can appear in a booster of this set (basics excluded). */
export async function fetchSetCards(code: string): Promise<CardTemplate[]> {
  const safe = code.replace(/[^a-z0-9]/gi, '');
  let raw: any[];
  try {
    raw = await searchAll(`set:${safe} is:booster -type:basic`);
  } catch (e: any) {
    if (e.status !== 404) throw e;
    // Older sets sometimes lack booster metadata; fall back to the whole set.
    raw = await searchAll(`set:${safe} -type:basic -is:promo`);
  }
  return raw.filter((c) => c.rarity !== 'special' && c.rarity !== 'bonus').map(normalizeCard);
}

/** One printing of each basic land from the set (falling back to Foundations if the set has none). */
export async function fetchBasics(code: string): Promise<BasicLands> {
  const safe = code.replace(/[^a-z0-9]/gi, '');
  const load = async (set: string) => {
    try {
      return (await searchAll(`set:${set} type:basic -name:Wastes -is:fullart`)).map(normalizeCard);
    } catch (e: any) {
      if (e.status === 404) return [];
      throw e;
    }
  };
  let cards = await load(safe);
  if (cards.length === 0) cards = await load('fdn');
  const out: BasicLands = {};
  for (const [color, name] of Object.entries(BASIC_NAMES) as [Color, string][]) {
    const c = cards.find((x) => x.name === name);
    if (c) out[color] = c;
  }
  return out;
}

/**
 * Exact printings by set + collector number, keyed "set:number".
 * Uses Scryfall's collection endpoint (75 cards per request).
 */
export async function fetchCards(refs: { set: string; collectorNumber: string }[]): Promise<Record<string, CardTemplate>> {
  const out: Record<string, CardTemplate> = {};
  for (let i = 0; i < refs.length; i += 75) {
    const batch = refs.slice(i, i + 75);
    const body = await get(`${API}/cards/collection`, {
      identifiers: batch.map((r) => ({ set: r.set, collector_number: r.collectorNumber })),
    });
    for (const c of body.data as any[]) out[`${String(c.set).toLowerCase()}:${c.collector_number}`] = normalizeCard(c);
    if (body.not_found?.length) console.warn('Scryfall could not find', body.not_found);
  }
  return out;
}

/**
 * Cards by name (as exported by MTG Arena / MTGO), optionally limited to a set.
 * Tries Scryfall's collection endpoint in batches, then an exact-name lookup for the
 * rest (which also matches the front face of double-faced cards). Unknown names are
 * simply missing from the result.
 */
export async function fetchCardsByName(ids: { name: string; set?: string }[]): Promise<CardTemplate[]> {
  const out: CardTemplate[] = [];
  const missing: { name: string; set?: string }[] = [];
  for (let i = 0; i < ids.length; i += 75) {
    const batch = ids.slice(i, i + 75);
    const body = await get(`${API}/cards/collection`, { identifiers: batch.map((b) => (b.set ? { name: b.name, set: b.set } : { name: b.name })) });
    out.push(...(body.data as any[]).map(normalizeCard));
    for (const nf of (body.not_found ?? []) as any[]) missing.push({ name: nf.name, set: nf.set });
  }
  for (const m of missing.slice(0, 40)) {
    try {
      const params = new URLSearchParams({ exact: m.name, ...(m.set ? { set: m.set } : {}) });
      out.push(normalizeCard(await get(`${API}/cards/named?${params}`)));
    } catch (e: any) {
      if (e.status !== 404) throw e; // a real outage, not just an unknown name
    }
  }
  return out;
}
