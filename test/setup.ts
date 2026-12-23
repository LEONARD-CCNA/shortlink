import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import type { TestContext } from 'node:test';
import type { Config } from '../src/config.ts';
import { open } from '../src/db.ts';
import { addKey } from '../src/keys.ts';
import { createApp } from '../src/server.ts';

export const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

export interface Answer { status: number; headers: NodeJS.Dict<string | string[]>; text: string; json: any }

/** A server on a free port with an empty database, and a clock that the test moves. */
export async function server(t: TestContext, settings: Partial<Config> = {}) {
  const db = open(':memory:');
  const clock = { now: Date.parse('2027-01-10T09:00:00+03:00') };
  const app = createApp(db, { port: 0, database: ':memory:', base: 'https://go.example.com', zone: 'Africa/Nairobi', trustProxy: false, ...settings }, () => clock.now);
  await new Promise<void>(done => app.listen(0, '127.0.0.1', done));
  t.after(() => { app.closeAllConnections(); app.close(); db.close(); });
  const key = addKey(db, 'test');
  const port = (app.address() as AddressInfo).port;

  // Not fetch: that would follow redirects and tidy up the paths.
  const send = (method: string, path: string, headers: Record<string, string> = {}, body?: string) => new Promise<Answer>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, res => {
      let text = '';
      res.setEncoding('utf8').on('data', d => { text += d; }).on('end', () => {
        const json = String(res.headers['content-type']).startsWith('application/json') && text ? JSON.parse(text) : undefined;
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
      });
    });
    req.on('error', reject).end(body);
  });
  return {
    db, clock, send,
    api: (method: string, path: string, body?: unknown) => send(method, `/api${path}`, { authorization: `Bearer ${key}` }, body === undefined ? undefined : JSON.stringify(body)),
    visit: (path: string, headers: Record<string, string> = {}) => send('GET', path, { 'user-agent': CHROME, ...headers }),
  };
}
