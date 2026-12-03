/**
 * Owner tools, run on the computer hosting the site (they work on its database directly,
 * so they're not reachable from the internet):
 *
 *   npm run users                                      list signed-in players
 *   npm run rename-user -- someone@example.com "New Name"   change a player's name
 */
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './db.ts';
import { applyName } from './users.ts';

if (fs.existsSync('.env')) process.loadEnvFile('.env');
const db = openDb(process.env.DB_PATH ?? path.resolve('data/sealed.db'));
const [command, ...args] = process.argv.slice(2);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (command === 'list') {
  const rows = db
    .prepare(
      `SELECT u.email, u.display_name AS name, COUNT(d.id) AS decks
       FROM users u LEFT JOIN decks d ON d.user_email = u.email
       GROUP BY u.email ORDER BY u.email`,
    )
    .all() as { email: string; name: string | null; decks: number }[];
  if (rows.length === 0) console.log('No one has signed in yet.');
  for (const r of rows) console.log(`${r.email.padEnd(36)} ${(r.name ?? '(no name yet)').padEnd(24)} ${r.decks} deck${r.decks === 1 ? '' : 's'}`);
} else if (command === 'rename') {
  const email = (args[0] ?? '').trim().toLowerCase();
  const name = args.slice(1).join(' ').trim();
  if (!email.includes('@') || !name) fail('Usage: npm run rename-user -- someone@example.com "New Name"');
  if (name.length > 40) fail('Names can be at most 40 characters.');
  const before = db.prepare('SELECT display_name FROM users WHERE email = ?').get(email) as { display_name: string | null } | undefined;
  if (!before) console.log(`${email} hasn't signed in yet; they'll skip the name screen and appear as "${name}".`);
  applyName(db, email, name);
  console.log(`${email}: ${before?.display_name ? `"${before.display_name}" → ` : ''}"${name}"`);
} else {
  fail('Commands: npm run users  |  npm run rename-user -- someone@example.com "New Name"');
}
