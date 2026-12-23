import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Clicks } from './clicks.ts';
import type { Config } from './config.ts';
import { transaction } from './db.ts';
import { whose } from './keys.ts';
import { Links, type Input, type Link } from './links.ts';
import { page } from './pages.ts';
import { Problem } from './problem.ts';
import { readAgent } from './visitor.ts';

const FILES = new Map(([['/', 'index.html', 'text/html'], ['/app/app.js', 'app.js', 'text/javascript'], ['/app/style.css', 'style.css', 'text/css']] as const)
  .map(([path, file, type]) => [path as string, { body: readFileSync(new URL(`../public/${file}`, import.meta.url)), type: `${type}; charset=utf-8` }]));

const SAFE = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

export function createApp(db: DatabaseSync, config: Config, now: () => number = Date.now): Server {
  const links = new Links(db, config, now);
  const clicks = new Clicks(db, config, now);

  function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    res.writeHead(status, { ...SAFE, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }).end(JSON.stringify(body));
  }

  function html(res: ServerResponse, status: number, body: string): void {
    res.writeHead(status, { ...SAFE, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }).end(body);
  }

  function follow(req: IncomingMessage, res: ServerResponse, path: string): void {
    const preview = path.endsWith('+');
    let link: Link;
    try {
      link = links.get(preview ? path.slice(0, -1) : path);
    } catch {
      return html(res, 404, page('No such link', "There's no short link at this address. Check it for typing mistakes."));
    }
    const gone = () => html(res, 410, page('This link has ended', link.state === 'expired' ? 'It was only good until a certain date.'
      : link.state === 'used up' ? 'It could be opened a limited number of times, and has been.' : 'Whoever made it has turned it off.'));
    if (link.state !== 'open') return gone();
    const agent = req.headers['user-agent'] ?? '';
    const bot = readAgent(agent).bot;
    if (link.maxOpens !== null && (preview || bot || req.method === 'HEAD')) {
      // A chat app that fetches a preview would use up a link meant for one person, and showing the address would get
      // round the limit.
      return html(res, 200, page('A limited link', 'This link can only be opened a limited number of times. Open it in a browser when you are ready.'));
    }
    if (preview) return html(res, 200, page(link.title || 'Where this link goes', 'It leads to:', link.url));
    let url: string | undefined = link.url;
    if (req.method !== 'HEAD') {
      url = transaction(db, () => {
        const to = links.open(link.code, bot);
        if (to !== undefined) clicks.record(link.code, { ip: address(req), agent, referrer: req.headers.referer });
        return to;
      });
    }
    if (url === undefined) {
      link = links.get(link.code); // someone else had the last opening just now
      return gone();
    }
    // 302 and no-store: a browser that remembered a 301 would skip us, and later clicks wouldn't count.
    res.writeHead(302, { Location: url, 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' }).end();
  }

  function address(req: IncomingMessage): string {
    const forwarded = config.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() : '';
    return forwarded || req.socket.remoteAddress || '';
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const author = whose(db, req.headers.authorization);
    if (!author) return json(res, 401, { error: 'This needs a key. Send it as "Authorization: Bearer sl_...".' }, { 'WWW-Authenticate': 'Bearer' });
    const [, , root, code, part, ...rest] = url.pathname.split('/').map(decode);
    const route = `${req.method} ${root}${code === undefined ? '' : '/:code'}${part === undefined ? '' : '/' + part}${rest.length ? '/...' : ''}`;
    switch (route) {
      case 'GET me':
        return json(res, 200, { name: author, base: config.base, zone: config.zone });
      case 'GET links':
        return json(res, 200, links.list(url.searchParams.get('search') ?? '', number(url, 'limit', 50, 200), url.searchParams.get('after') ?? undefined));
      case 'POST links': {
        const link = links.create(await body(req), author);
        return json(res, 201, link, { Location: `/api/links/${link.code}` });
      }
      case 'GET links/:code':
        return json(res, 200, links.get(code!));
      case 'PATCH links/:code':  {
        const input = await body(req);
        return json(res, 200, transaction(db, () => links.update(code!, input)));
      }
      case 'DELETE links/:code':
        links.remove(code!);
        res.writeHead(204, SAFE).end();
        return;
      case 'GET links/:code/stats':
        return json(res, 200, clicks.stats(links.get(code!).code, number(url, 'days', 30, 366)));
      case 'GET links/:code/clicks.csv': {
        const link = links.get(code!);
        res.writeHead(200, { ...SAFE, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${link.code}.csv"` });
        return pipeline(Readable.from(clicks.csv(link.code)), res);
      }
    }
    json(res, 404, { error: `There's no ${req.method} ${url.pathname.slice(0, 200)}.` });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Joined by hand: given "//" as a relative address, URL would take what follows for a host.
    const url = new URL('http://unused' + (req.url?.startsWith('/') ? req.url : '/'));
    const path = url.pathname;
    if (path === '/health') return json(res, 200, { ok: true });
    if (path === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('User-agent: *\nDisallow: /\n');
      return;
    }
    if (path.startsWith('/api/')) return api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Only GET works here.' }, { Allow: 'GET, HEAD' });
    const file = FILES.get(path);
    if (file) {
      res.writeHead(200, { ...SAFE, 'Content-Type': file.type, 'Cache-Control': 'no-cache' }).end(req.method === 'HEAD' ? undefined : file.body);
      return;
    }
    follow(req, res, decode(path.slice(1)));
  }

  return createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (res.headersSent) return void res.destroy();
      if (e instanceof Problem) return json(res, e.status, { error: e.message });
      console.error(`${req.method} ${req.url}:`, e);
      json(res, 500, { error: 'Something went wrong here. It has been logged.' });
    });
  });
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return '\ufffd'; // never a valid code
  }
}

function number(url: URL, name: string, usual: number, max: number): number {
  const given = url.searchParams.get(name);
  if (given === null) return usual;
  const n = Number(given);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Problem(400, `${name} has to be from 1 to ${max}.`);
  return n;
}

async function body(req: IncomingMessage): Promise<Input> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > 16_384) throw new Problem(413, 'That is too much to send.');
    parts.push(part);
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new Problem(400, 'The body has to be JSON.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Problem(400, 'The body has to be a JSON object.');
  return value as Input;
}
