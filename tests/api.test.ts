import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { card, fakeSet } from './fixtures.ts';

function setup() {
  let fetches = 0;
  const app = createApp({
    db: openDb(':memory:'),
    setCode: 'tst',
    cards: {
      fetchCards: async () => ({}),
      fetchBasics: async () => ({ W: card({ name: 'Plains', typeLine: 'Basic Land — Plains', manaCost: '', cmc: 0 }) }),
      fetchSets: async () => [{ code: 'tst', name: 'Test Set', releasedAt: '2024-01-01', setType: 'expansion', iconSvg: '' }],
      fetchSetCards: async () => {
        fetches++;
        return fakeSet();
      },
    },
  });
  return { app, fetches: () => fetches };
}

describe('API', () => {
  it('runs the full flow: create pool, join, build, submit, compare', async () => {
    const { app, fetches } = setup();
    const config = (await request(app).get('/api/config').expect(200)).body;
    expect(config.set.code).toBe('tst');
    expect(config.sets.map((x: any) => [x.code, x.boosterType])).toEqual([['tst', 'draft']]); // released before 2024: draft boosters
    // Unknown sets are refused; the booster type comes from the set, not the request.
    await request(app).post('/api/pools').send({ setCode: 'xyz', createdBy: 'Ann' }).expect(400);
    const created = await request(app).post('/api/pools').send({ setCode: 'tst', boosterType: 'play', createdBy: 'Ann', packCount: 6 }).expect(201);
    const poolId = created.body.id;

    const pool = (await request(app).get(`/api/pools/${poolId}`).expect(200)).body;
    expect(pool.cards).toHaveLength(84);
    expect(pool.boosterType).toBe('draft');
    expect(pool.basicLands.W.name).toBe('Plains');
    expect(pool.decks).toEqual([]);

    const ann = (await request(app).post(`/api/pools/${poolId}/decks`).send({ playerName: 'Ann' }).expect(201)).body;
    const bob = (await request(app).post(`/api/pools/${poolId}/decks`).send({ playerName: 'Bob' }).expect(201)).body;

    // Pools start unnamed; the first player to join (the opener) is the creator and can rename it
    expect((await request(app).get(`/api/pools/${poolId}`)).body).toMatchObject({ name: null, creatorDeckId: ann.deckId });
    await request(app).put(`/api/pools/${poolId}`).set('x-deck-token', bob.token).send({ name: 'Bob was here' }).expect(403);
    await request(app).put(`/api/pools/${poolId}`).send({ name: 'No token' }).expect(403);
    await request(app).put(`/api/pools/${poolId}`).set('x-deck-token', ann.token).send({ name: '   ' }).expect(400);
    
    const renamed = await request(app).put(`/api/pools/${poolId}`).set('x-deck-token', ann.token).send({ name: '  Friday Night Pool ' }).expect(200);
    expect(renamed.body.name).toBe('Friday Night Pool');

    // Can't edit someone else's deck
    await request(app).put(`/api/decks/${ann.deckId}`).set('x-deck-token', bob.token).send({ main: [] }).expect(403);

    const uids = pool.cards.slice(0, 23).map((c: any) => c.uid);
    const saved = await request(app)
      .put(`/api/decks/${ann.deckId}`)
      .set('x-deck-token', ann.token)
      .send({ main: [...uids, 'bogus', uids[0]], basics: { W: 9, U: 8, B: -3 }, layout: { deck: [[uids[0], 'basic-W-1']], side: 'junk' } })
      .expect(200);
    expect(saved.body.layout).toEqual({ deck: [[uids[0], 'basic-W-1']], side: [] });
    expect(saved.body.main).toEqual(uids);
    expect(saved.body.basics).toEqual({ W: 9, U: 8, B: 0, R: 0, G: 0 });

    // Decks under 40 cards can't be submitted (23 + 17 = 40 is fine)
    const bobUids = pool.cards.slice(0, 22).map((c: any) => c.uid);
    const small = await request(app)
      .put(`/api/decks/${bob.deckId}`)
      .set('x-deck-token', bob.token)
      .send({ main: bobUids, basics: { G: 17 }, submitted: true })
      .expect(400);
    expect(small.body.error).toBe('Your deck must have a minimum of 40 cards in it.');

    // Results are locked until you submit
    await request(app).get(`/api/pools/${poolId}/results`).expect(403);
    await request(app).get(`/api/pools/${poolId}/results`).set('x-deck-token', ann.token).expect(403);

    await request(app).put(`/api/decks/${ann.deckId}`).set('x-deck-token', ann.token).send({ submitted: true, rating: 11 }).expect(400);
    const sub = await request(app).put(`/api/decks/${ann.deckId}`).set('x-deck-token', ann.token).send({ submitted: true, rating: 7 }).expect(200);
    expect(sub.body.rating).toBe(7);
    expect(sub.body.changedSinceSubmit).toBe(false);
    // A submitted deck can be edited without un-submitting it; the results keep the submitted version.
    const edited = (await request(app).put(`/api/decks/${ann.deckId}`).set('x-deck-token', ann.token).send({ main: [] }).expect(200)).body;
    expect(edited.submittedAt).toBe(sub.body.submittedAt);
    expect(edited.changedSinceSubmit).toBe(true);
    const restored = (await request(app).put(`/api/decks/${ann.deckId}`).set('x-deck-token', ann.token).send({ main: sub.body.main }).expect(200)).body;
    expect(restored.changedSinceSubmit).toBe(false);

    const results = (await request(app).get(`/api/pools/${poolId}/results`).set('x-deck-token', ann.token).expect(200)).body;
    expect(results.decks.map((d: any) => d.playerName)).toEqual(['Ann']); // Bob hasn't submitted

    const lobby = (await request(app).get(`/api/pools/${poolId}`).expect(200)).body;
    expect(lobby.decks.map((d: any) => [d.playerName, !!d.submittedAt, d.mainCount])).toEqual([
      ['Ann', true, 23],
      ['Bob', false, 0],
    ]);
    expect(JSON.stringify(lobby)).not.toContain(ann.token);

    // A second pool from the same set uses the cached card list
    await request(app).post('/api/pools').send({ createdBy: 'Cy' }).expect(201);
    expect(fetches()).toBe(1);

    const list = (await request(app).get('/api/pools').expect(200)).body;
    expect(list.map((p: any) => p.createdBy)).toEqual(['Cy', 'Ann']);
    expect(list.map((p: any) => p.name)).toEqual([null, 'Friday Night Pool']);
    expect(list[1].creatorDeckId).toBe(ann.deckId);

    // Only the creator can delete a pool; it takes everyone's decks with it.
    await request(app).delete(`/api/pools/${poolId}`).set('x-deck-token', bob.token).expect(403);
    await request(app).delete(`/api/pools/${poolId}`).expect(403);
    await request(app).delete(`/api/pools/${poolId}`).set('x-deck-token', ann.token).expect(204);
    await request(app).get(`/api/pools/${poolId}`).expect(404);
    await request(app).get(`/api/decks/${bob.deckId}`).set('x-deck-token', bob.token).expect(404);
    expect((await request(app).get('/api/pools')).body.map((p: any) => p.createdBy)).toEqual(['Cy']);
    expect(list[1].players.map((p: any) => [p.playerName, p.submitted])).toEqual([
      ['Ann', true],
      ['Bob', false],
    ]);
  });

  it('validates input', async () => {
    const { app } = setup();
    await request(app).post('/api/pools').send({}).expect(400);
    await request(app).post('/api/pools').send({ createdBy: 'A', packCount: 50 }).expect(400);
    await request(app).get('/api/pools/missing').expect(404);
  });

  it('keeps working when Scryfall is down: saved data is used', async () => {
    const db = openDb(':memory:');
    let down = false;
    const boom = async () => {
      throw Object.assign(new Error('Scryfall request failed (503)'), { status: 503 });
    };
    const source = {
      fetchSets: async () => (down ? boom() : [{ code: 'tst', name: 'Test Set', releasedAt: '2024-01-01', setType: 'expansion', iconSvg: '' }]),
      fetchSetCards: async () => (down ? boom() : fakeSet()),
      fetchBasics: async () => (down ? boom() : {}),
      fetchCards: async () => ({}),
    };
    // Up once (data saved, then considered stale immediately), then down.
    const app = createApp({ db, setCode: 'tst', cards: source as any, setCacheMs: 0 });
    await request(app).post('/api/pools').send({ createdBy: 'A' }).expect(201);
    down = true;
    expect((await request(app).get('/api/config').expect(200)).body.set.name).toBe('Test Set');
    await request(app).post('/api/pools').send({ createdBy: 'B' }).expect(201);
  });

  it('shows the set even if Scryfall has never been reachable', async () => {
    const boom = async () => {
      throw Object.assign(new Error('down'), { status: 503 });
    };
    const app = createApp({ db: openDb(':memory:'), setCode: 'trk', cards: { fetchSets: boom, fetchSetCards: boom, fetchBasics: boom, fetchCards: boom } as any });
    expect((await request(app).get('/api/config').expect(200)).body.set).toMatchObject({ code: 'trk', name: 'Star Trek' });
    // Opening a pool needs card data, so that still fails, with a clear error rather than hanging.
    const r = await request(app).post('/api/pools').send({ createdBy: 'A' });
    expect(r.status).toBeGreaterThanOrEqual(500);
  });

  it('opens pools from any listed set, defaulting to the configured one', async () => {
    const sets = [
      { code: 'new', name: 'New Set', releasedAt: '2025-06-01', setType: 'expansion', iconSvg: '' },
      { code: 'old', name: 'Old Set', releasedAt: '2019-01-01', setType: 'expansion', iconSvg: '' },
    ];
    const asked: string[] = [];
    const app = createApp({
      db: openDb(':memory:'),
      setCode: 'new',
      cards: {
        fetchSets: async () => sets,
        fetchSetCards: async (code) => {
          asked.push(code);
          return fakeSet();
        },
        fetchBasics: async () => ({}),
        fetchCards: async () => ({}),
      },
    });
    const config = (await request(app).get('/api/config')).body;
    expect(config.set.code).toBe('new');
    expect(config.sets.map((x: any) => `${x.code}:${x.boosterType}`)).toEqual(['new:play', 'old:draft']);
    const a = (await request(app).post('/api/pools').send({ createdBy: 'A' }).expect(201)).body.id;
    const b = (await request(app).post('/api/pools').send({ createdBy: 'A', setCode: 'old' }).expect(201)).body.id;
    const pa = (await request(app).get(`/api/pools/${a}`)).body;
    const pb = (await request(app).get(`/api/pools/${b}`)).body;
    expect([pa.setName, pa.boosterType]).toEqual(['New Set', 'play']);
    expect([pb.setName, pb.boosterType]).toEqual(['Old Set', 'draft']);
    expect(asked).toEqual(['new', 'old']);
  });

  it('serves share links with a preview card that send people on to the pool', async () => {
    const { app } = setup();
    const { id } = (await request(app).post('/api/pools').send({ createdBy: 'Jess' }).expect(201)).body;
    const page = await request(app).get(`/s/${id}`).set('Host', 'sealed.example.com').set('X-Forwarded-Proto', 'https').expect(200);
    expect(page.text.match(/og:title" content="([^"]*)"/)?.[1]).toBe('Jess’ Untitled Pool');
    expect(page.text).toContain('content="https://sealed.example.com/s/preview.png"');
    expect(page.text).toContain(`url=/p/${id}`);
    const img = await request(app).get('/s/preview.png').expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect((await request(app).get('/s/nope').expect(200)).text).toContain('Scrapheap Sealed');
  });

  it('keeps saved builds private to the deck owner, even after submitting', async () => {
    const { app } = setup();
    const { id } = (await request(app).post('/api/pools').send({ createdBy: 'Ann' }).expect(201)).body;
    const ann = (await request(app).post(`/api/pools/${id}/decks`).send({ playerName: 'Ann' }).expect(201)).body;
    const pool = (await request(app).get(`/api/pools/${id}`)).body;
    const uids = pool.cards.map((c: any) => c.uid);
    const put = (body: any) => request(app).put(`/api/decks/${ann.deckId}`).set('x-deck-token', ann.token).send(body);

    const layout = { deck: [uids.slice(0, 40)], side: [uids.slice(40)] };
    const saved = (await put({ builds: [{ name: '  Aggro   build ', layout, notes: 'go wide' }] }).expect(200)).body;
    expect(saved.builds).toHaveLength(1);
    expect(saved.builds[0]).toMatchObject({ name: 'Aggro build', notes: 'go wide', layout });
    expect(saved.main).toEqual([]); // saving a build doesn't change the deck

    await put({ builds: [{ name: '', layout }] }).expect(400);
    await put({ builds: Array.from({ length: 21 }, (_, i) => ({ name: `B${i}`, layout })) }).expect(400);

    await put({ main: uids.slice(0, 40), layout, submitted: true, rating: 5 }).expect(200);
    const again = (await put({ builds: [...saved.builds, { name: 'Control', layout }] }).expect(200)).body;
    expect(again.builds.map((b: any) => b.name)).toEqual(['Aggro build', 'Control']);
    expect(again.builds[0].id).toBe(saved.builds[0].id);

    const results = (await request(app).get(`/api/pools/${id}/results`).set('x-deck-token', ann.token).expect(200)).body;
    expect(results.decks[0].builds).toBeUndefined();
  });

  it('keeps the last submitted version in the results while a player edits again', async () => {
    const { app } = setup();
    const { id } = (await request(app).post('/api/pools').send({ createdBy: 'Ann' }).expect(201)).body;
    const ann = (await request(app).post(`/api/pools/${id}/decks`).send({ playerName: 'Ann' }).expect(201)).body;
    const bob = (await request(app).post(`/api/pools/${id}/decks`).send({ playerName: 'Bob' }).expect(201)).body;
    const uids = (await request(app).get(`/api/pools/${id}`)).body.cards.map((c: any) => c.uid);
    const put = (who: any, body: any) => request(app).put(`/api/decks/${who.deckId}`).set('x-deck-token', who.token).send(body);
    const results = (who: any) => request(app).get(`/api/pools/${id}/results`).set('x-deck-token', who.token);

    await put(ann, { main: uids.slice(0, 40), notes: 'v1', submitted: true, rating: 6 }).expect(200);
    await put(bob, { main: uids.slice(40, 80), submitted: true, rating: 4 }).expect(200);

    // Ann reopens and changes her deck: Bob still sees her submitted version.
    await put(ann, { submitted: false }).expect(200);
    await put(ann, { main: uids.slice(1, 41), notes: 'v2 draft' }).expect(200);
    let seen = (await results(bob).expect(200)).body.decks.find((d: any) => d.id === ann.deckId);
    expect(seen.main).toEqual(uids.slice(0, 40));
    expect(seen.notes).toBe('v1');
    expect(seen.submittedAt).not.toBeNull();
    // ...and Ann can still see the results while editing.
    await results(ann).expect(200);
    const list = (await request(app).get('/api/pools')).body.find((p: any) => p.id === id);
    expect(list.players.map((p: any) => [p.playerName, p.submitted, p.inResults])).toEqual([['Ann', false, true], ['Bob', true, true]]);

    // Submitting again replaces it.
    await put(ann, { submitted: true, rating: 7 }).expect(200);
    seen = (await results(bob).expect(200)).body.decks.find((d: any) => d.id === ann.deckId);
    expect([seen.main, seen.notes, seen.rating]).toEqual([uids.slice(1, 41), 'v2 draft', 7]);
  });

  it('lets players who submitted comment on submitted decks', async () => {
    const { app } = setup();
    const { id } = (await request(app).post('/api/pools').send({ createdBy: 'Ann' }).expect(201)).body;
    const join = async (n: string) => (await request(app).post(`/api/pools/${id}/decks`).send({ playerName: n }).expect(201)).body;
    const [ann, bob, cat] = [await join('Ann'), await join('Bob'), await join('Cat')];
    const uids = (await request(app).get(`/api/pools/${id}`)).body.cards.map((c: any) => c.uid);
    for (const who of [ann, bob]) await request(app).put(`/api/decks/${who.deckId}`).set('x-deck-token', who.token).send({ main: uids.slice(0, 40), submitted: true, rating: 5 }).expect(200);
    const post = (who: any, body: any) => request(app).post(`/api/pools/${id}/comments`).set('x-deck-token', who.token).send(body);

    const c1 = (await post(bob, { deckId: ann.deckId, text: '  Love the splash  ' }).expect(201)).body;
    expect(c1).toMatchObject({ deckId: ann.deckId, authorDeckId: bob.deckId, authorName: 'Bob', text: 'Love the splash' });
    await post(ann, { deckId: ann.deckId, text: 'Thanks!' }).expect(201);
    await post(cat, { deckId: ann.deckId, text: 'Not submitted yet' }).expect(403); // results are locked for Cat
    await post(bob, { deckId: cat.deckId, text: 'Cat has no submitted deck' }).expect(404);
    await post(bob, { deckId: ann.deckId, text: '   ' }).expect(400);
    await post(bob, { deckId: ann.deckId, text: 'x'.repeat(1001) }).expect(400);

    const results = (await request(app).get(`/api/pools/${id}/results`).set('x-deck-token', ann.token).expect(200)).body;
    expect(results.comments.map((c: any) => `${c.authorName}: ${c.text}`)).toEqual(['Bob: Love the splash', 'Ann: Thanks!']);

    await request(app).delete(`/api/comments/${c1.id}`).set('x-deck-token', ann.token).expect(403); // not Ann's comment
    await request(app).delete(`/api/comments/${c1.id}`).set('x-deck-token', bob.token).expect(204);
    const after = (await request(app).get(`/api/pools/${id}/comments`).set('x-deck-token', bob.token).expect(200)).body;
    expect(after.map((c: any) => c.text)).toEqual(['Thanks!']);

    // Deleting the pool removes its comments too.
    await request(app).delete(`/api/pools/${id}`).set('x-deck-token', ann.token).expect(204);
  });
});
