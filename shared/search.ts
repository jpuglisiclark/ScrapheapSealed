/**
 * Card search with a subset of Scryfall's syntax, run on the cards in a pool.
 *
 *   goblin                 name contains "goblin" (several words must all match)
 *   "lightning bolt"       name contains the phrase
 *   name:bolt  n:bolt      name
 *   oracle:draw  o:draw    rules text (~ stands for the card's own name); o:/draws? a card/ for a regex
 *   type:elf  t:"legendary creature"
 *   c:wu  c=wu  c<=rg      colors (c:c colorless, c:m multicolored); color/colors also work
 *   id:rg  ci<=rg          color identity
 *   mv>=4  cmc=2  manavalue<3
 *   pow>=3  tou<2          power / toughness
 *   r:mythic  r>=rare      rarity
 *   m:{G}{G}  mana:G       mana cost
 *   is:creature  is:land   (also instant, sorcery, artifact, enchantment, planeswalker, spell, permanent, legendary, foil, multicolored, colorless)
 *   -t:land                NOT
 *   t:elf or t:goblin      OR (and parentheses: (t:elf or t:goblin) c:g)
 */
import type { CardTemplate, Color, Rarity } from './types.ts';

type Card = CardTemplate & { foil?: boolean };
export type Matcher = (card: Card) => boolean;

export class SearchError extends Error {}

const COLOR_WORDS: Record<string, Color[]> = {
  white: ['W'], blue: ['U'], black: ['B'], red: ['R'], green: ['G'],
  azorius: ['W', 'U'], dimir: ['U', 'B'], rakdos: ['B', 'R'], gruul: ['R', 'G'], selesnya: ['G', 'W'],
  orzhov: ['W', 'B'], izzet: ['U', 'R'], golgari: ['B', 'G'], boros: ['R', 'W'], simic: ['G', 'U'],
  esper: ['W', 'U', 'B'], grixis: ['U', 'B', 'R'], jund: ['B', 'R', 'G'], naya: ['R', 'G', 'W'], bant: ['G', 'W', 'U'],
  abzan: ['W', 'B', 'G'], jeskai: ['U', 'R', 'W'], sultai: ['B', 'G', 'U'], mardu: ['R', 'W', 'B'], temur: ['G', 'U', 'R'],
};
const RARITY_RANK: Record<string, number> = { common: 0, uncommon: 1, rare: 2, mythic: 3, special: 4, bonus: 4 };
const RARITY_WORDS: Record<string, Rarity> = { c: 'common', u: 'uncommon', r: 'rare', m: 'mythic', s: 'special', common: 'common', uncommon: 'uncommon', rare: 'rare', mythic: 'mythic', special: 'special' };

type Op = ':' | '=' | '!=' | '<' | '<=' | '>' | '>=';

function compare(a: number, op: Op, b: number) {
  switch (op) {
    case ':':
    case '=': return a === b;
    case '!=': return a !== b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
  }
}

/** Compare two color sets the way Scryfall does: ":" and ">=" mean "at least these". */
function compareColors(have: Color[], op: Op, want: Color[]) {
  const h = new Set(have);
  const w = new Set(want);
  const sub = [...w].every((c) => h.has(c)); // card has all wanted
  const sup = [...h].every((c) => w.has(c)); // card has nothing beyond wanted
  switch (op) {
    case ':':
    case '>=': return sub;
    case '=': return sub && sup;
    case '!=': return !(sub && sup);
    case '<=': return sup;
    case '<': return sup && h.size < w.size;
    case '>': return sub && h.size > w.size;
  }
}

function parseColors(v: string): Color[] | 'colorless' | 'multi' {
  const s = v.toLowerCase();
  if (s === 'c' || s === 'colorless') return 'colorless';
  if (s === 'm' || s === 'multi' || s === 'multicolor' || s === 'multicolored') return 'multi';
  if (COLOR_WORDS[s]) return COLOR_WORDS[s];
  if (/^[wubrg]+$/.test(s)) return [...new Set(s.toUpperCase().split(''))] as Color[];
  throw new SearchError(`Unknown color “${v}”`);
}

function colorMatcher(get: (c: Card) => Color[], op: Op, v: string): Matcher {
  const want = parseColors(v);
  if (want === 'colorless') return (c) => (op === '!=' ? get(c).length > 0 : get(c).length === 0);
  if (want === 'multi') return (c) => (op === '!=' ? get(c).length <= 1 : get(c).length > 1);
  return (c) => compareColors(get(c), op, want);
}

