import { describe, expect, it } from 'vitest';
import { groupBasics, sortedColumns, moveCards, basicCard, basicsFromLayout, mainFromLayout, moveCard, nextBasicId, placeCard, reconcileLayout, removeCard } from '../shared/layout.ts';
import { emptyBasics, type Layout, type Pool, type PoolCard } from '../shared/types.ts';
import { card } from './fixtures.ts';

const pc = (uid: string, p: Parameters<typeof card>[0]): PoolCard => ({ ...card(p), uid, foil: false, pack: 1 });
const pool: Pool = {
  id: 'p', setCode: 't', setName: 'T', boosterType: 'play', packCount: 1, createdBy: '', createdAt: '', name: null, creatorDeckId: null,
  basicLands: { G: card({ name: 'Forest', typeLine: 'Basic Land — Forest', image: 'forest.jpg' }) },
  cards: [
    pc('a', { name: 'Two Drop', colors: ['G'], manaCost: '{1}{G}', cmc: 2 }),
    pc('b', { name: 'Three Drop', colors: ['G'], manaCost: '{2}{G}', cmc: 3 }),
    pc('c', { name: 'Other Two', colors: ['R'], manaCost: '{1}{R}', cmc: 2 }),
    pc('d', { name: 'Gate', typeLine: 'Land', manaCost: '', cmc: 0 }),
  ],
};
const get = (u: string) => (u.startsWith('basic-') ? basicCard(pool, u) : pool.cards.find((c) => c.uid === u)!);

