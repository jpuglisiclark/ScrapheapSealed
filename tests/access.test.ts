import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import request from 'supertest';
import { cloudflareAccess } from '../server/access.ts';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { fakeSet } from './fixtures.ts';

// ---- token verification --------------------------------------------------------------
const TEAM = 'scrapheap.cloudflareaccess.com';
const AUD = 'aud-tag-123';
const NOW = 1_800_000_000;

const keypair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const good = keypair();
const other = keypair();
const jwk = { ...(good.publicKey.export({ format: 'jwk' }) as object), kid: 'k1', alg: 'RS256' } as any;

function sign(claims: Record<string, unknown>, opts: { key?: crypto.KeyObject; kid?: string; alg?: string } = {}) {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = enc({ alg: opts.alg ?? 'RS256', kid: opts.kid ?? 'k1', typ: 'JWT' });
  const body = enc({ aud: [AUD], iss: `https://${TEAM}`, email: 'John@Example.com', exp: NOW + 600, iat: NOW, nbf: NOW, ...claims });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), opts.key ?? good.privateKey).toString('base64url');
  return `${head}.${body}.${sig}`;
}
const reqWith = (headers: Record<string, string>) => ({ header: (n: string) => headers[n.toLowerCase()] }) as any;

describe('Cloudflare Access token check', () => {
  let fetches = 0;
  const verify = cloudflareAccess({
    teamDomain: TEAM,
    audience: AUD,
    now: () => NOW,
    fetchKeys: async () => {
      fetches++;
      return [jwk];
    },
  });
  const check = (token: string) => verify(reqWith({ 'cf-access-jwt-assertion': token }));

  it('accepts a valid token and returns the email (lowercased)', async () => {
    expect(await check(sign({}))).toBe('john@example.com');
  });
  it('reads the CF_Authorization cookie too', async () => {
    expect(await verify(reqWith({ cookie: `other=1; CF_Authorization=${sign({})}` }))).toBe('john@example.com');
  });
  it('rejects tokens for another app, another team, expired, or not yet valid', async () => {
    expect(await check(sign({ aud: ['someone-else'] }))).toBeNull();
    expect(await check(sign({ iss: 'https://evil.cloudflareaccess.com' }))).toBeNull();
    expect(await check(sign({ exp: NOW - 3600 }))).toBeNull();
    expect(await check(sign({ nbf: NOW + 3600 }))).toBeNull();
    expect(await check(sign({ email: undefined }))).toBeNull();
  });
  it('rejects forged and malformed tokens', async () => {
    expect(await check(sign({}, { key: other.privateKey }))).toBeNull(); // signed by someone else
    expect(await check(sign({}, { alg: 'none' }))).toBeNull();
    expect(await check('not.a.jwt')).toBeNull();
    expect(await verify(reqWith({}))).toBeNull();
    const t = sign({}).split('.');
    const tampered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(t[1], 'base64url').toString()), email: 'admin@example.com' })).toString('base64url');
    expect(await check(`${t[0]}.${tampered}.${t[2]}`)).toBeNull(); // payload changed after signing
  });
  it("doesn't refetch keys on every unknown key id", async () => {
    const before = fetches;
    for (let i = 0; i < 5; i++) await check(sign({}, { kid: `made-up-${i}` }));
    expect(fetches - before).toBeLessThanOrEqual(1);
  });
});

// ---- signed-in app behaviour ---------------------------------------------------------
const cards = {
  fetchSets: async () => [{ code: 'tst', name: 'Test Set', releasedAt: '2024-01-01', setType: 'expansion', iconSvg: '' }],
  fetchSetCards: async () => fakeSet(),
  fetchBasics: async () => ({}),
  fetchCards: async () => ({}),
};
/** Test sign-in: whoever the `x-test-email` header names. */
const testAuth = async (req: any) => (req.header('x-test-email') as string | undefined) ?? null;