function textMatcher(get: (c: Card) => string, v: string, regex: boolean, op: Op): Matcher {
  let test: (s: string) => boolean;
  if (regex) {
    let re: RegExp;
    try {
      re = new RegExp(v, 'i');
    } catch {
      throw new SearchError(`Invalid regular expression /${v}/`);
    }
    test = (s) => re.test(s);
  } else {
    const needle = v.toLowerCase();
    test = (s) => s.toLowerCase().includes(needle);
  }
  return op === '!=' ? (c) => !test(get(c)) : (c) => test(get(c));
}

/** Rules text with the card's name replaced by "~", so o:"~ deals" works. */
const oracleWithTilde = (c: Card) => {
  const names = c.name.split(' // ');
  let t = c.oracleText;
  for (const n of names) t = t.split(n).join('~');
  return `${c.oracleText}\n${t}`;
};

const num = (s: string | undefined) => {
  if (s === undefined || s === '') return NaN;
  const n = parseFloat(s.replace(/\*/g, '0'));
  return Number.isNaN(n) ? 0 : n;
};

const IS: Record<string, Matcher> = {
  creature: (c) => /\bCreature\b/.test(c.typeLine),
  land: (c) => /\bLand\b/.test(c.typeLine),
  instant: (c) => /\bInstant\b/.test(c.typeLine),
  sorcery: (c) => /\bSorcery\b/.test(c.typeLine),
  artifact: (c) => /\bArtifact\b/.test(c.typeLine),
  enchantment: (c) => /\bEnchantment\b/.test(c.typeLine),
  planeswalker: (c) => /\bPlaneswalker\b/.test(c.typeLine),
  battle: (c) => /\bBattle\b/.test(c.typeLine),
  legendary: (c) => /\bLegendary\b/.test(c.typeLine),
  basic: (c) => /\bBasic\b/.test(c.typeLine),
  spell: (c) => !/\bLand\b/.test(c.typeLine),
  permanent: (c) => !/\b(Instant|Sorcery)\b/.test(c.typeLine),
  historic: (c) => /\b(Legendary|Artifact|Saga)\b/.test(c.typeLine),
  foil: (c) => !!c.foil,
  multicolored: (c) => c.colors.length > 1,
  multicolor: (c) => c.colors.length > 1,
  colorless: (c) => c.colors.length === 0,
  monocolored: (c) => c.colors.length === 1,
  vanilla: (c) => /\bCreature\b/.test(c.typeLine) && !c.oracleText.trim(),
  dfc: (c) => !!c.imageBack,
};

function term(key: string, op: Op, value: string, regex: boolean): Matcher {
  const k = key.toLowerCase();
  if (value === '' && !regex) return () => true; // still typing
  switch (k) {
    case 'name':
    case 'n':
      return textMatcher((c) => c.name, value, regex, op);
    case 'oracle':
    case 'o':
    case 'fo':
    case 'text':
      return textMatcher(oracleWithTilde, value, regex, op);
    case 'type':
    case 't':
      return textMatcher((c) => c.typeLine, value, regex, op);
    case 'c':
    case 'color':
    case 'colors':
      return colorMatcher((c) => c.colors, op, value);
    case 'id':
    case 'identity':
    case 'ci':
      return colorMatcher((c) => c.colorIdentity, op, value);
    case 'mv':
    case 'cmc':
    case 'manavalue': {
      const n = Number(value);
      if (Number.isNaN(n)) throw new SearchError(`“${value}” isn’t a number`);
      return (c) => compare(c.cmc, op, n);
    }
    case 'pow':
    case 'power':
    case 'tou':
    case 'toughness': {
      const n = Number(value);
      if (Number.isNaN(n)) throw new SearchError(`“${value}” isn’t a number`);
      const get = k.startsWith('p') ? (c: Card) => num(c.power) : (c: Card) => num(c.toughness);
      return (c) => !Number.isNaN(get(c)) && compare(get(c), op, n);
    }
    case 'r':
    case 'rarity': {
      const r = RARITY_WORDS[value.toLowerCase()];
      if (!r) throw new SearchError(`Unknown rarity “${value}”`);
      return (c) => compare(RARITY_RANK[c.rarity] ?? 0, op, RARITY_RANK[r]);
    }
    case 'm':
    case 'mana': {
      // m:2GG → {2}{G}{G}; braces are taken as written (m:{G/W}).
      const pattern = value.includes('{') ? value.toUpperCase() : (value.toUpperCase().match(/\d+|[A-Z]/g) ?? []).map((x) => `{${x}}`).join('');
      return op === '!=' ? (c) => !c.manaCost.toUpperCase().includes(pattern) : (c) => c.manaCost.toUpperCase().includes(pattern);
    }
    case 'is':
    case 'has': {
      const m = IS[value.toLowerCase()];
      if (!m) throw new SearchError(`Unknown “is:${value}”`);
      return op === '!=' ? (c) => !m(c) : m;
    }
    default:
      throw new SearchError(`Unknown keyword “${key}:”`);
  }
}

