import path from 'node:path';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import fs from 'node:fs';
import { parseCollation } from '../shared/collation.ts';
import { cloudflareAccess } from './access.ts';
import * as scryfall from './scryfall.ts';

// Settings can live in a .env file next to package.json (handy on Windows), e.g.
//   CF_ACCESS_TEAM_DOMAIN=yourteam.cloudflareaccess.com
//   CF_ACCESS_AUD=<Application Audience (AUD) Tag>
if (fs.existsSync('.env')) process.loadEnvFile('.env');

const port = Number(process.env.PORT ?? 3001);
const db = openDb(process.env.DB_PATH ?? path.resolve('data/sealed.db'));
const setCode = process.env.SET_CODE ?? 'trk';
// Exact booster collations: server/collations/<set code>.txt (Draftmancer format).
const collationDir = path.resolve('server/collations');
const collations = Object.fromEntries(
  (fs.existsSync(collationDir) ? fs.readdirSync(collationDir) : [])
    .filter((f) => f.endsWith('.txt'))
    .map((f) => [path.basename(f, '.txt').toLowerCase(), parseCollation(fs.readFileSync(path.join(collationDir, f), 'utf8'))]),
);
for (const [code, c] of Object.entries(collations)) console.log(`Booster collation for ${code.toUpperCase()}: ${c.name}`);

// Sign-in through Cloudflare Access, when configured (see README).
const team = process.env.CF_ACCESS_TEAM_DOMAIN;
const aud = process.env.CF_ACCESS_AUD;
if (!!team !== !!aud) throw new Error('Set both CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD (or neither).');
const auth = team && aud ? cloudflareAccess({ teamDomain: team, audience: aud }) : undefined;
console.log(auth ? `Sign-in: Cloudflare Access (${team})` : 'Sign-in: off (decks are tied to the browser)');
const owners = (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim()).filter(Boolean);
if (owners.length) console.log(auth ? `Site owners: ${owners.join(', ')}` : 'ADMIN_EMAILS is set but sign-in is off, so it has no effect');

const app = createApp({
  db,
  cards: scryfall,
  setCode,
  collations,
  auth,
  // Site owners: comma-separated emails in ADMIN_EMAILS (e.g. in .env). Needs sign-in to be on.
  adminEmails: (process.env.ADMIN_EMAILS ?? '').split(','),
  // Serve the built web app (from `npm run build`) when it exists. During `npm run dev` the
  // site is served by Vite on port 5173 instead, so this is harmless there.
  staticDir: path.resolve('dist'),
});

app.listen(port, () => console.log(`Scrapheap Sealed API listening on http://localhost:${port}`));