describe('layout', () => {
  it('builds a default layout: deck by mana value with basics, sideboard by color', () => {
    const l = reconcileLayout(pool, ['a', 'b'], { ...emptyBasics(), G: 2 }, null);
    expect(l.deck).toEqual([['a'], ['b'], ['basic-G-1', 'basic-G-2']]);
    expect(l.side).toEqual([['c'], ['d']]);
    expect(basicCard(pool, 'basic-G-1').image).toBe('forest.jpg');
    expect(basicCard(pool, 'basic-W-1').name).toBe('Plains');
  });

  it('keeps a saved arrangement but fixes it to match the real deck', () => {
    const saved: Layout = { deck: [['b', 'a', 'c', 'basic-G-1', 'basic-G-2', 'a']], side: [['zzz']] };
    const l = reconcileLayout(pool, ['a', 'b'], { ...emptyBasics(), G: 1 }, saved);
    expect(l.deck).toEqual([['b', 'a', 'basic-G-1']]);
    expect(l.side.flat().sort()).toEqual(['c', 'd']);
  });

  it('moves cards anywhere, including within a pile, across zones, and into a new pile', () => {
    let l: Layout = { deck: [['a', 'b']], side: [['c'], ['d']] };
    l = moveCard(l, 'a', { zone: 'deck', col: 0, index: 2 });
    expect(l.deck).toEqual([['b', 'a']]);
    l = moveCard(l, 'c', { zone: 'deck', col: 0, index: 1 });
    expect(l).toEqual({ deck: [['b', 'c', 'a']], side: [[], ['d']] });
    l = moveCard(l, 'a', { zone: 'deck', newCol: 0 });
    expect(l.deck).toEqual([['a'], ['b', 'c']]);
    l = moveCard(l, 'a', { zone: 'side', col: 0, index: 0 });
    // the emptied pile keeps its slot so the pile after it doesn't move
    expect(l).toEqual({ deck: [[], ['b', 'c']], side: [['a'], ['d']] });
  });

  it('removes basics dropped into the sideboard', () => {
    const l = moveCard({ deck: [['basic-G-1', 'a']], side: [] }, 'basic-G-1', { zone: 'side', col: 0, index: 0 });
    expect(l).toEqual({ deck: [['a']], side: [] });
  });

  it('places clicked cards in the matching pile and new basics with their color', () => {
    let l: Layout = { deck: [['a'], ['basic-G-1']], side: [['b', 'c']] };
    l = placeCard(l, 'deck', get('c'), 'cmc', get);
    expect(l.deck).toEqual([['c', 'a'], ['basic-G-1']]);
    l = placeCard(l, 'deck', get('b'), 'cmc', get);
    // b (3 mana) has no pile: a new one goes between the 2-drops and the lands
    expect(l.deck).toEqual([['c', 'a'], ['b'], ['basic-G-1']]);
    l = placeCard(l, 'deck', basicCard(pool, nextBasicId(l, 'G')), 'cmc', get);
    expect(l.deck[2]).toEqual(['basic-G-1', 'basic-G-2']);
    expect(basicsFromLayout(l).G).toBe(2);
    expect(mainFromLayout(l)).toEqual(['c', 'a', 'b']);
    expect(removeCard(l, 'b').deck).toEqual([['c', 'a'], [], ['basic-G-1', 'basic-G-2']]); // its slot stays
    expect(removeCard(removeCard(l, 'basic-G-1'), 'basic-G-2').deck).toEqual([['c', 'a'], ['b']]); // trailing empty slot dropped
    expect(removeCard(l, 'basic-G-1').deck[2]).toEqual(['basic-G-2']);
  });

  it('moves a group of cards together, from several piles and zones', () => {
    const l: Layout = { deck: [['a', 'b', 'basic-G-1'], ['x']], side: [['c', 'd'], ['e']] };
    // into the middle of a pile, counting positions as they were before the move
    expect(moveCards(l, ['a', 'c', 'e'], { zone: 'deck', col: 0, index: 2 })).toEqual({ deck: [['b', 'a', 'c', 'e', 'basic-G-1'], ['x']], side: [['d']] });
    // into a new pile
    expect(moveCards(l, ['b', 'x'], { zone: 'deck', newCol: 2 })).toEqual({ deck: [['a', 'basic-G-1'], [], ['b', 'x']], side: [['c', 'd'], ['e']] });
    // onto an empty slot well past the last pile: the gap stays as empty piles
    expect(moveCards(l, ['e'], { zone: 'deck', col: 4, index: 0 })).toEqual({ deck: [['a', 'b', 'basic-G-1'], ['x'], [], [], ['e']], side: [['c', 'd']] });
    // moving a whole pile leaves its old slot empty and nothing else moves
    expect(moveCards(l, ['a', 'b', 'basic-G-1'], { zone: 'deck', col: 2, index: 0 })).toEqual({ deck: [[], ['x'], ['a', 'b', 'basic-G-1']], side: [['c', 'd'], ['e']] });
    // to the sideboard: basics are dropped
    expect(moveCards(l, ['a', 'basic-G-1'], { zone: 'side', col: 1, index: 1 })).toEqual({ deck: [['b'], ['x']], side: [['c', 'd'], ['e', 'a']] });
  });

  it('sorts by rarity: mythic, rare, uncommon, common piles', () => {
    const r = (uid: string, rarity: any, cmc: number) => ({ ...pc(uid, { name: uid, rarity, cmc }) });
    const cards = [r('c1', 'common', 2), r('m1', 'mythic', 5), r('u1', 'uncommon', 1), r('r1', 'rare', 3), r('c2', 'common', 1)];
    expect(sortedColumns(cards, 'rarity')).toEqual([['m1'], ['r1'], ['u1'], ['c2', 'c1']]);
  });

  it('clicked cards land in mana value order, using an empty slot in the right spot', () => {
    const mk = (uid: string, cmc: number) => pc(uid, { name: uid, cmc });
    const cards = Object.fromEntries(['one', 'two', 'four', 'five', 'six', 'three', 'twoB'].map((u, i) => [u, mk(u, [1, 2, 4, 5, 6, 3, 2][i])]));
    const g = (u: string) => cards[u];
    let l: Layout = { deck: [['one'], [], ['four'], ['six']], side: [] };
    l = placeCard(l, 'deck', g('three'), 'cmc', g); // empty slot between 1 and 4 is used
    expect(l.deck).toEqual([['one'], ['three'], ['four'], ['six']]);
    l = placeCard(l, 'deck', g('five'), 'cmc', g); // no gap between 4 and 6: piles to the right shift
    expect(l.deck).toEqual([['one'], ['three'], ['four'], ['five'], ['six']]);
    l = placeCard(l, 'deck', g('two'), 'cmc', g);
    expect(l.deck).toEqual([['one'], ['two'], ['three'], ['four'], ['five'], ['six']]);
    l = placeCard(l, 'deck', g('twoB'), 'cmc', g); // joins its pile, ordered by mana value then name
    expect(l.deck[1]).toEqual(['two', 'twoB']);
  });

  it('groups basics of the same color in a pile into one entry', () => {
    expect(groupBasics(['a', 'basic-U-1', 'b', 'basic-U-2', 'basic-W-1', 'basic-U-3'])).toEqual([
      { uid: 'a', ids: ['a'] },
      { uid: 'basic-U-1', ids: ['basic-U-1', 'basic-U-2', 'basic-U-3'] },
      { uid: 'b', ids: ['b'] },
      { uid: 'basic-W-1', ids: ['basic-W-1'] },
    ]);
  });

  it('titles pools with the creator\u2019s name', async () => {
    const { poolTitle } = await import('../shared/types.ts');
    expect(poolTitle({ createdBy: 'John', name: 'Friday Night' })).toBe('John\u2019s Friday Night Pool');
    expect(poolTitle({ createdBy: 'James', name: null })).toBe('James\u2019 Untitled Pool');
    const { cleanPoolName } = await import('../shared/types.ts');
    expect(cleanPoolName('  Friday Night pool ')).toBe('Friday Night');
    expect(cleanPoolName('Whirlpool')).toBe('Whirlpool');
    expect(cleanPoolName('Pool')).toBe('');
  });
});
