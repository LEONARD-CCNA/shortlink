import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fromEnvironment } from '../src/config.ts';
import { open } from '../src/db.ts';
import { addKey, listKeys, removeKey, whose } from '../src/keys.ts';
import { server } from './setup.ts';

test('the API needs a key', async t => {
  const s = await server(t);
  for (const headers of [{}, { authorization: 'Bearer sl_wrong' }, { authorization: 'Basic dGVzdA==' }] as Record<string, string>[]) {
    assert.equal((await s.send('GET', '/api/links', headers)).status, 401);
    assert.equal((await s.send('POST', '/api/links', headers, '{"url":"https://example.com"}')).status, 401);
  }
  const extra = addKey(s.db, 'phone app');
  assert.equal((await s.send('GET', '/api/me', { authorization: `Bearer ${extra}` })).json.name, 'phone app');
  assert.ok(removeKey(s.db, 'phone app'));
  assert.equal((await s.send('GET', '/api/me', { authorization: `Bearer ${extra}` })).status, 401);
});

test('keys are kept as hashes', t => {
  const db = open(':memory:');
  t.after(() => db.close());
  const key = addKey(db, 'me');
  assert.equal(whose(db, `Bearer ${key}`), 'me');
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM keys').all()), new RegExp(key.slice(3)));
  assert.throws(() => addKey(db, 'me'), /already/);
  assert.throws(() => addKey(db, ''), /name/);
  assert.deepEqual(listKeys(db).map(k => k.name), ['me']);
  assert.equal(removeKey(db, 'you'), false);
});

test('bad requests get clear answers, and never a crash', async t => {
  const s = await server(t);
  const key = { authorization: `Bearer ${addKey(s.db, 'k')}` };
  assert.match((await s.send('POST', '/api/links', key, '{oops')).json.error, /JSON/);
  assert.equal((await s.send('POST', '/api/links', key, '[1]')).status, 400);
  assert.equal((await s.send('POST', '/api/links', key, JSON.stringify({ url: 'x'.repeat(20_000) }))).status, 413);
  assert.equal((await s.api('PUT', '/links')).status, 404);
  assert.equal((await s.api('GET', '/links/a/b/c')).status, 404);
  assert.equal((await s.send('POST', '/abc')).status, 405);
  for (const path of ['/%', '/%00', '/a/b', '//', '/..%2f..%2fetc%2fpasswd', '/+', '/__proto__', "/'%20OR%201=1"]) {
    assert.equal((await s.visit(path)).status, 404, path);
  }
  assert.equal((await s.send('GET', '/health')).json.ok, true);
  assert.match((await s.visit('/')).text, /<title>shortlink/);
  assert.equal((await s.visit('/app/app.js')).status, 200);
});

test('a database file is kept between runs', t => {
  const folder = mkdtempSync(join(tmpdir(), 'shortlink-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = join(folder, 'x.db');
  const first = open(file);
  addKey(first, 'me');
  first.close();
  const again = open(file);
  assert.equal(listKeys(again).length, 1);
  again.exec('PRAGMA user_version = 99');
  again.close();
  assert.throws(() => open(file), /newer version/);
});

test('settings are checked', () => {
  assert.equal(fromEnvironment({}).base, 'http://localhost:8090');
  assert.equal(fromEnvironment({ BASE_URL: 'https://go.example.com/' }).base, 'https://go.example.com');
  for (const bad of [{ PORT: 'x' }, { PORT: '70000' }, { BASE_URL: 'https://example.com/go' }, { BASE_URL: 'ftp://x' }, { ZONE: 'Nairobi' }]) {
    assert.throws(() => fromEnvironment(bad), JSON.stringify(bad));
  }
});
