import { describe, expect, it } from 'vitest';
import { parsePoolImport } from '../shared/importPool.ts';

const names = (es: { count: number; name: string }[]) => es.map((e) => `${e.count} ${e.name}`);

describe('pool import parser', () => {
  it('reads an MTG Arena export with a deck and sideboard', () => {
    const r = parsePoolImport(`About
Name Friday sealed

Deck
2 Shuttle Ace (TRK) 36
1 Captain Jean-Luc Picard (TRK) 7
9 Plains (TRK) 317
8 Island

Sideboard
1 Moopsy (TRK) 207
3 Make It So
`);
    expect(r.hasDeck).toBe(true);
    expect(r.name).toBe('Friday sealed');
    expect(names(r.deck)).toEqual(['2 Shuttle Ace', '1 Captain Jean-Luc Picard', '9 Plains', '8 Island']);
    expect(r.deck[0]).toMatchObject({ set: 'trk', collectorNumber: '36' });
    expect(names(r.sideboard)).toEqual(['1 Moopsy', '3 Make It So']);
  });

  it('reads an MTGO text export: deck, blank line, sideboard', () => {
    const r = parsePoolImport('2 Shuttle Ace\n17 Island\n\n1 Moopsy\n4 Make It So\n');
    expect(r.hasDeck).toBe(true);
    expect(names(r.deck)).toEqual(['2 Shuttle Ace', '17 Island']);
    expect(names(r.sideboard)).toEqual(['1 Moopsy', '4 Make It So']);
  });

  it('reads MTGO "SB:" lines and "2x" counts', () => {
    const r = parsePoolImport('2x Shuttle Ace\nSB: 1 Moopsy\nSB: 3x Make It So');
    expect(names(r.deck)).toEqual(['2 Shuttle Ace']);
    expect(names(r.sideboard)).toEqual(['1 Moopsy', '3 Make It So']);
  });

  it('reads an MTGO .dek file', () => {
    const r = parsePoolImport(`<?xml version="1.0" encoding="utf-8"?>
<Deck xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <Cards CatID="1" Quantity="2" Sideboard="false" Name="Shuttle Ace" />
  <Cards CatID="2" Quantity="1" Sideboard="true" Name="Rules of Acquisition" />
  <Cards CatID="3" Quantity="1" Sideboard="true" Name="I&apos;m a Doctor, Not a . . ." />
</Deck>`);
    expect(r.hasDeck).toBe(true);
    expect(names(r.deck)).toEqual(['2 Shuttle Ace']);
    expect(names(r.sideboard)).toEqual(['1 Rules of Acquisition', "1 I'm a Doctor, Not a . . ."]);
  });

  it('treats a single plain list as just the pool (no deck)', () => {
    const r = parsePoolImport('1 Shuttle Ace\n1 Moopsy\n2 Make It So');
    expect(r.hasDeck).toBe(false);
    expect(r.deck).toEqual([]);
    expect(names(r.sideboard)).toEqual(['1 Shuttle Ace', '1 Moopsy', '2 Make It So']);
  });

  it('treats an Arena "Deck" section with the whole pool (and no sideboard) as just the pool', () => {
    const lines = Array.from({ length: 60 }, (_, i) => `1 Card ${i}`).join('\n');
    const r = parsePoolImport(`Deck\n${lines}`);
    expect(r.hasDeck).toBe(false);
    expect(r.sideboard).toHaveLength(60);
  });

  it('treats a deck of only basics as no deck', () => {
    const r = parsePoolImport('Deck\n17 Island\n\nSideboard\n1 Moopsy');
    expect(r.hasDeck).toBe(false);
  });

  it('explains what went wrong', () => {
    expect(() => parsePoolImport('   ')).toThrow(/No cards found/);
    expect(() => parsePoolImport('Deck\nShuttle Ace')).toThrow(/Couldn’t read this line: “Shuttle Ace”/);
    expect(() => parsePoolImport('500 Island\n\n1 Moopsy')).toThrow(/at most 400/);
  });

  it('finds the deck in an MTGO text export whatever the order (the block closest to 40 cards)', () => {
    const block = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `1 ${prefix} ${i}`).join('\n');
    // MTGO sealed pool export: the unused cards first, then the 40-card deck.
    const r = parsePoolImport(`${block('Spare', 50)}\n6 Mountain\n\n${block('Deck', 23)}\n17 Island\n`);
    expect(r.hasDeck).toBe(true);
    expect(r.deck.reduce((n, e) => n + e.count, 0)).toBe(40);
    expect(r.deck[0].name).toBe('Deck 0');
    expect(r.sideboard[0].name).toBe('Spare 0');
    // Deck first, then the rest, still works.
    const s = parsePoolImport(`${block('Deck', 23)}\n17 Island\n\n${block('Spare', 50)}`);
    expect(s.deck[0].name).toBe('Deck 0');
  });
});
