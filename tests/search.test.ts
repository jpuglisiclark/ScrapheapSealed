import { describe, expect, it } from 'vitest';
import { parseSearch } from '../shared/search.ts';
import { card } from './fixtures.ts';

const cards = [
  card({ name: 'Llanowar Elves', typeLine: 'Creature — Elf Druid', manaCost: '{G}', cmc: 1, colors: ['G'], colorIdentity: ['G'], oracleText: '{T}: Add {G}.', power: '1', toughness: '1' }),
  card({ name: 'Lightning Bolt', typeLine: 'Instant', manaCost: '{R}', cmc: 1, colors: ['R'], colorIdentity: ['R'], oracleText: 'Lightning Bolt deals 3 damage to any target.', rarity: 'uncommon' }),
  card({ name: 'Goblin Warchief', typeLine: 'Creature — Goblin Warrior', manaCost: '{1}{R}{R}', cmc: 3, colors: ['R'], colorIdentity: ['R'], power: '2', toughness: '2', rarity: 'rare' }),
  card({ name: 'Boros Guildmage', typeLine: 'Creature — Human Wizard', manaCost: '{R/W}{R/W}', cmc: 2, colors: ['R', 'W'], colorIdentity: ['R', 'W'], power: '2', toughness: '2', oracleText: 'Draw a card.' }),
  card({ name: 'Ornithopter', typeLine: 'Artifact Creature — Thopter', manaCost: '{0}', cmc: 0, power: '0', toughness: '2', rarity: 'mythic' }),
  card({ name: 'Command Tower', typeLine: 'Land', manaCost: '', cmc: 0 }),
];
const find = (q: string) => cards.filter(parseSearch(q)!).map((c) => c.name);

describe('card search', () => {
  it('matches names by default', () => {
    expect(parseSearch('   ')).toBeNull();
    expect(find('bolt')).toEqual(['Lightning Bolt']);
    expect(find('Light')).toEqual(['Lightning Bolt']);
    expect(find('"lightning bolt"')).toEqual(['Lightning Bolt']);
    expect(find('!ornithopter')).toEqual(['Ornithopter']);
  });

  it('understands Scryfall keywords', () => {
    expect(find('name:elves')).toEqual(['Llanowar Elves']);
    expect(find('o:"3 damage"')).toEqual(['Lightning Bolt']);
    expect(find('o:"~ deals"')).toEqual(['Lightning Bolt']);
    expect(find('oracle:/draw(s)? a card/')).toEqual(['Boros Guildmage']);
    expect(find('t:goblin')).toEqual(['Goblin Warchief']);
    expect(find('t:"artifact creature"')).toEqual(['Ornithopter']);
    expect(find('c:r')).toEqual(['Lightning Bolt', 'Goblin Warchief', 'Boros Guildmage']);
    expect(find('c=r')).toEqual(['Lightning Bolt', 'Goblin Warchief']);
    expect(find('c:boros')).toEqual(['Boros Guildmage']);
    expect(find('c:m')).toEqual(['Boros Guildmage']);
    expect(find('c:c')).toEqual(['Ornithopter', 'Command Tower']);
    expect(find('id<=rw t:creature')).toEqual(['Goblin Warchief', 'Boros Guildmage', 'Ornithopter']);
    expect(find('mv>=2')).toEqual(['Goblin Warchief', 'Boros Guildmage']);
    expect(find('pow>=2')).toEqual(['Goblin Warchief', 'Boros Guildmage']);
    expect(find('tou=2 cmc<1')).toEqual(['Ornithopter']);
    expect(find('r>=rare')).toEqual(['Goblin Warchief', 'Ornithopter']);
    expect(find('r:u')).toEqual(['Lightning Bolt']);
    expect(find('m:RR')).toEqual(['Goblin Warchief']);
    expect(find('m:{R/W}')).toEqual(['Boros Guildmage']);
    expect(find('is:land')).toEqual(['Command Tower']);
  });

  it('combines terms with AND, OR, NOT and parentheses', () => {
    expect(find('t:creature -c:r')).toEqual(['Llanowar Elves', 'Ornithopter']);
    expect(find('t:elf or t:goblin')).toEqual(['Llanowar Elves', 'Goblin Warchief']);
    expect(find('(t:elf or t:goblin) mv>1')).toEqual(['Goblin Warchief']);
    expect(find('t:creature and pow>1')).toEqual(['Goblin Warchief', 'Boros Guildmage']);
  });

  it('is forgiving while typing and explains mistakes', () => {
    expect(find('o:')).toHaveLength(cards.length);
    expect(find('t:creature -')).toHaveLength(4);
    expect(() => parseSearch('foo:bar')).toThrow(/Unknown keyword “foo:”/);
    expect(() => parseSearch('c:purple')).toThrow(/Unknown color/);
    expect(() => parseSearch('mv>x')).toThrow(/isn’t a number/);
  });
});

import { typeBreakdown } from '../shared/cards.ts';
describe('type breakdown', () => {
  it('counts card types and creature types', () => {
    const r = typeBreakdown([
      { typeLine: 'Creature — Elf Druid' },
      { typeLine: 'Legendary Artifact Creature — Elf Construct' },
      { typeLine: 'Instant' },
      { typeLine: 'Kindred Instant — Elf' },
      { typeLine: 'Creature — Human Werewolf // Creature — Werewolf' },
      { typeLine: 'Basic Land — Forest' },
    ]);
    expect(r.types).toEqual([['Creature', 3], ['Instant', 2], ['Artifact', 1], ['Land', 1], ['Kindred', 1]]);
    expect(r.legendary).toBe(1);
    expect(r.creatureTypes).toEqual([['Elf', 3], ['Construct', 1], ['Druid', 1], ['Human', 1], ['Werewolf', 1]]);
  });
});
