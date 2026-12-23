import { randomInt } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { Config } from './config.ts';
import { Problem } from './problem.ts';

export interface Link {
  code: string;
  short: string;
  url: string;
  title: string;
  active: boolean;
  expires: string | null;
  maxOpens: number | null;
  /** Visits by people. */
  clicks: number;
  state: 'open' | 'off' | 'expired' | 'used up';
  created: string;
  author: string;
}

interface Row {
  code: string; url: string; title: string; active: number; expires: number | null; max_opens: number | null; opens: number; clicks: number; created: number; author: string;
}

/** Lower case, and nothing that looks like something else on a poster: no i, l, o, 0 or 1. */
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
/** Paths the program uses itself, and names someone could use to trick people. */
const RESERVED = new Set(['api', 'admin', 'login', 'signin', 'account', 'app', 'static', 'health', 'favicon', 'robots', 'index', 'dashboard', 'help', 'support']);

export type Input = Record<string, unknown>;

export class Links {
  private readonly db: DatabaseSync;
  private readonly config: Config;
  private readonly now: () => number;
  // These two run for every visitor, so they're prepared once.
  private readonly find: StatementSync;
  private readonly count: StatementSync;

  constructor(db: DatabaseSync, config: Config, now: () => number) {
    this.find = db.prepare('SELECT * FROM links WHERE code = ?');
    this.count = db.prepare(`UPDATE links SET opens = opens + 1, clicks = clicks + ? WHERE code = ? AND active = 1 AND (expires IS NULL OR expires > ?)
      AND (max_opens IS NULL OR opens < max_opens) RETURNING url`);
    this.db = db;
    this.config = config;
    this.now = now;
  }

  private view(r: Row): Link {
    const state = !r.active ? 'off' : r.expires !== null && r.expires <= this.now() ? 'expired' : r.max_opens !== null && r.opens >= r.max_opens ? 'used up' : 'open';
    return {
      code: r.code, short: `${this.config.base}/${r.code}`, url: r.url, title: r.title, active: r.active === 1,
      expires: r.expires === null ? null : new Date(r.expires).toISOString(), maxOpens: r.max_opens, clicks: r.clicks, state,
      created: new Date(r.created).toISOString(), author: r.author,
    };
  }

  get(code: string): Link {
    const row = this.find.get(code.toLowerCase()) as Row | undefined;
    if (!row) throw new Problem(404, `There's no link named ${code.slice(0, 50)}.`);
    return this.view(row);
  }