describe('signed-in mode', () => {
  it('requires sign-in for the API', async () => {
    const app = createApp({ db: openDb(':memory:'), cards, setCode: 'tst', auth: testAuth });
    await request(app).get('/api/pools').expect(401);
    await request(app).get('/api/pools').set('x-test-email', 'a@x.com').expect(200);
  });

  it('ties decks to emails: one permanent name, any device, no duplicates, owner-only', async () => {
    const app = createApp({ db: openDb(':memory:'), cards, setCode: 'tst', auth: testAuth });
    const as = (email: string) => ({
      get: (u: string) => request(app).get(u).set('x-test-email', email),
      post: (u: string, b?: object) => request(app).post(u).set('x-test-email', email).send(b),
      put: (u: string, b?: object) => request(app).put(u).set('x-test-email', email).send(b),
    });
    const john = as('john@x.com');
    const bea = as('bea@x.com');

    expect((await john.post('/api/me/sync', { identities: [] }).expect(200)).body).toMatchObject({ authEnabled: true, email: 'john@x.com', displayName: null, decks: [] });

    // A name has to be chosen before opening a pool, and it's permanent.
    await john.post('/api/pools', { createdBy: 'John' }).expect(409);
    await john.put('/api/me', { displayName: '  ' }).expect(400);
    expect((await john.put('/api/me', { displayName: 'John' }).expect(200)).body.displayName).toBe('John');
    await john.put('/api/me', { displayName: 'Johnny' }).expect(409);
    expect((await john.post('/api/me/sync', {})).body.displayName).toBe('John');

    // Pools and decks always use the account name, whatever the request says.
    const { id: poolId } = (await john.post('/api/pools', { createdBy: 'Someone Else' }).expect(201)).body;
    expect((await john.get(`/api/pools/${poolId}`)).body.createdBy).toBe('John');
    const jd = (await john.post(`/api/pools/${poolId}/decks`, { playerName: 'Impostor' }).expect(201)).body;
    expect(jd.playerName).toBe('John');
    expect((await john.put(`/api/decks/${jd.deckId}`, { playerName: 'Renamed' }).expect(200)).body.playerName).toBe('John');

    // Joining again (e.g. from a phone) returns the same deck instead of a new one.
    const again = (await john.post(`/api/pools/${poolId}/decks`, {}).expect(200)).body;
    expect(again.deckId).toBe(jd.deckId);
    expect((await john.get(`/api/pools/${poolId}`)).body.decks).toHaveLength(1);

    // The deck works from any device by email alone (no token), and only for its owner.
    await john.get(`/api/decks/${jd.deckId}`).expect(200);
    await john.put(`/api/decks/${jd.deckId}`, { notes: 'from my phone' }).expect(200);
    await bea.get(`/api/decks/${jd.deckId}`).set('x-deck-token', jd.token).expect(403); // even with the token
    await bea.put(`/api/pools/${poolId}`, { name: 'Mine now' }).expect(403);
    await john.put(`/api/pools/${poolId}`, { name: 'Friday Night' }).expect(200);

    // My decks come back on sync, wherever I sign in.
    const synced = (await john.post('/api/me/sync', {})).body;
    expect(synced.decks).toEqual([{ poolId, deckId: jd.deckId, token: jd.token, playerName: 'John' }]);

    // Results: found by email.
    const uids = (await john.get(`/api/pools/${poolId}`)).body.cards.slice(0, 23).map((c: any) => c.uid);
    await john.put(`/api/decks/${jd.deckId}`, { main: uids, basics: { W: 17 }, submitted: true, rating: 8 }).expect(200);
    await john.get(`/api/pools/${poolId}/results`).expect(200);
    await bea.get(`/api/pools/${poolId}/results`).expect(403);

    // Signed in, deleting goes by email too: Bea (not the creator) can't, even with John's token.
    await bea.post('/api/me/sync', {});
    await request(app).delete(`/api/pools/${poolId}`).set('x-test-email', 'bea@x.com').set('x-deck-token', jd.token).expect(403);

    // Bea must choose her own name too before joining.
    await bea.post(`/api/pools/${poolId}/decks`, {}).expect(409);
    await bea.put('/api/me', { displayName: 'Bea' }).expect(200);
    expect((await bea.post(`/api/pools/${poolId}/decks`, {}).expect(201)).body.playerName).toBe('Bea');
  });

  it('claims decks made before sign-in when their browser signs in', async () => {
    const db = openDb(':memory:');
    const before = createApp({ db, cards, setCode: 'tst' }); // sign-in off
    const { id: poolId } = (await request(before).post('/api/pools').send({ createdBy: 'John' })).body;
    const old = (await request(before).post(`/api/pools/${poolId}/decks`).send({ playerName: 'John' })).body;

    const after = createApp({ db, cards, setCode: 'tst', auth: testAuth }); // sign-in on
    // Someone else holding no token can't touch it.
    await request(after).get(`/api/decks/${old.deckId}`).set('x-test-email', 'bea@x.com').expect(403);
    // The browser that held the token signs in and syncs: the deck becomes John's.
    const synced = (await request(after).post('/api/me/sync').set('x-test-email', 'john@x.com').send({ identities: [{ deckId: old.deckId, token: old.token }] })).body;
    expect(synced.decks.map((d: any) => d.deckId)).toEqual([old.deckId]);
    // No name yet: they'll be asked, with their old deck's name suggested.
    expect(synced).toMatchObject({ displayName: null, suggestedName: 'John' });
    await request(after).put('/api/me').set('x-test-email', 'john@x.com').send({ displayName: 'Jonathan' }).expect(200);
    // Choosing a name renames their earlier deck and the pool they opened.
    const pool = (await request(after).get(`/api/pools/${poolId}`).set('x-test-email', 'john@x.com')).body;
    expect(pool.createdBy).toBe('Jonathan');
    expect(pool.decks.map((d: any) => d.playerName)).toEqual(['Jonathan']);
    // From now on it's John's on any device, and nobody else's even with the old token.
    await request(after).get(`/api/decks/${old.deckId}`).set('x-test-email', 'john@x.com').expect(200);
    await request(after).get(`/api/decks/${old.deckId}`).set('x-test-email', 'bea@x.com').set('x-deck-token', old.token).expect(403);
    // And John, as the creator, can rename the pool.
    await request(after).put(`/api/pools/${poolId}`).set('x-test-email', 'john@x.com').send({ name: 'Old Pool' }).expect(200);
  });

  it('with sign-in off, /api/me/sync just says so', async () => {
    const app = createApp({ db: openDb(':memory:'), cards, setCode: 'tst' });
    expect((await request(app).post('/api/me/sync').send({})).body).toEqual({ authEnabled: false });
  });

  it('site owners (ADMIN_EMAILS) can delete any pool, or all of them', async () => {
    const app = createApp({ db: openDb(':memory:'), cards, setCode: 'tst', auth: testAuth, adminEmails: ['Owner@X.com'] });
    const as = (email: string) => ({
      post: (u: string, b?: object) => request(app).post(u).set('x-test-email', email).send(b),
      put: (u: string, b?: object) => request(app).put(u).set('x-test-email', email).send(b),
      del: (u: string) => request(app).delete(u).set('x-test-email', email),
    });
    const owner = as('owner@x.com');
    const bea = as('bea@x.com');
    await owner.put('/api/me', { displayName: 'Owner' });
    await bea.put('/api/me', { displayName: 'Bea' });
    expect((await owner.post('/api/me/sync', {})).body.isAdmin).toBe(true);
    expect((await bea.post('/api/me/sync', {})).body.isAdmin).toBe(false);

    const make = async () => {
      const { id } = (await bea.post('/api/pools', {}).expect(201)).body;
      await bea.post(`/api/pools/${id}/decks`, {}).expect(201);
      return id;
    };
    const a = await make();
    await make();
    await make();
    // The owner can delete a pool they didn't create; others can't delete all.
    await owner.del(`/api/pools/${a}`).expect(204);
    await bea.del('/api/pools').expect(403);
    expect((await owner.del('/api/pools').expect(200)).body).toEqual({ deleted: 2 });
    expect((await request(app).get('/api/pools').set('x-test-email', 'bea@x.com')).body).toEqual([]);
    // Accounts and names survive.
    expect((await bea.post('/api/me/sync', {})).body.displayName).toBe('Bea');
  });

  it('ADMIN_EMAILS does nothing without sign-in', async () => {
    const app = createApp({ db: openDb(':memory:'), cards, setCode: 'tst', adminEmails: ['owner@x.com'] });
    await request(app).delete('/api/pools').set('x-test-email', 'owner@x.com').expect(403);
  });
});
