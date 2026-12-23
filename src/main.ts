#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { fromEnvironment } from './config.ts';
import { open } from './db.ts';
import { demo } from './demo.ts';
import { addKey, listKeys, removeKey } from './keys.ts';
import { createApp } from './server.ts';

const USAGE = `shortlink serve            run the server
shortlink key add NAME     make a key for the API and the dashboard
shortlink key list
shortlink key remove NAME
shortlink demo             fill an empty database with made-up links and clicks

Settings, from the environment: PORT, BASE_URL, DATABASE, ZONE, TRUST_PROXY=1`;

function run(args: string[]): void {
  const config = fromEnvironment();
  const [command, action, name] = args;
  if (command === 'serve') {
    const db = open(config.database);
    const server = createApp(db, config);
    server.on('error', e => { console.error(e.message); process.exit(1); });
    server.listen(config.port, () => console.log(`shortlink is at ${config.base}`));
    const stop = () => {
      server.close(() => { db.close(); process.exit(0); });
      server.closeIdleConnections();
    };
    process.once('SIGTERM', stop).once('SIGINT', stop);
  } else if (command === 'key' && action === 'add' && name) {
    console.log(addKey(open(config.database), name));
  } else if (command === 'key' && action === 'list') {
    for (const k of listKeys(open(config.database))) console.log(`${new Date(k.created).toISOString().slice(0, 10)}  ${k.name}`);
  } else if (command === 'key' && action === 'remove' && name) {
    if (!removeKey(open(config.database), name)) throw new Error(`There's no key named ${name}`);
  } else if (command === 'demo') {
    demo(open(config.database), config);
    console.log('Added three links and a month of clicks.');
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
}

try {
  run(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