// ---- tokenizer + parser ------------------------------------------------------

type Tok = { t: '(' | ')' | 'or' | '-' } | { t: 'term'; m: Matcher };

const TERM = /^([a-zA-Z]+)(:|!=|<=|>=|=|<|>)(?:"([^"]*)"?|\/((?:\\.|[^/])*)\/?|([^\s()]*))/;

function tokenize(input: string): Tok[] {
  const out: Tok[] = [];
  let s = input;
  while ((s = s.trimStart())) {
    if (s[0] === '(' || s[0] === ')') {
      out.push({ t: s[0] });
      s = s.slice(1);
      continue;
    }
    if (s[0] === '-' && s.length > 1 && !/\s/.test(s[1])) {
      out.push({ t: '-' });
      s = s.slice(1);
      continue;
    }
    const kv = s.match(TERM);
    if (kv) {
      const [all, key, op, quoted, regex, plain] = kv;
      out.push({ t: 'term', m: term(key, op as Op, quoted ?? regex ?? plain ?? '', regex !== undefined) });
      s = s.slice(all.length);
      continue;
    }
    if (s[0] === '"') {
      const end = s.indexOf('"', 1);
      const phrase = end < 0 ? s.slice(1) : s.slice(1, end);
      out.push({ t: 'term', m: textMatcher((c) => c.name, phrase, false, ':') });
      s = end < 0 ? '' : s.slice(end + 1);
      continue;
    }
    const word = s.match(/^[^\s()]+/)![0];
    s = s.slice(word.length);
    if (word.toLowerCase() === 'or') out.push({ t: 'or' });
    else if (word.toLowerCase() === 'and' || word === '-') continue; // a lone '-': still typing
    else if (word.startsWith('!')) {
      const exact = word.slice(1).toLowerCase();
      out.push({ t: 'term', m: (c) => c.name.toLowerCase() === exact });
    } else out.push({ t: 'term', m: textMatcher((c) => c.name, word, false, ':') });
  }
  return out;
}

/**
 * Turns a search into a card test. Returns null for an empty search (show everything).
 * Throws SearchError with a readable message when the search can't be understood.
 */
export function parseSearch(input: string): Matcher | null {
  const toks = tokenize(input);
  if (!toks.length) return null;
  let i = 0;
  const all = (ms: Matcher[]): Matcher => (c) => ms.every((m) => m(c));
  const any = (ms: Matcher[]): Matcher => (c) => ms.some((m) => m(c));

  function orExpr(): Matcher {
    const parts = [andExpr()];
    while (toks[i]?.t === 'or') {
      i++;
      parts.push(andExpr());
    }
    return parts.length === 1 ? parts[0] : any(parts);
  }
  function andExpr(): Matcher {
    const parts: Matcher[] = [];
    while (i < toks.length && toks[i].t !== ')' && toks[i].t !== 'or') parts.push(unary());
    return parts.length === 1 ? parts[0] : all(parts);
  }
  function unary(): Matcher {
    const tok = toks[i++];
    if (tok.t === '-') {
      if (i >= toks.length) return () => true; // still typing
      const m = unary();
      return (c) => !m(c);
    }
    if (tok.t === '(') {
      const m = orExpr();
      if (toks[i]?.t === ')') i++;
      return m;
    }
    if (tok.t === 'term') return tok.m;
    throw new SearchError('Unexpected “)”');
  }
  const m = orExpr();
  if (i < toks.length) throw new SearchError('Unexpected “)”');
  return m;
}