  /** Newest first. Pass the last code of one page as `after` to get the next. */
  list(search: string, limit: number, after?: string): Link[] {
    const like = `%${search.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
    const from = after ? (this.db.prepare('SELECT created, code FROM links WHERE code = ?').get(after.toLowerCase()) as { created: number; code: string } | undefined) : undefined;
    if (after && !from) throw new Problem(400, 'after has to be the code of a link.');
    const rows = this.db.prepare(`SELECT * FROM links WHERE (code LIKE ?1 ESCAPE '\\' OR lower(url) LIKE ?1 ESCAPE '\\' OR lower(title) LIKE ?1 ESCAPE '\\')
      AND (?2 IS NULL OR created < ?2 OR (created = ?2 AND code > ?3)) ORDER BY created DESC, code LIMIT ?4`)
      .all(like, from?.created ?? null, from?.code ?? null, limit) as unknown as Row[];
    return rows.map(r => this.view(r));
  }

  create(input: Input, author: string): Link {
    known(input, ['url', 'alias', 'title', 'expires', 'maxOpens']);
    const url = this.destination(input['url']);
    const title = text(input['title'] ?? '', 'title', 200);
    const expires = this.expiry(input['expires'] ?? null);
    const max = limit(input['maxOpens'] ?? null);
    const insert = this.db.prepare(`INSERT INTO links (code, url, title, expires, max_opens, created, author) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (code) DO NOTHING`);
    const add = (code: string) => insert.run(code, url, title, expires, max, this.now(), author).changes === 1;

    if (input['alias'] !== undefined && input['alias'] !== '') {
      const alias = text(input['alias'], 'alias', 50).toLowerCase();
      if (!/^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/.test(alias)) throw new Problem(400, 'An alias is made of letters, digits and dashes, and starts and ends with a letter or digit.');
      if (RESERVED.has(alias)) throw new Problem(400, `"${alias}" is kept for the program itself. Choose another alias.`);
      if (!add(alias)) throw new Problem(409, `"${alias}" is already taken.`);
      return this.get(alias);
    }
    // 27 billion codes at 7 letters, so a second try is rare. Longer ones follow if it ever fills up.
    for (let tries = 0; tries < 20; tries++) {
      const code = randomCode(7 + Math.floor(tries / 5));
      if (add(code)) return this.get(code);
    }
    throw new Error('could not find a free code');
  }

  update(code: string, input: Input): Link {
    known(input, ['url', 'title', 'expires', 'maxOpens', 'active']);
    const link = this.get(code);
    const set = (column: string, value: string | number | null) => this.db.prepare(`UPDATE links SET ${column} = ? WHERE code = ?`).run(value, link.code);
    // Check everything before changing anything.
    const changes: [string, string | number | null][] = [];
    if ('url' in input) changes.push(['url', this.destination(input['url'])]);
    if ('title' in input) changes.push(['title', text(input['title'], 'title', 200)]);
    if ('expires' in input) changes.push(['expires', this.expiry(input['expires'])]);
    if ('maxOpens' in input) changes.push(['max_opens', limit(input['maxOpens'])]);
    if ('active' in input) {
      if (typeof input['active'] !== 'boolean') throw new Problem(400, 'active has to be true or false.');
      changes.push(['active', input['active'] ? 1 : 0]);
    }
    for (const [column, value] of changes) set(column, value);
    return this.get(link.code);
  }

  /** Removes a link and its history. The code can then be used again. */
  remove(code: string): void {
    this.db.prepare('DELETE FROM links WHERE code = ?').run(this.get(code).code);
  }

  /**
   * Counts one opening and says where to go. This is one statement, so the last opening of a limited link can't be
   * handed out twice.
   */
  open(code: string, bot: boolean): string | undefined {
    return (this.count.get(bot ? 0 : 1, code, this.now()) as { url: string } | undefined)?.url;
  }

  private destination(value: unknown): string {
    const given = text(value, 'url', 2048);
    if (!given) throw new Problem(400, 'url is missing.');
    let url: URL;
    try {
      url = new URL(given);
    } catch {
      throw new Problem(400, 'url has to be a whole address, like https://example.com/page.');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Problem(400, 'Only http and https addresses can be shortened.');
    if (url.username || url.password) throw new Problem(400, 'The address has a user name or password in it, which everyone with the link would see.');
    if (url.host === new URL(this.config.base).host) throw new Problem(400, 'That address is already a short link here.');
    return url.href;
  }

  private expiry(value: unknown): number | null {
    if (value === null) return null;
    // A date with no zone would mean something else on each server, so ask for one.
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(value) || Number.isNaN(Date.parse(value))) {
      throw new Problem(400, 'expires has to be a date and time with its zone, like 2027-01-31T18:00:00+03:00.');
    }
    if (Date.parse(value) <= this.now()) throw new Problem(400, 'expires is in the past.');
    return Date.parse(value);
  }
}

export function randomCode(length: number): string {
  return Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
}

function known(input: Input, names: string[]): void {
  const extra = Object.keys(input).find(k => !names.includes(k));
  if (extra !== undefined) throw new Problem(400, `"${extra.slice(0, 50)}" isn't something that can be set. Use ${names.join(', ')}.`);
}

function text(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string') throw new Problem(400, `${name} has to be text.`);
  if (value.length > max) throw new Problem(400, `${name} is longer than ${max} characters.`);
  return value.trim();
}

function limit(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1e9) throw new Problem(400, 'maxOpens has to be a whole number from 1.');
  return value;
}
