import type { DatabaseSync } from 'node:sqlite';
import { Clicks } from './clicks.ts';
import type { Config } from './config.ts';
import { transaction } from './db.ts';
import { Links } from './links.ts';

const PHONE = 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';
const LAPTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0';
const BOT = 'WhatsApp/2.24.6.77 A';

/** Made-up numbers, the same every time, for trying out the dashboard. */
export function demo(db: DatabaseSync, config: Config): void {
  if (db.prepare('SELECT 1 FROM links').get()) throw new Error('This database already has links in it. The demo needs an empty one.');
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = <T>(from: [T, number][]): T => {
    let r = random() * from.reduce((n, [, w]) => n + w, 0);
    return from.find(([, w]) => (r -= w) < 0)?.[0] ?? from[0]![0];
  };
  let at = Date.now() - 29 * 86_400_000;
  const links = new Links(db, config, () => at);
  const clicks = new Clicks(db, config, () => at);
  transaction(db, () => {
    const codes = [
      links.create({ url: 'https://example.com/events/tech-night-2027?utm_source=poster', alias: 'tech-night', title: 'Tech night sign-up' }, 'demo').code,
      links.create({ url: 'https://example.com/menu.pdf', alias: 'menu', title: 'Canteen menu' }, 'demo').code,
      links.create({ url: 'https://example.com/notes/networking/week-7', title: 'Networking notes, week 7' }, 'demo').code,
    ];
    const end = Date.now() - 60_000;
    for (let day = 0; day < 30; day++) {
      const start = at;
      const weekend = [0, 6].includes(new Date(start).getUTCDay());
      for (const [i, code] of codes.entries()) {
        const busy = [12 + day * 1.8 + (day > 22 ? 30 : 0), weekend ? 2 : 18, 6][i]!;
        for (let n = Math.round(busy * (0.7 + random() * 0.6)); n > 0; n--) {
          at = Math.floor(Math.min(end, start + random() * 80_000_000));
          const agent = pick([[PHONE, 60], [IPHONE, 14], [LAPTOP, 18], [FIREFOX, 4], [BOT, 4]]);
          links.open(code, agent === BOT);
          clicks.record(code, {
            agent, ip: `10.0.${Math.floor(random() * 3)}.${Math.floor(random() * 60)}`,
            referrer: pick([[undefined, 45], ['https://l.instagram.com/', 20], ['https://t.co/x', 9], ['https://www.google.com/', 12], ['https://www.linkedin.com/feed/', 8], ['android-app://com.google.android.gm/', 6]]),
          });
        }
      }
      at = start + 86_400_000;
    }
  });
}
