/**
 * Reads a sealed pool pasted from MTG Arena or MTGO.
 *
 * Supported:
 *  - MTG Arena exports: "Deck" / "Sideboard" sections, lines like
 *    "1 Card Name" or "1 Card Name (TRK) 123". "About" / "Name …" lines are skipped.
 *  - MTGO text exports: the deck and the rest of the pool split by a blank line (in either
 *    order: the block closest to 40 cards is the deck), or "SB: 2 Card Name" lines.
 *  - MTGO .dek files (XML): <Cards Quantity="1" Sideboard="false" Name="…" />
 *
 * The pool is every card in the deck and the sideboard. If the paste has a real deck
 * (a deck section next to a sideboard), that deck is returned so it can be pre-built.
 */

export interface ImportEntry {
  count: number;
  name: string;
  set?: string;
  collectorNumber?: string;
}

export interface ParsedImport {
  deck: ImportEntry[];
  sideboard: ImportEntry[];
  /** True when the paste included a deck to pre-build (not just a list of the pool). */
  hasDeck: boolean;
  /** Deck name from an Arena export's "Name …" line, if any. */
  name?: string;
}

export const MAX_IMPORT_CARDS = 400;

export const BASIC_LAND_NAMES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
const isBasicName = (n: string) => BASIC_LAND_NAMES.includes(n) || /^Snow-Covered (Plains|Island|Swamp|Mountain|Forest)$/.test(n);

const LINE = /^(\d+)\s*x?\s+(.+?)(?:\s+\(([A-Za-z0-9]{2,8})\)(?:\s+([A-Za-z0-9★-]+))?)?\s*$/;

function decodeXml(s: string) {
  return s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function parseDek(text: string): ParsedImport {
  const deck: ImportEntry[] = [];
  const sideboard: ImportEntry[] = [];
  for (const m of text.matchAll(/<Cards\b([^>]*)\/?>/gi)) {
    const attr = (k: string) => m[1].match(new RegExp(`\\b${k}="([^"]*)"`, 'i'))?.[1];
    const name = attr('Name');
    const count = Number(attr('Quantity') ?? 1);
    if (!name || !Number.isFinite(count) || count < 1) continue;
    (attr('Sideboard') === 'true' ? sideboard : deck).push({ count, name: decodeXml(name).trim() });
  }
  return { deck, sideboard, hasDeck: deck.length > 0 && sideboard.length > 0 };
}

export function parsePoolImport(text: string): ParsedImport {
  if (/<Cards\b/i.test(text)) return parseDek(text);

  const blocks: ImportEntry[][] = [[]];
  let section: 'deck' | 'side' | 'skip' | null = null;
  const deck: ImportEntry[] = [];
  const side: ImportEntry[] = [];
  let sawHeader = false;
  let name: string | undefined;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      if (section === 'skip') section = null;
      if (blocks[blocks.length - 1].length) blocks.push([]);
      continue;
    }
    const header = line.toLowerCase().replace(/:$/, '');
    if (['deck', 'main', 'maindeck', 'main deck'].includes(header)) {
      section = 'deck';
      sawHeader = true;
      continue;
    }
    if (header === 'sideboard') {
      section = 'side';
      sawHeader = true;
      continue;
    }
    if (['about', 'commander', 'companion', 'maybeboard'].includes(header)) {
      section = 'skip';
      continue;
    }
    const named = line.match(/^name\s+(.+)$/i);
    if (named) {
      name = named[1].trim();
      continue;
    }
    if (section === 'skip') continue;

    const sb = line.match(/^SB:\s*(.+)$/i);
    const m = (sb ? sb[1] : line).match(LINE);
    if (!m) throw new Error(`Couldn’t read this line: “${line}”`);
    const entry: ImportEntry = { count: Number(m[1]), name: m[2].trim(), set: m[3]?.toLowerCase(), collectorNumber: m[4] };
    if (entry.count < 1) continue;
    if (sb) side.push(entry);
    else if (section === 'deck') deck.push(entry);
    else if (section === 'side') side.push(entry);
    else blocks[blocks.length - 1].push(entry);
  }

  let result: ParsedImport;
  if (sawHeader || side.length) {
    // Arena (Deck/Sideboard) or MTGO with SB: lines. Loose lines before any header count as deck.
    result = { deck: [...blocks.flat(), ...deck], sideboard: side, hasDeck: true };
  } else {
    // Plain MTGO text: the deck and the rest of the pool, split by a blank line. MTGO exports
    // don't agree on the order (a sealed pool's export puts the unused cards first), so the
    // block closest to a 40-card deck is the deck. A single block is just the pool.
    const filled = blocks.filter((b) => b.length);
    if (filled.length >= 2) {
      const size = (b: ImportEntry[]) => b.reduce((n, e) => n + e.count, 0);
      const deckAt = filled.reduce((best, b, i) => (Math.abs(size(b) - 40) < Math.abs(size(filled[best]) - 40) ? i : best), 0);
      result = { deck: filled[deckAt], sideboard: filled.filter((_, i) => i !== deckAt).flat(), hasDeck: true };
    } else result = { deck: [], sideboard: filled.flat(), hasDeck: false };
  }

  // A "deck" with no spells, or a single section far too big to be a 40-card deck, is
  // really just the pool.
  const spells = (es: ImportEntry[]) => es.filter((e) => !isBasicName(e.name)).reduce((n, e) => n + e.count, 0);
  if (spells(result.deck) === 0 || (result.sideboard.length === 0 && spells(result.deck) > 40)) {
    result = { deck: [], sideboard: [...result.deck, ...result.sideboard], hasDeck: false };
  }

  if (name) result.name = name;
  const total = [...result.deck, ...result.sideboard].reduce((n, e) => n + e.count, 0);
  if (total === 0) throw new Error('No cards found. Paste a pool or deck exported from MTG Arena or MTGO.');
  if (total > MAX_IMPORT_CARDS) throw new Error(`That’s ${total} cards; a pool can have at most ${MAX_IMPORT_CARDS}.`);
  return result;
}

export { isBasicName };
