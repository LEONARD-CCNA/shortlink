import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromEnvironment } from '../src/config.ts';
import { demo } from '../src/demo.ts';
import { readAgent, readReferrer } from '../src/visitor.ts';
import { CHROME, server } from './setup.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';

test('browsers are told apart', () => {
  const cases: [string, string, string][] = [
    [CHROME, 'desktop', 'Chrome'],
    [IPHONE, 'phone', 'Safari'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1', 'phone', 'Chrome'],
    ['Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36', 'phone', 'Samsung Internet'],
    ['Mozilla/5.0 (Linux; Android 15; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', 'tablet', 'Chrome'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0', 'desktop', 'Edge'],
    ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 OPR/125.0.0.0', 'desktop', 'Opera'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0', 'desktop', 'Firefox'],
  ];
  for (const [agent, device, browser] of cases) assert.deepEqual(readAgent(agent), { device, browser, bot: false }, agent);
  for (const bot of ['', 'curl/8.5.0', 'WhatsApp/2.24.6.77 A', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'facebookexternalhit/1.1', 'TelegramBot (like TwitterBot)', 'python-requests/2.32', 'Slackbot-LinkExpanding 1.0']) {
    assert.equal(readAgent(bot).bot, true, bot);
  }
});

test('a referrer keeps the site and drops the page', () => {
  const own = 'https://go.example.com';
  assert.equal(readReferrer('https://www.Google.com/search?q=my+illness', own), 'google.com');
  assert.equal(readReferrer('android-app://com.google.android.gm/', own), 'com.google.android.gm');
  for (const none of [undefined, '', 'nonsense', 'javascript:1', 'https://go.example.com/x+']) assert.equal(readReferrer(none, own), 'direct');
});

test('statistics count people by day, in the right zone', async t => {
  const s = await server(t, { trustProxy: true });
  await s.api('POST', '/links', { url: 'https://example.com/', alias: 'a' });
  const from = (ip: string, more = {}) => s.visit('/a', { 'x-forwarded-for': `6.6.6.6, ${ip}`, ...more });
  s.clock.now = Date.parse('2027-01-10T23:59:00+03:00');
  await from('1.1.1.1');
  await from('1.1.1.1');
  await from('2.2.2.2', { referer: 'https://www.google.com/x', 'user-agent': IPHONE });
  s.clock.now = Date.parse('2027-01-11T00:00:00+03:00'); // still the 10th in UTC
  await from('1.1.1.1');
  await from('3.3.3.3', { 'user-agent': 'Googlebot/2.1' });
  await s.send('HEAD', '/a', { 'user-agent': CHROME });

  const stats = (await s.api('GET', '/links/a/stats?days=3')).json;
  assert.deepEqual(stats, {
    from: '2027-01-09', to: '2027-01-11', bots: 1, clicks: 4, visitors: 3,
    days: [{ day: '2027-01-09', clicks: 0, visitors: 0 }, { day: '2027-01-10', clicks: 3, visitors: 2 }, { day: '2027-01-11', clicks: 1, visitors: 1 }],
    referrers: [{ name: 'direct', clicks: 3 }, { name: 'google.com', clicks: 1 }],
    devices: [{ name: 'desktop', clicks: 3 }, { name: 'phone', clicks: 1 }],
    browsers: [{ name: 'Chrome', clicks: 3 }, { name: 'Safari', clicks: 1 }],
  });
  assert.equal((await s.api('GET', '/links/a/stats?days=1')).json.clicks, 1);
  assert.equal((await s.api('GET', '/links/a/stats?days=1000')).status, 400);

  const rows = s.db.prepare('SELECT * FROM clicks ORDER BY id').all() as Record<string, unknown>[];
  assert.equal(rows[0]!['visitor'], rows[1]!['visitor']);
  assert.notEqual(rows[0]!['visitor'], rows[3]!['visitor'], 'the same person is a new visitor the next day');
  assert.doesNotMatch(JSON.stringify(rows), /1\.1\.1\.1|search|6\.6\.6\.6/, 'no address is kept');
  assert.equal(s.db.prepare('SELECT * FROM salt').all().length, 1);
});

test('X-Forwarded-For is ignored unless there is a proxy', async t => {
  const s = await server(t);
  await s.api('POST', '/links', { url: 'https://example.com/', alias: 'a' });
  for (const ip of ['1.1.1.1', '2.2.2.2']) await s.visit('/a', { 'x-forwarded-for': ip });
  assert.equal((await s.api('GET', '/links/a/stats')).json.visitors, 1);
});

test('clicks can be saved as CSV', async t => {
  const s = await server(t);
  await s.api('POST', '/links', { url: 'https://example.com/', alias: 'a' });
  await s.visit('/a');
  const insert = s.db.prepare(`INSERT INTO clicks (code, at, day, visitor, referrer, device, browser, bot) VALUES ('a', 0, '1970-01-01', ?, 'direct', 'phone', 'Safari', 0)`);
  for (let i = 0; i < 2500; i++) insert.run(i ? `v${i}` : '=1+1');
  const r = await s.api('GET', '/links/a/clicks.csv');
  const lines = r.text.trimEnd().split('\r\n');
  assert.equal(lines.length, 2502);
  assert.match(lines[1]!, /^2027-01-10T06:00:00\.000Z,[\w-]{16},direct,desktop,Chrome,no$/);
  assert.match(lines[2]!, /,'=1\+1,/, 'a spreadsheet must not run this');
  assert.match(String(r.headers['content-disposition']), /filename="a.csv"/);
});

test('the demo fills an empty database, and only that', async t => {
  const s = await server(t);
  demo(s.db, fromEnvironment({}));
  s.clock.now = Date.now();
  const links = (await s.api('GET', '/links')).json as { code: string; clicks: number }[];
  assert.equal(links.length, 3);
  for (const l of links) assert.ok(l.clicks > 50 && l.clicks >= (await s.api('GET', `/links/${l.code}/stats?days=31`)).json.clicks);
  assert.throws(() => demo(s.db, fromEnvironment({})), /empty/);
});
