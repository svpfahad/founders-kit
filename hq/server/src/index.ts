/**
 * HQ server. Listens on this Mac only (127.0.0.1) and serves the screens and
 * their data. Started by the HQ app; `npm run dev` starts it by hand.
 */
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { newToken, prepareDataDir, saveToken } from './auth.ts';
import { DEV, HOST, PORT, VERSION, WEB_DIST } from './config.ts';
import { closeDb } from './db.ts';
import { Hub, startWatching } from './events.ts';
import { whenMacAnswers } from './lib/access.ts';
import { gather } from './screens.ts';
import { hqSetup } from './setup/wire.ts';

prepareDataDir();
const token = newToken();
const hub = new Hub();

// Saving on the setup screens ends the server: the HQ app starts it again, with the new settings.
const setup = hqSetup({
  restart: () => stop(0),
  changed: () => hub.changed(['home', 'outreach', 'tasks', 'health']),
});

const app = createApp({
  token,
  hub,
  setup,
  // This copy of HQ has no chat engine of its own: it lists the chats, and they run in the Claude app.
  chatsCan: () => ({ run: false, reason: 'Chats run in the Claude app. HQ shows them here.' }),
});

/** Nothing is watched while there are no usable settings. */
let stopWatching = (): void => undefined;

const server = serve({ fetch: app.fetch, hostname: HOST, port: PORT }, (info) => {
  try {
    saveToken(token);
  } catch (error) {
    console.error('[hq] The token could not be saved, so the HQ app cannot sign in:', error instanceof Error ? error.message : error);
    process.exit(1);
  }
  console.log(`[hq] ${VERSION} listening on http://${HOST}:${info.port} (screens from ${WEB_DIST})`);
  if (DEV) {
    const code = (app as unknown as { newDevCode: () => string }).newDevCode();
    console.log(`[hq] one-time sign-in for a browser: http://${HOST}:${info.port}/dev/login?code=${code}`);
  }
  // Read everything once, so the first screen opens without a wait. Not before macOS has answered
  // its "may HQ read your Desktop folder" question: until then a read would freeze the server.
  // A first start is recorded as paused before anything reads or writes the control file.
  void setup.boot(whenMacAnswers).then((needed) => {
    if (needed || stopping) return;
    stopWatching = startWatching(hub);
    try {
      gather();
    } catch (error) {
      console.error('[hq] first read failed:', error instanceof Error ? error.message : error);
    }
  });
});

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[hq] Port ${PORT} is used by another program. HQ did not start.`);
    process.exit(2);
  }
  console.error('[hq] The server stopped:', error.message);
  process.exit(1);
});

let stopping = false;
function stop(code: number): void {
  if (stopping) return;
  stopping = true;
  stopWatching();
  server.close();
  closeDb();
  // Open event streams would keep the process alive: leave after a short grace.
  setTimeout(() => process.exit(code), 300).unref();
}

process.on('SIGTERM', () => stop(0));
// Without this, any program on this Mac could open Node's debugger in here with one signal.
process.on('SIGUSR1', () => undefined);
process.on('SIGINT', () => stop(0));

// The HQ app holds this process's input open. When the app goes away, so does the server.
if (process.env.HQ_PARENT_WATCH === '1') {
  process.stdin.on('end', () => stop(0));
  process.stdin.on('close', () => stop(0));
  process.stdin.resume();
}
