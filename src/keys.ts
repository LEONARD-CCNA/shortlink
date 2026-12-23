import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

const hash = (key: string) => createHash('sha256').update(key).digest('hex');

/** Makes a key for the API. Only its hash is kept, so this is the one time it can be seen. */
export function addKey(db: DatabaseSync, name: string, now = Date.now()): string {
  if (!/^[\w .-]{1,40}$/.test(name)) throw new Error('A name is up to 40 letters, digits, spaces, dots and dashes');
  if (db.prepare('SELECT 1 FROM keys WHERE name = ?').get(name)) throw new Error(`There's already a key named ${name}`);
  // 32 random bytes can't be guessed, so a plain fast hash is enough here. Passwords would need a slow one.
  const key = 'sl_' + randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO keys (name, hash, created) VALUES (?, ?, ?)').run(name, hash(key), now);
  return key;
}

export function removeKey(db: DatabaseSync, name: string): boolean {
  return db.prepare('DELETE FROM keys WHERE name = ?').run(name).changes === 1;
}

export function listKeys(db: DatabaseSync): { name: string; created: number }[] {
  return db.prepare('SELECT name, created FROM keys ORDER BY name').all() as { name: string; created: number }[];
}

/** The name on a key, or undefined if it's not one of ours. */
export function whose(db: DatabaseSync, header: string | undefined): string | undefined {
  const key = header?.match(/^Bearer +(\S+)$/i)?.[1];
  return key && (db.prepare('SELECT name FROM keys WHERE hash = ?').get(hash(key)) as { name: string } | undefined)?.name;
}
