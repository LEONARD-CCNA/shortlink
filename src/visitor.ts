/** What a browser says about itself, boiled down to a few words. */
export interface Visitor {
  device: 'desktop' | 'phone' | 'tablet' | 'other';
  browser: string;
  bot: boolean;
}

// Crawlers, link previews in chat apps, monitors and scripts.
const BOT = /bot\b|bot[/ ;]|crawl|spider|slurp|facebookexternalhit|whatsapp\/|telegrambot|preview|monitor|headless|lighthouse|curl\/|wget\/|python-|go-http|java\/|okhttp|axios|node-fetch|^node$|libwww|scrapy|httpclient/i;

// The order matters: nearly every browser also calls itself Chrome or Safari.
const BROWSERS: [string, RegExp][] = [
  ['Edge', /\bEdg(e|A|iOS)?\//],
  ['Opera', /\bOPR\/|\bOPiOS\/|Opera/],
  ['Samsung Internet', /SamsungBrowser\//],
  ['Firefox', /Firefox\/|FxiOS\//],
  ['Chrome', /Chrome\/|CriOS\//],
  ['Safari', /Version\/[\d.]+.*Safari\//],
];

export function readAgent(agent: string): Visitor {
  if (!agent || BOT.test(agent)) return { device: 'other', browser: 'other', bot: true };
  const device = /iPad|Tablet|PlayBook|Silk|Android(?!.*Mobile)/.test(agent) ? 'tablet'
    : /Mobi|iPhone|iPod|Opera Mini/.test(agent) ? 'phone'
    : /Windows|Macintosh|X11|Linux|CrOS/.test(agent) ? 'desktop' : 'other';
  return { device, browser: BROWSERS.find(([, pattern]) => pattern.test(agent))?.[0] ?? 'other', bot: false };
}

/** The site that a visitor came from, never the page: the rest of the address can hold private things. */
export function readReferrer(referrer: string | undefined, own: string): string {
  if (!referrer) return 'direct';
  try {
    const url = new URL(referrer);
    if (url.protocol === 'android-app:') return url.hostname;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'direct';
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return url.origin === own || !host ? 'direct' : host.slice(0, 253);
  } catch {
    return 'direct';
  }
}
