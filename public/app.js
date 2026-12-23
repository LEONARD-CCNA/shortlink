const $ = id => document.getElementById(id);
let key = sessionStorage.getItem('key');

async function call(method, path, body) {
  const r = await fetch('/api' + path, {
    method, headers: { Authorization: `Bearer ${key}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
  });
  if (r.status === 401) { leave(); throw new Error("That key isn't known here."); }
  if (path.endsWith('.csv') && r.ok) return r.blob();
  const answer = r.status === 204 ? null : await r.json();
  if (!r.ok) throw new Error(answer.error);
  return answer;
}

/** Makes an element. Text goes in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e ? e[k] = v : e.setAttribute(k, v);
  e.append(...children);
  return e;
}
function svg(tag, attributes = {}, ...children) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}
const run = f => async event => {
  event?.preventDefault?.();
  $('error').hidden = true;
  try { await f(event); } catch (e) { $('error').textContent = e.message; $('error').hidden = false; }
};
const count = n => n.toLocaleString('en');
const date = (day, options = { day: 'numeric', month: 'short' }) => new Date(day + 'T00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });
const plural = (n, word) => `${count(n)} ${word}${n === 1 ? '' : 's'}`;

function leave() {
  key = null;
  sessionStorage.removeItem('key');
  $('app').hidden = $('leave').hidden = true;
  $('enter').hidden = false;
  $('who').textContent = '';
}

async function start() {
  if (!key) return leave();
  const me = await call('GET', '/me');
  sessionStorage.setItem('key', key);
  $('who').textContent = me.name;
  $('enter').hidden = true;
  $('app').hidden = $('leave').hidden = false;
  await list();
}

async function list(after) {
  const page = 25;
  const links = await call('GET', `/links?limit=${page}&search=${encodeURIComponent($('search').value)}${after ? '&after=' + after : ''}`);
  const rows = links.map(l => el('tr', {},
    el('td', {}, el('button', { type: 'button', onclick: run(() => stats(l.code)) }, l.code), l.title ? el('div', { className: 'quiet' }, l.title) : ''),
    el('td', { className: 'to', title: l.url }, l.url), el('td', { className: 'n' }, count(l.clicks)), el('td', {}, l.state)));
  after ? $('links').append(...rows) : $('links').replaceChildren(...rows);
  if (!after && !rows.length) $('links').append(el('tr', {}, el('td', { colSpan: 4, className: 'quiet' }, $('search').value ? 'Nothing matches.' : 'No links yet. Make the first one above.')));
  $('more').hidden = links.length < page;
  $('more').onclick = run(() => list(links.at(-1).code));
}

async function stats(code, days = 30) {
  const [link, s] = await Promise.all([call('GET', `/links/${code}`), call('GET', `/links/${code}/stats?days=${days}`)]);
  const act = (text, f) => el('button', { type: 'button', onclick: run(f) }, text);
  const range = [7, 30, 90].map(d => { const b = act(`${d} days`, () => stats(code, d)); if (d === days) b.className = 'main'; return b; });
  $('stats').replaceChildren(
    el('div', { className: 'head' }, el('div', {}, el('h2', {}, link.title || link.code), el('a', { href: link.short + '+' }, link.short)),
      el('div', { className: 'tools' }, ...range,
        act('CSV', async () => {
          const a = el('a', { href: URL.createObjectURL(await call('GET', `/links/${code}/clicks.csv`)), download: `${code}.csv` });
          a.click();
          URL.revokeObjectURL(a.href);
        }),
        act(link.active ? 'Turn off' : 'Turn on', async () => { await call('PATCH', `/links/${code}`, { active: !link.active }); await list(); await stats(code, days); }))),
    el('div', { className: 'figures' }, figure(s.clicks, 'clicks'), figure(s.visitors, 'visitors, counted per day'), figure(s.bots, 'bots and previews, left out')),
    bars(s.days),
    el('div', { className: 'tops' }, top('Came from', s.referrers, s.clicks), top('Device', s.devices, s.clicks), top('Browser', s.browsers, s.clicks)),
    el('details', {}, el('summary', {}, 'As a table'), el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Day'), el('th', { className: 'n' }, 'Clicks'), el('th', { className: 'n' }, 'Visitors'))),
      el('tbody', {}, ...s.days.map(d => el('tr', {}, el('td', {}, date(d.day)), el('td', { className: 'n' }, count(d.clicks)), el('td', { className: 'n' }, count(d.visitors))))))));
  $('stats').hidden = false;
  $('stats').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

const figure = (n, label) => el('div', {}, el('strong', {}, count(n)), el('span', {}, label));

function top(title, rows, total) {
  return el('div', {}, el('h3', {}, title), ...rows.map(r => {
    const bar = el('i');
    bar.style.width = `${100 * r.clicks / rows[0].clicks}%`;
    return el('div', { className: 'top' }, el('span', {}, r.name), el('span', { className: 'n quiet' }, `${count(r.clicks)} (${Math.round(100 * r.clicks / total)}%)`), bar);
  }), rows.length ? '' : el('p', { className: 'quiet' }, 'Nothing yet.'));
}

/** Clicks for each day. */
function bars(days) {
  const width = Math.max(280, $('app').clientWidth - 40), height = 220, left = 40, bottom = 24, plot = height - bottom - 8;
  const most = Math.max(1, ...days.map(d => d.clicks));
  const step = [1, 2, 5].flatMap(n => [n, n * 10, n * 100, n * 1000, n * 10000, n * 100000]).sort((a, b) => a - b).find(n => most / n <= 4) || most;
  const roof = Math.ceil(most / step) * step;
  const y = n => 8 + plot * (1 - n / roof);
  const each = (width - left) / days.length;
  const bar = Math.min(26, each - 2);
  const chart = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `Clicks per day, at most ${plural(most, 'click')}` });
  for (let n = 0; n <= roof; n += step) {
    chart.append(svg('line', { class: n ? 'grid' : 'axis', x1: left, x2: width, y1: y(n), y2: y(n) }), svg('text', { x: left - 8, y: y(n) + 4, 'text-anchor': 'end' }, count(n)));
  }
  const every = Math.ceil(days.length / (width / 110));
  days.forEach((d, i) => {
    const x = left + each * i + (each - bar) / 2;
    const tall = y(0) - y(d.clicks);
    const round = Math.min(4, tall, bar / 2);
    const g = svg('g', { tabindex: 0 }, svg('rect', { class: 'hit', x: left + each * i, y: 0, width: each, height: y(0) }));
    if (tall) g.append(svg('path', { class: 'bar', d: `M${x},${y(0)}v${round - tall}q0,${-round} ${round},${-round}h${bar - 2 * round}q${round},0 ${round},${round}v${tall - round}z` }));
    const show = () => {
      const box = g.getBoundingClientRect();
      $('tip').textContent = `${date(d.day, { weekday: 'short', day: 'numeric', month: 'short' })}: ${plural(d.clicks, 'click')}, ${plural(d.visitors, 'visitor')}`;
      $('tip').style.top = `${box.bottom - box.height * tall / y(0)}px`;
      $('tip').hidden = false;
      const half = $('tip').offsetWidth / 2 + 8;
      $('tip').style.left = `${Math.min(innerWidth - half, Math.max(half, box.x + box.width / 2))}px`;
    };
    const hide = () => { $('tip').hidden = true; };
    g.addEventListener('pointerenter', show); g.addEventListener('pointerleave', hide); g.addEventListener('focus', show); g.addEventListener('blur', hide);
    chart.append(g);
    if (i % every === 0) chart.append(svg('text', { x: left + each * (i + .5), y: height - 6, 'text-anchor': 'middle' }, date(d.day)));
  });
  return chart;
}

$('enter').onsubmit = run(async () => { key = new FormData($('enter')).get('key').trim(); $('enter').reset(); await start(); });
$('leave').onclick = () => { leave(); $('stats').hidden = true; };
$('make').onsubmit = run(async () => {
  const f = Object.fromEntries([...new FormData($('make'))].filter(([, v]) => v !== ''));
  if (f.expires) f.expires = new Date(f.expires).toISOString();
  if (f.maxOpens) f.maxOpens = Number(f.maxOpens);
  const link = await call('POST', '/links', f);
  $('make').reset();
  const copy = el('button', { type: 'button', onclick: run(async () => { await navigator.clipboard.writeText(link.short); copy.textContent = 'Copied'; }) }, 'Copy');
  $('made').replaceChildren(el('strong', {}, link.short), ' ', copy);
  $('made').hidden = false;
  await list();
});
let waiting;
$('search').oninput = () => { clearTimeout(waiting); waiting = setTimeout(run(() => list()), 200); };
run(start)();
