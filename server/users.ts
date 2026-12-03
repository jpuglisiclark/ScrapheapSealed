import type { DB } from './db.ts';

/**
 * Set a signed-in player's name and show it everywhere: their account, every deck they
 * own, and the pools they opened. Used when a player first picks a name, and by the
 * owner's `npm run rename-user` command.
 */
export function applyName(db: DB, email: string, name: string) {
  db.exec('BEGIN');
  try {
    db.prepare('INSERT INTO users (email, display_name, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET display_name = excluded.display_name').run(
      email,
      name,
      new Date().toISOString(),
    );
    db.prepare('UPDATE decks SET player_name = ? WHERE user_email = ?').run(name, email);
    db.prepare('UPDATE pools SET created_by = ? WHERE creator_deck_id IN (SELECT id FROM decks WHERE user_email = ?)').run(name, email);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
