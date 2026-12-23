import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomCode } from '../src/links.ts';
import { server } from './setup.ts';

test('a link gets a short code and leads to its address', async t => {
  const s = await server(t);
  const made = await s.api('POST', '/links', { url: 'https://Example.com/a?b=1#c', title: ' Notes ' });
  assert.equal(made.status, 201);
  assert.match(made.json.code, /^[2-9a-z]{7}$/);
  assert.equal(made.json.short, `https://go.example.com/${made.json.code}`);
  assert.equal(made.json.title, 'Notes');
  assert.equal(made.json.author, 'test');
  const went = await s.visit(`/${made.json.code.toUpperCase()}`);
  assert.equal(went.status, 302);
  assert.equal(went.headers['location'], 'https://example.com/a?b=1#c');
  assert.equal(went.headers['cache-control'], 'private, no-store');
  assert.equal((await s.api('GET', `/links/${made.json.code}`)).json.clicks, 1);
  assert.equal((await s.visit('/nothing-here')).status, 404);
});

test('an alias can be chosen, once', async t => {
  const s = await server(t);
  const url = 'https://example.com/';
  assert.equal((await s.api('POST', '/links', { url, alias: 'Tech-Night' })).json.code, 'tech-night');
  assert.equal((await s.api('POST', '/links', { url, alias: 'tech-night' })).status, 409);
  for (const alias of ['api', 'Login', '-x', 'x-', 'a b', 'a/b', 'é', 'x'.repeat(51), 'a+']) {
    assert.equal((await s.api('POST', '/links', { url, alias })).status, 400, alias);
  }
  assert.equal((await s.api('POST', '/links', { url, alias: '7' })).status, 201);
});

test('only safe, whole web addresses are taken', async t => {
  const s = await server(t);
  for (const url of [undefined, '', 5, 'example.com', '/page', 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com/', 'file:///etc/passwd',
    'https://user:secret@example.com/', 'https://go.example.com/abc', 'https://example.com/' + 'x'.repeat(2048)]) {
    const r = await s.api('POST', '/links', { url });
    assert.equal(r.status, 400, String(url));
    assert.ok(r.json.error);
  }
  // Line breaks could otherwise add headers to the answer.
  const odd = await s.api('POST', '/links', { url: 'https://example.com/a\r\nSet-Cookie: x=1' });
  assert.equal((await s.visit(`/${odd.json.code}`)).headers['set-cookie'], undefined);
  assert.match((await s.api('POST', '/links', { url: 'https://example.com', expire: 'x' })).json.error, /"expire" isn't something/);
});

test('links end on time', async t => {
  const s = await server(t);
  const url = 'https://example.com/';
  for (const expires of ['tomorrow', '2027-02-01', '2027-02-01T10:00:00', '2027-01-10T08:59:00+03:00', 5]) {
    assert.equal((await s.api('POST', '/links', { url, expires })).status, 400, String(expires));
  }
  const { json: link } = await s.api('POST', '/links', { url, alias: 'sale', expires: '2027-01-10T10:00:00+03:00' });
  assert.equal(link.expires, '2027-01-10T07:00:00.000Z');
  s.clock.now += 3_599_999;
  assert.equal((await s.visit('/sale')).status, 302);
  s.clock.now += 1;
  const over = await s.visit('/sale');
  assert.equal(over.status, 410);
  assert.match(over.text, /until a certain date/);
  assert.equal((await s.api('GET', '/links/sale')).json.state, 'expired');
  await s.api('PATCH', '/links/sale', { expires: null });
  assert.equal((await s.visit('/sale')).status, 302);
});

test('a limited link opens just so many times, even when everyone comes at once', async t => {
  const s = await server(t);
  await s.api('POST', '/links', { url: 'https://example.com/secret', alias: 'once', maxOpens: 3 });
  // Looking doesn't count, and doesn't give the address away.
  for (const r of [await s.visit('/once+'), await s.visit('/once', { 'user-agent': 'WhatsApp/2.24' }), await s.send('HEAD', '/once')]) {
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.text + JSON.stringify(r.headers), /secret/);
  }
  const all = await Promise.all(Array.from({ length: 30 }, () => s.visit('/once')));
  assert.equal(all.filter(r => r.status === 302).length, 3);
  assert.equal(all.filter(r => r.status === 410).length, 27);
  const link = (await s.api('GET', '/links/once')).json;
  assert.equal(link.state, 'used up');
  assert.equal(link.clicks, 3);
  for (const maxOpens of [0, 1.5, '3', -1]) assert.equal((await s.api('PATCH', '/links/once', { maxOpens })).status, 400);
});

test('links can be changed, turned off and removed', async t => {
  const s = await server(t);
  await s.api('POST', '/links', { url: 'https://example.com/old', alias: 'menu' });
  assert.equal((await s.api('PATCH', '/links/menu', { url: 'https://example.com/new', title: 'Menu' })).json.url, 'https://example.com/new');
  assert.equal((await s.visit('/menu')).headers['location'], 'https://example.com/new');
  assert.equal((await s.api('PATCH', '/links/menu', { title: 'Changed', active: 'no' })).status, 400);
  assert.equal((await s.api('GET', '/links/menu')).json.title, 'Menu', 'a refused change changes nothing');
  await s.api('PATCH', '/links/menu', { active: false });
  assert.equal((await s.visit('/menu')).status, 410);
  assert.equal((await s.api('DELETE', '/links/menu')).status, 204);
  assert.equal((await s.visit('/menu')).status, 404);
  assert.equal((s.db.prepare('SELECT count(*) AS n FROM clicks').get() as { n: number }).n, 0, 'its clicks go too');
  assert.equal((await s.api('DELETE', '/links/menu')).status, 404);
});

test('the list is newest first, searchable, and comes in pages', async t => {
  const s = await server(t);
  for (let i = 1; i <= 5; i++) {
    if (i !== 3) s.clock.now += 1000; // 2 and 3 are made at the same moment
    await s.api('POST', '/links', { url: `https://example.com/${i}`, alias: `n${i}`, title: i === 4 ? '100% Off_er' : '' });
  }
  const codes = async (query: string) => (await s.api('GET', `/links?${query}`)).json.map((l: { code: string }) => l.code).join(' ');
  assert.equal(await codes(''), 'n5 n4 n2 n3 n1');
  assert.equal(await codes('limit=3'), 'n5 n4 n2');
  assert.equal(await codes('limit=3&after=n2'), 'n3 n1');
  assert.equal(await codes('search=0%25%20off_'), 'n4');
  assert.equal(await codes('search=%25%25'), '');
  assert.equal(await codes('search=EXAMPLE.COM/3'), 'n3');
  assert.equal((await s.api('GET', '/links?limit=0')).status, 400);
  assert.equal((await s.api('GET', '/links?after=nope')).status, 400);
});

test('a plus sign shows where a link goes, safely', async t => {
  const s = await server(t);
  await s.api('POST', '/links', { url: `https://example.com/?q="><script>alert(1)</script>`, alias: 'x', title: '<b>Hi</b>' });
  const r = await s.visit('/x+');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /<script>|<b>/);
  assert.match(String(r.headers['content-security-policy']), /default-src 'self'/);
  assert.equal((await s.api('GET', '/links/x')).json.clicks, 0);
});

test('codes avoid letters that look alike', () => {
  const seen = new Set(Array.from({ length: 2000 }, () => randomCode(7)));
  assert.equal(seen.size, 2000);
  assert.doesNotMatch([...seen].join(''), /[ilo01]/);
});
