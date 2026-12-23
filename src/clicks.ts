import { createHmac, randomBytes } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { Config } from './config.ts';
import { readAgent, readReferrer } from './visitor.ts';

export interface Count { name: string; clicks: number }

export interface Stats {
  from: string;
  to: string;
  clicks: number;
  /** Different people per day, added up. Someone who comes back tomorrow counts again. */
  visitors: number;
  bots: number;
  days: { day: string; clicks: number; visitors: number }[];
  referrers: Count[];
  devices: Count[];
  browsers: Count[];
}

export interface Request { ip: string; agent: string; referrer: string | undefined }

export class Clicks {
  private readonly db: DatabaseSync;
  private readonly config: Config;
  private readonly now: () => number;
  private readonly insert: StatementSync;
  private readonly date: Intl.DateTimeFormat;

  constructor(db: DatabaseSync, config: Config, now: () => number) {
    this.db = db;
    this.insert = db.prepare('INSERT INTO clicks (code, at, day, visitor, referrer, device, browser, bot) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    this.config = config;
    this.now = now;
    this.date = new Intl.DateTimeFormat('sv-SE', { timeZone: config.zone }); // Swedish dates are 2027-01-31
  }

  day(at = this.now()): string {
    return this.date.format(at);
  }

  record(code: string, request: Request): void {
    const day = this.day();
    const agent = readAgent(request.agent);
    // The address itself is never stored. This changes every day, and yesterday's salt is gone, so nobody can work back
    // from it or follow someone from one day to the next.
    const visitor = createHmac('sha256', this.salt(day)).update(`${request.ip}\n${request.agent}`).digest('hex').slice(0, 16);
    this.insert.run(code, this.now(), day, visitor, readReferrer(request.referrer, this.config.base), agent.device, agent.browser, agent.bot ? 1 : 0);
  }

  private salt(day: string): Uint8Array {
    const get = () => this.db.prepare('SELECT value FROM salt WHERE day = ?').get(day) as { value: Uint8Array } | undefined;
    const known = get();
    if (known) return known.value;
    this.db.prepare(`INSERT INTO salt (only_row, day, value) VALUES (1, ?, ?)
      ON CONFLICT DO UPDATE SET day = excluded.day, value = excluded.value WHERE day <> excluded.day`).run(day, randomBytes(32));
    return get()!.value;
  }

  stats(code: string, days: number): Stats {
    const to = this.day();
    const from = addDays(to, 1 - days);
    const where = 'WHERE code = ? AND bot = 0 AND day >= ?';
    const rows = this.db.prepare(`SELECT day, count(*) AS clicks, count(DISTINCT visitor) AS visitors FROM clicks ${where} GROUP BY day`)
      .all(code, from) as { day: string; clicks: number; visitors: number }[];
    const byDay = new Map(rows.map(r => [r.day, r]));
    const top = (column: 'referrer' | 'device' | 'browser') => (this.db.prepare(`SELECT ${column} AS name, count(*) AS clicks FROM clicks ${where}
      GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`).all(code, from) as unknown as Count[]).map(c => ({ ...c }));
    const { bots } = this.db.prepare('SELECT count(*) AS bots FROM clicks WHERE code = ? AND bot = 1 AND day >= ?').get(code, from) as { bots: number };
    return {
      from, to, bots,
      clicks: rows.reduce((n, r) => n + r.clicks, 0),
      visitors: rows.reduce((n, r) => n + r.visitors, 0),
      days: Array.from({ length: days }, (_, i) => {
        const day = addDays(from, i);
        return { day, clicks: byDay.get(day)?.clicks ?? 0, visitors: byDay.get(day)?.visitors ?? 0 };
      }),
      referrers: top('referrer'), devices: top('device'), browsers: top('browser'),
    };
  }

  /** Every click as CSV, a piece at a time so that a busy link doesn't fill the memory. */
  *csv(code: string): Generator<string> {
    yield 'time,visitor,referrer,device,browser,bot\r\n';
    const next = this.db.prepare('SELECT id, at, visitor, referrer, device, browser, bot FROM clicks WHERE code = ? AND id > ? ORDER BY id LIMIT 1000');
    for (let last = 0; ;) {
      const rows = next.all(code, last) as { id: number; at: number; visitor: string; referrer: string; device: string; browser: string; bot: number }[];
      if (!rows.length) return;
      last = rows.at(-1)!.id;
      yield rows.map(r => [new Date(r.at).toISOString(), r.visitor, r.referrer, r.device, r.browser, r.bot ? 'yes' : 'no'].map(cell).join(',') + '\r\n').join('');
    }
  }
}

/** Quotes what CSV needs quoted, and stops a spreadsheet from running a value as a formula. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
