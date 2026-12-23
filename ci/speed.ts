/** Follows one link many times from many connections, and checks that every single one was counted. */
import { Agent, request } from 'node:http';

const [base = 'http://localhost:8090', key = '', total = '20000', side = '50'] = process.argv.slice(2);
const headers = { Authorization: `Bearer ${key}` };
const alias = `speed-${Date.now()}`;
await fetch(`${base}/api/links`, { method: 'POST', headers, body: JSON.stringify({ url: 'https://example.com/', alias }) });
const agent = new Agent({ keepAlive: true, maxSockets: Number(side) });
const times: number[] = [];
let left = Number(total);
const once = () => new Promise<void>((done, fail) => {
  const start = performance.now();
  request(`${base}/${alias}`, { agent, headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0' } }, res => {
    if (res.statusCode !== 302) return fail(new Error(`status ${res.statusCode}`));
    res.resume().on('end', () => { times.push(performance.now() - start); done(); });
  }).on('error', fail).end();
});
const begin = performance.now();
await Promise.all(Array.from({ length: Number(side) }, async () => { while (left-- > 0) await once(); }));
const seconds = (performance.now() - begin) / 1000;
times.sort((a, b) => a - b);
const { clicks } = await (await fetch(`${base}/api/links/${alias}`, { headers })).json() as { clicks: number };
console.log(`${Math.round(Number(total) / seconds)} redirects a second; half took under ${times[times.length >> 1]!.toFixed(1)} ms, 99% under ${times[Math.floor(times.length * .99)]!.toFixed(1)} ms; ${clicks} of ${total} counted`);
if (clicks !== Number(total)) process.exit(1);
