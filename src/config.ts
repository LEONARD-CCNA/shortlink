/** Settings, all from environment variables. */
export interface Config {
  port: number;
  database: string;
  /** Where short links live, with no slash at the end: https://go.example.com */
  base: string;
  /** Days in the analytics start at midnight here. */
  zone: string;
  /** Believe X-Forwarded-For. Only right behind a proxy that sets it. */
  trustProxy: boolean;
}

export function fromEnvironment(env: Record<string, string | undefined> = process.env): Config {
  const port = Number(env['PORT'] ?? 8090);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT is "${env['PORT']}", which isn't a port number`);
  const base = new URL(env['BASE_URL'] ?? `http://localhost:${port}`);
  if (!['http:', 'https:'].includes(base.protocol) || base.pathname !== '/' || base.search || base.hash) {
    throw new Error('BASE_URL has to look like https://go.example.com');
  }
  const zone = env['ZONE'] ?? 'Africa/Nairobi';
  new Intl.DateTimeFormat('en', { timeZone: zone }); // throws for a zone that doesn't exist
  return { port, database: env['DATABASE'] ?? 'shortlink.db', base: base.origin, zone, trustProxy: env['TRUST_PROXY'] === '1' };
}
