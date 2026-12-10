import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { fakeSet } from './fixtures.ts';

const set = fakeSet();
const names = set.filter((c) => !/Basic/.test(c.typeLine)).map((c) => c.name);
function makeApp(byName = true) {
  const lookups: string[][] = [];
  const app = createApp({
    db: openDb(':memory:'),
    setCode: 'tst',
    cards: {
      fetchSets: async () => [{ code: 'tst', name: 'Test Set', releasedAt: '2024-01-01', setType: 'expansion', iconSvg: '' }],
      fetchSetCards: async () => set,
      fetchBasics: async () => ({}),
      fetchCards: async () => ({}),
      fetchCardsByName: byName
        ? async (ids) => {
            lookups.push(ids.map((i) => i.name));
            return set.filter((c) => ids.some((i) => i.name.toLowerCase() === c.name.toLowerCase()));
          }
        : undefined,
    },
  });
  return { app, lookups };
}

describe('importing a pool', () => {
  it('builds the pool and pre-builds the pasted deck', async () => {
    const { app } = makeApp();
    const deck = names.slice(0, 22);
    const text = `About\nName Thursday Sealed Pool\n\nDeck\n${deck.map((n) => `1 ${n}`).join('\n')}\n10 Plains\n8 Island\n\nSideboard\n${names.slice(22, 60).map((n) => `1 ${n}`).join('\n')}\n2 Island`;
    const r = (await request(app).post('/api/pools/import').send({ text, createdBy: 'Ann' }).expect(201)).body;
    expect(r).toMatchObject({ cardCount: 60, deckBuilt: true, deck: { playerName: 'Ann' } });

    const pool = (await request(app).get(`/api/pools/${r.id}`).expect(200)).body;
    expect(pool).toMatchObject({ boosterType: 'imported', packCount: 0, createdBy: 'Ann', creatorDeckId: r.deck.deckId, name: 'Thursday Sealed Pool' });
    expect(pool.cards).toHaveLength(60); // basics aren't part of the pool
    expect(pool.cards.some((c: any) => c.name === 'Plains' || c.name === 'Island')).toBe(false);

    const d = (await request(app).get(`/api/decks/${r.deck.deckId}`).set('x-deck-token', r.deck.token).expect(200)).body;
    expect(d.main).toHaveLength(22);
    expect(d.main.map((u: string) => pool.cards.find((c: any) => c.uid === u).name)).toEqual(deck);
    expect(d.basics).toEqual({ W: 10, U: 8, B: 0, R: 0, G: 0 }); // sideboard basics ignored
    // The importer is the creator: can rename and share like any pool.
    await request(app).put(`/api/pools/${r.id}`).set('x-deck-token', r.deck.token).send({ name: 'Imported Night' }).expect(200);
  });

  it('a plain list is just the pool, with an empty deck', async () => {
    const { app } = makeApp();
    const r = (await request(app).post('/api/pools/import').send({ text: names.slice(0, 40).map((n) => `1 ${n}`).join('\n'), createdBy: 'Ann' }).expect(201)).body;
    expect(r).toMatchObject({ cardCount: 40, deckBuilt: false });
    const d = (await request(app).get(`/api/decks/${r.deck.deckId}`).set('x-deck-token', r.deck.token)).body;
    expect(d.main).toEqual([]);
  });

  it('copies count: "3 X" gives three separate cards', async () => {
    const { app } = makeApp();
    const r = (await request(app).post('/api/pools/import').send({ text: `3 ${names[0]}\n1 ${names[1]}`, createdBy: 'Ann' }).expect(201)).body;
    const pool = (await request(app).get(`/api/pools/${r.id}`)).body;
    expect(pool.cards.map((c: any) => c.name)).toEqual([names[0], names[0], names[0], names[1]]);
    expect(new Set(pool.cards.map((c: any) => c.uid)).size).toBe(4);
  });

  it('names cards it can’t find, and explains bad input', async () => {
    const { app } = makeApp();
    const bad = await request(app).post('/api/pools/import').send({ text: `1 ${names[0]}\n2 Not A Real Card\n1 Also Fake`, createdBy: 'Ann' }).expect(400);
    expect(bad.body.error).toBe('Couldn’t find these cards: Not A Real Card, Also Fake');
    expect((await request(app).post('/api/pools/import').send({ text: '', createdBy: 'Ann' }).expect(400)).body.error).toMatch(/No cards found/);
    await request(app).post('/api/pools/import').send({ text: `1 ${names[0]}` }).expect(400); // name required (sign-in off)
    expect((await request(app).get('/api/pools')).body).toEqual([]); // nothing half-created
  });

  it('reports a Scryfall outage clearly', async () => {
    const boom = async () => {
      throw Object.assign(new Error('Scryfall request failed (503)'), { status: 503 });
    };
    const app = createApp({ db: openDb(':memory:'), setCode: 'tst', cards: { fetchSets: boom, fetchSetCards: boom, fetchBasics: boom, fetchCards: boom, fetchCardsByName: boom } as any });
    const r = await request(app).post('/api/pools/import').send({ text: '1 Some Card', createdBy: 'Ann' });
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/Couldn’t look up 1 card on Scryfall right now/);
  });
});
