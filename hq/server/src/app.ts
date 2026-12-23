/**
 * The HQ server's routes. `createApp` builds them without opening a port, so
 * the tests can call them directly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { setCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import type { CallClick, ChannelId, ChatDetail, ChatsData, Meta, PauseMode } from '../../shared/types.ts';
import { HQ_COOKIE } from '../../shared/types.ts';
import { guard, HELLO_PATH, helloProof, plainError, secureHeaders } from './auth.ts';
import { readChat } from './chats.ts';
import { DEV, PATHS, STAGE02, VERSION, WEB_DIST } from './config.ts';
import { addNote, addTick, askForm, askMissed, CHANNEL_IDS, controlsInstalled, keepsStep, neverStarted, NOT_STARTED, pauseAutopilot, readsAsAnswer, resumeAutopilot, setChannel, undoForm, undoMissed } from './control.ts';
import { audit, cleanSettings, closeDb, dismiss, isDamaged, markUpdatesSeen, saveSettings } from './db.ts';
import { macAnswersWithin } from './lib/access.ts';
import { openApp } from './lib/open.ts';
import { readBytes, reallyInside, readText, SourceError } from './lib/files.ts';
import { riyadhFileStamp, riyadhStampOf } from './lib/time.ts';
import { copyAllowed, pruneBackups, writeAllowed } from './lib/writes.ts';
import { readBriefs } from './readers/bookings.ts';
import { forgetEngineFacts } from './readers/engine.ts';
import { readInstructions } from './readers/tasks.ts';
import { allNeeds, buildBadge, buildChats, buildHealth, buildHome, buildOutreach, buildTasks, engineSummary, formsOf, gather } from './screens.ts';
import { EventQueue, type Hub } from './events.ts';
import { ChatProblem, hqChats, type HqChats } from './hq-chats.ts';
import { setupRoutes } from './setup/routes.ts';
import type { Setup } from './setup/setup.ts';

export interface AppOptions {
  token: string;
  hub: Hub;
  /** Whether chats can be started here, and why not. Asked only when HQ's own chats are not plugged in. */
  chatsCan: () => ChatsData['can'];
  /** The first-run setup. Without it HQ has no setup screens and refuses nothing for their sake. */
  setup?: Setup;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * The words in a brief's web page come from research on the open web, so nothing in it is trusted.
 * It runs one script, the builder's own, known by its hash: with any script allowed, words that turn
 * out to be markup could send the brief out over WebRTC, which no other line here stops.
 * "sandbox" gives it no origin: it has no cookie, cannot ask HQ for anything and cannot touch the
 * page around it. Never add allow-same-origin or 'unsafe-inline' for scripts.
 */
function briefPagePolicy(): string {
  let script = "'none'";
  try {
    script = `'sha256-${createHash('sha256').update(readBytes(PATHS.briefScript, 1024 * 1024)).digest('base64')}'`;
  } catch {
    // Without the builder's script the page still shows every word, only without its buttons.
  }
  return [
    "default-src 'none'",
    `script-src ${script}`,
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    'sandbox allow-scripts',
  ].join('; ');
}

const NOT_READY = {
  autopilot: 'Steering the autopilot from HQ is not set up on this Mac: the autopilot\'s instructions do not have HQ\'s step.',
  pause: 'This did not pause the autopilot: its task does not read the file in which HQ pauses it. Switch the task off in the Claude app.',
  chats: 'Chats run in the Claude app. HQ shows them here.',
} as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  const devCodes = new Set<string>();

  app.use('*', secureHeaders);
  app.use('*', guard({ token: options.token, open: (p) => DEV && p === '/dev/login' }));
  app.use('/api/*', bodyLimit({ maxSize: 3 * 1024 * 1024, onError: (c) => c.json(plainError('too_large', 'That is more text than HQ accepts in one request.'), 413) }));

  // While macOS is still asking whether HQ may read the Desktop folder, wait for the answer
  // off the main thread, and say what is happening if it takes long.
  app.use('/api/*', async (c, next) => {
    const quick = c.req.path === '/api/meta' || c.req.path === '/api/events' || c.req.path === HELLO_PATH;
    if (!quick && !(await macAnswersWithin(8000))) {
      return c.json(
        plainError('waiting_for_mac', 'macOS is asking whether HQ may read your Desktop folder. Choose Allow in that window. HQ then continues by itself.'),
        503,
      );
    }
    await next();
  });

  // While there are no usable settings, only the setup screens' own requests are answered.
  const setup = options.setup;
  if (setup) {
    app.use('/api/*', setup.gate());
    app.use('/api/*', setup.quietAnswers());
  }

  app.onError((error, c) => {
    if (error instanceof SourceError) return c.json(plainError('source', error.plain), 500);
    if (error instanceof ChatProblem) return c.json(plainError(error.code, error.plain), error.status);
    if (isDamaged(error)) {
      // The next one to open it keeps the damaged file under another name and starts a new one, which knows only "paused".
      closeDb();
      setup?.databaseLost();
      return c.json(plainError('database', 'HQ\'s database was damaged. HQ starts again with a new one and pauses the autopilot.'), 500);
    }
    console.error('[hq] request failed:', error instanceof Error ? error.stack ?? error.message : error);
    return c.json(plainError('internal', 'HQ hit a problem it did not expect. The details are in the server log.'), 500);
  });

  /* ---------------- reading ---------------- */

  // Asked by the HQ app before it sends its token anywhere. Needs no token and gives none away.
  app.get(HELLO_PATH, (c) => {
    const proof = helloProof(options.token, c.req.query('nonce') ?? '');
    if (proof === null) return c.json(plainError('bad_request', 'HQ did not understand that request.'), 400);
    return c.json({ proof });
  });

  const chatsCan = (): ChatsData['can'] => hqChats()?.can() ?? options.chatsCan();

  app.get('/api/meta', (c) =>
    c.json({ version: VERSION, demo: process.env.HQ_HOME !== undefined, windows: options.hub.size } satisfies Meta),
  );
  app.get('/api/home', (c) => c.json(buildHome(gather())));
  app.get('/api/outreach', (c) => c.json(buildOutreach(gather())));
  app.get('/api/tasks', (c) => c.json(buildTasks(gather())));
  app.get('/api/health', (c) => c.json(buildHealth(gather())));
  app.get('/api/badge', (c) => c.json(buildBadge(gather())));
  app.get('/api/chats', (c) => c.json(buildChats(gather(), chatsCan())));

  app.get('/api/chats/:id', async (c) => {
    const chats = hqChats();
    if (chats?.has(c.req.param('id'))) return c.json(await chats.detail(c.req.param('id')));
    const bundle = gather();
    const record = bundle.records.find((r) => r.id === c.req.param('id'));
    if (!record) return c.json(plainError('no_chat', 'That chat is not on this Mac any more.'), 404);
    const live = new Map(bundle.live.filter((s) => s.hostId).map((s) => [s.hostId, s]));
    return c.json(await readChat(record, live, chatsCan().run));
  });

  app.get('/api/tasks/:id/instructions', (c) => {
    // The id is matched against the app's own task list: it never becomes part of a path by itself.
    const record = gather().taskRecords.find((task) => task.id === c.req.param('id'));
    if (!record) return c.json(plainError('no_task', 'That task is not in the timetable.'), 404);
    return c.json(readInstructions(record));
  });

  app.get('/api/briefs/:id', (c) => {
    // Briefs are looked up in the folder listing by id: a request cannot name a path.
    const brief = readBriefs().find((b) => b.id === c.req.param('id'));
    if (!brief) return c.json(plainError('no_brief', 'That brief is not in the briefs folder.'), 404);
    let data: Buffer;
    try {
      // A link in the briefs folder may only lead to another brief in it.
      if (!reallyInside(brief.path, PATHS.briefsDir)) throw new Error('outside');
      data = readBytes(brief.path, 40 * 1024 * 1024);
      if (data.length === 0) throw new Error('empty');
    } catch {
      return c.json(plainError('no_brief', 'That brief could not be opened.'), 404);
    }
    if (brief.page) {
      return c.body(new Uint8Array(data), 200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': briefPagePolicy(),
        'X-Frame-Options': 'SAMEORIGIN',
      });
    }
    if (data.subarray(0, 5).toString('latin1') !== '%PDF-') {
      return c.json(plainError('not_pdf', 'That file is not a PDF.'), 415);
    }
    return c.body(new Uint8Array(data), 200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${brief.id}.pdf"`,
      // HQ's own page shows it in a frame, with its Back button around it. No other page may.
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'",
      'X-Frame-Options': 'SAMEORIGIN',
    });
  });

  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      const queue = new EventQueue();
      queue.push({ type: 'hello', version: VERSION });
      let wake: (() => void) | null = null;
      const unsubscribe = options.hub.subscribe((event) => {
        queue.push(event);
        wake?.();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake?.();
      });
      try {
        while (!stream.aborted) {
          const event = queue.shift();
          if (event) {
            await stream.writeSSE({ data: JSON.stringify(event) });
            continue;
          }
          const woke = await Promise.race([
            new Promise<boolean>((resolve) => {
              wake = () => resolve(true);
            }),
            sleep(25_000).then(() => false),
          ]);
          wake = null;
          // A comment line keeps the connection open through quiet stretches.
          if (!woke && !stream.aborted) await stream.write(': keep-alive\n\n');
        }
      } finally {
        unsubscribe();
      }
    }),
  );

  /* ---------------- changing ---------------- */

  app.post('/api/engine/start', async (c) => {
    audit('engine.start');
    // A fixed command: open the Claude app, hidden and in the background.
    await openApp('Claude', { hidden: true });
    for (let i = 0; i < 8; i += 1) {
      await sleep(700);
      forgetEngineFacts();
      if (engineSummary(gather()).claudeApp.running) break;
    }
    options.hub.changed(['home', 'health']);
    return c.json(buildHealth(gather()));
  });

  // Scheduled tasks are switched and started in the Claude app only: this brings it to the front.
  app.post('/api/engine/show', async (c) => {
    audit('engine.show');
    const shown = await openApp('Claude');
    return c.json({ shown });
  });

  app.post('/api/health/recheck', (c) => {
    forgetEngineFacts();
    return c.json(buildHealth(gather()));
  });

  app.put('/api/settings', async (c) => {
    const change = cleanSettings(await c.req.json().catch(() => null));
    if (Object.keys(change).length === 0) {
      return c.json(plainError('nothing_to_save', 'HQ did not recognise that setting.'), 400);
    }
    saveSettings(change);
    audit('settings.save', Object.keys(change).join(','));
    options.hub.changed(['health']);
    return c.json(buildHealth(gather()));
  });

  app.post('/api/needs/:id/tick', (c) => {
    const bundle = gather();
    const id = c.req.param('id');
    const need = allNeeds(bundle, engineSummary(bundle)).find((item) => item.id === id);
    if (!need) return c.json(plainError('no_need', 'That item is already gone.'), 404);
    if (!need.canTick) return c.json(plainError('cannot_tick', 'This one clears by itself when it is fixed.'), 409);
    dismiss(need.id, need.title, need.version);
    audit('need.tick', need.kind);
    // When the autopilot listens to HQ, tell it too. Only fixed forms go in: a feed need by its id,
    // a portal slot by its number. With no feed, the entry of the notes is named as it always was.
    const entry = bundle.feed.feed === null ? bundle.state.waiting.find((item) => item.id === id) : undefined;
    if (entry) addTick(entry.full);
    else if (need.kind === 'decide' || need.kind === 'do') addTick(`need ${need.id}`);
    else if (need.kind === 'portal') {
      const no = need.id.slice('portal-'.length);
      if (/^[A-Za-z0-9-]{1,12}$/.test(no)) addTick(`portal ${no}`);
    }
    options.hub.changed(['home', 'outreach']);
    return c.json(buildHome(gather()));
  });

  app.post('/api/needs/:id/answer', async (c) => {
    // The request is read first: from here to the end nothing waits, so of two answers sent at the
    // same moment the second one finds the question already answered.
    const body = (await c.req.json().catch(() => null)) as { answer?: unknown; version?: unknown } | null;
    const bundle = gather();
    const id = c.req.param('id');
    const need = allNeeds(bundle, engineSummary(bundle)).find((item) => item.id === id);
    if (!need) return c.json(plainError('no_need', 'That item is already gone.'), 404);
    // No answer buttons: a question HQ cannot show whole, or one that is not from the autopilot's feed.
    const raised = bundle.feed.feed?.needs.find((row) => row.id === id)?.since ?? null;
    if (need.kind !== 'decide' || need.answers.length === 0 || need.version === '' || raised === null) {
      return c.json(plainError('cannot_answer', 'This one has no Yes or No. Click Done and the autopilot asks it again in plain words.'), 409);
    }
    if (!controlsInstalled()) return c.json(plainError('not_ready', NOT_READY.autopilot), 409);
    const answer = body?.answer;
    if ((answer !== 'yes' && answer !== 'no') || !/^[a-z0-9-]{3,48}$/.test(need.id)) {
      return c.json(plainError('bad_request', 'Choose Yes or No.'), 400);
    }
    // The answer is for the question as it was on the founder's screen. If the autopilot rewrote it since, the founder reads it again.
    if (body?.version !== need.version) {
      options.hub.changed(['home', 'outreach']);
      return c.json(plainError('changed', 'This question changed while it was on your screen. Read it again, then answer.'), 409);
    }
    // Only fixed forms go to the autopilot: the need's id, the time it was raised and the one word.
    // The need's own text stays here. The time lets the autopilot tell this question from a later one with the same id.
    try {
      // The words the founder answered go with the note inside HQ only: if they change before the autopilot
      // has confirmed the answer, HQ takes the answer back (withdrawStaleAnswers).
      addNote(`Answer to need ${need.id} (${riyadhStampOf(raised)}): ${answer === 'yes' ? 'YES' : 'NO'}`, new Date(), { id: need.id, version: need.version });
    } catch (error) {
      if (error instanceof SourceError) return c.json(plainError('not_sent', error.plain), 409);
      throw error;
    }
    dismiss(need.id, need.title, need.version);
    audit('need.answer', `${need.id} ${answer}`);
    options.hub.changed(['home', 'outreach']);
    return c.json(buildHome(gather()));
  });

  app.post('/api/updates/seen', (c) => {
    markUpdatesSeen(new Date());
    audit('updates.seen');
    options.hub.changed(['home', 'outreach']);
    return c.json(buildHome(gather()));
  });

  /* ---------------- steering the autopilot ---------------- */

  const needControls = (c: { json: (body: unknown, status: 409) => Response }): Response | null =>
    controlsInstalled() ? null : c.json(plainError('not_ready', NOT_READY.autopilot), 409);

  /** "Send the form" (or "Prepare the entry") or "Didn't come" for one call, and Undo. */
  const callClick = (kind: CallClick) => async (c: Context) => {
    // Read first: from here to the end nothing waits, so a double click finds the first one done.
    const body = (await c.req.json().catch(() => null)) as { date?: unknown; who?: unknown; send?: unknown } | null;
    const blocked = needControls(c);
    if (blocked) return blocked;
    if (typeof body?.date !== 'string' || typeof body.who !== 'string' || typeof body.send !== 'boolean') {
      return c.json(plainError('bad_request', 'HQ did not recognise that interview.'), 400);
    }
    const bundle = gather();
    const form = formsOf(bundle, engineSummary(bundle)).find((item) => item.no === c.req.param('id'));
    const gone = kind === 'form' ? 'That interview has nothing left to send from here.' : 'HQ cannot mark that call as missed any more.';
    if (!form) return c.json(plainError('no_form', gone), 404);
    // The row's number may hold somebody else by now: the click is for the person the founder saw.
    if (form.date !== body.date || form.who !== body.who) {
      options.hub.changed(['home']);
      return c.json(plainError('changed', 'The interview tracker changed while this was on your screen. Look again, then click.'), 409);
    }
    if (body.send && form.state === 'ready' && !form.offers.includes(kind)) return c.json(plainError('no_form', gone), 404);
    if (body.send ? form.state !== 'ready' : form.state !== 'asked' || form.clicked !== kind) {
      options.hub.changed(['home']);
      const late = !body.send
        ? 'The autopilot has already started on this one.'
        : form.state === 'yours'
          ? 'The draft waits for you in the portal. Read it there and press Submit.'
          : form.clicked === 'missed'
            ? 'You already said that they did not come.'
            : form.step === 'prepare'
              ? 'The autopilot has this one already.'
              : 'This form is already on its way.';
      return c.json(plainError('too_late', late), 409);
    }
    const row = { no: form.no, date: form.date, who: form.who, since: form.start };
    try {
      if (kind === 'form') (body.send ? askForm : undoForm)(row);
      else (body.send ? askMissed : undoMissed)(row);
    } catch (error) {
      if (error instanceof SourceError) return c.json(plainError('not_sent', error.plain), 409);
      throw error;
    }
    options.hub.changed(['home', 'outreach']);
    return c.json(buildHome(gather()));
  };
  app.post('/api/interviews/:id/form', callClick('form'));
  app.post('/api/interviews/:id/missed', callClick('missed'));

  app.post('/api/autopilot/pause', async (c) => {
    const mode = ((await c.req.json().catch(() => null)) as { mode?: unknown } | null)?.mode;
    if (mode !== 'hour' && mode !== 'morning' && mode !== 'open') {
      return c.json(plainError('bad_request', 'Choose how long to pause: 1 hour, until 07:00, or until you resume.'), 400);
    }
    try {
      pauseAutopilot(mode as PauseMode);
    } catch (error) {
      // Written, but the task does not read it: the founder must not take it for a pause.
      options.hub.changed(['home', 'outreach']);
      if (!controlsInstalled()) return c.json(plainError('not_ready', NOT_READY.pause), 409);
      throw error;
    }
    options.hub.changed(['home', 'outreach']);
    return c.json(buildOutreach(gather()));
  });

  app.post('/api/autopilot/resume', (c) => {
    if (neverStarted()) return c.json(plainError('not_started', NOT_STARTED), 409);
    const blocked = needControls(c);
    if (blocked) return blocked;
    resumeAutopilot();
    options.hub.changed(['home', 'outreach']);
    return c.json(buildOutreach(gather()));
  });

  app.post('/api/autopilot/channel', async (c) => {
    const blocked = needControls(c);
    if (blocked) return blocked;
    const body = (await c.req.json().catch(() => null)) as { id?: unknown; on?: unknown } | null;
    if (!body || typeof body.on !== 'boolean' || !(CHANNEL_IDS as readonly unknown[]).includes(body.id)) {
      return c.json(plainError('bad_request', 'HQ did not recognise that channel.'), 400);
    }
    setChannel(body.id as ChannelId, body.on);
    options.hub.changed(['outreach']);
    return c.json(buildOutreach(gather()));
  });

  app.post('/api/autopilot/note', async (c) => {
    const blocked = needControls(c);
    if (blocked) return blocked;
    const text = ((await c.req.json().catch(() => null)) as { text?: unknown } | null)?.text;
    if (typeof text !== 'string' || text.trim().length < 2) {
      return c.json(plainError('bad_request', 'Write the note first.'), 400);
    }
    if (text.length > 600) {
      return c.json(plainError('too_long', 'Keep a note under 600 characters. Send a second note for the rest.'), 400);
    }
    // That form is what a click on Yes or No writes. A typed copy would count as a click, and HQ
    // could not take it back when the question changes.
    if (readsAsAnswer(text)) {
      return c.json(plainError('bad_request', 'A note cannot start with "Answer to need". Use the Yes and No buttons, or say it in other words.'), 400);
    }
    try {
      addNote(text);
    } catch (error) {
      if (error instanceof SourceError) return c.json(plainError('not_sent', error.plain), 409);
      throw error;
    }
    options.hub.changed(['outreach']);
    return c.json(buildOutreach(gather()));
  });

  /* ---------------- tasks ---------------- */

  app.put('/api/tasks/:id/instructions', async (c) => {
    const record = gather().taskRecords.find((task) => task.id === c.req.param('id'));
    if (!record) return c.json(plainError('no_task', 'That task is not in the timetable.'), 404);
    const text = ((await c.req.json().catch(() => null)) as { text?: unknown } | null)?.text;
    if (typeof text !== 'string' || text.trim().length < 20) {
      return c.json(plainError('bad_request', 'The instructions are empty. Nothing was saved.'), 400);
    }
    if (text.length > 400_000) {
      return c.json(plainError('too_long', 'These instructions are longer than HQ saves (400,000 characters).'), 400);
    }
    if (record.id === STAGE02.autopilotTaskId && !keepsStep(text, record.file)) {
      return c.json(
        plainError(
          'step_missing',
          'HQ\'s step is missing or changed in this text. Without it a pause in HQ does not stop the autopilot, so nothing was saved. Keep everything from the line with "hq-controls:start" to the line with "hq-controls:end" as it was.',
        ),
        400,
      );
    }
    // Keep a copy of what was there, named by the time, before writing the new text.
    const now = new Date();
    const stamp = riyadhFileStamp(now);
    try {
      if (fs.existsSync(record.file)) copyAllowed(record.file, `${record.file}.hq-backup-${stamp}`);
    } catch {
      return c.json(plainError('no_backup', 'HQ could not make a backup first, so nothing was saved.'), 500);
    }
    writeAllowed(record.file, text.endsWith('\n') ? text : `${text}\n`);
    pruneBackups(record.file);
    audit('task.instructions', record.id);
    options.hub.changed(['tasks']);
    return c.json(readInstructions(record));
  });

  /* ---------------- chats ---------------- */

  /** A request to HQ's own chats. With nothing plugged in, chats run in the Claude app only. */
  const withChats = (work: (chats: HqChats, id: string, body: unknown) => Promise<ChatDetail>) => async (c: Context) => {
    const chats = hqChats();
    if (!chats) return c.json(plainError('not_ready', NOT_READY.chats), 409);
    return c.json(await work(chats, c.req.param('id') ?? '', await c.req.json().catch(() => null)));
  };
  app.post('/api/chats', withChats((chats, _id, body) => chats.create(body)));
  app.post('/api/chats/:id/message', withChats((chats, id, body) => chats.message(id, body)));
  app.post('/api/chats/:id/stop', withChats((chats, id) => chats.stop(id)));
  app.post('/api/chats/:id/approval', withChats((chats, id, body) => chats.approval(id, body)));
  app.post('/api/chats/:id/answer', withChats((chats, id, body) => chats.answer(id, body)));
  app.post('/api/chats/:id/settings', withChats((chats, id, body) => chats.settings(id, body)));
  app.post(
    '/api/chats/:id/continue',
    withChats((chats, id) => {
      if (chats.has(id)) return chats.resume(id);
      const bundle = gather();
      const record = bundle.records.find((r) => r.id === id);
      if (!record) throw new ChatProblem('no_chat', 'That chat is not on this Mac any more.', 404);
      return chats.copy(record, bundle.live.find((s) => s.hostId === id) ?? null);
    }),
  );

  if (setup) app.route('/', setupRoutes(setup));

  app.all('/api/*', (c) => c.json(plainError('not_found', 'HQ has no such request.'), 404));

  /* ---------------- sign-in while developing ---------------- */

  if (DEV) {
    app.get('/dev/login', (c) => {
      const code = c.req.query('code') ?? '';
      if (!devCodes.delete(code)) return c.text('This sign-in code was already used or is wrong.', 403);
      setCookie(c, HQ_COOKIE, options.token, { httpOnly: true, sameSite: 'Strict', path: '/' });
      // A page that moves on by itself, not a redirect: the browser then treats the next request as
      // HQ's own, so the private cookie is sent with it.
      return c.html('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=/"><title>HQ</title><p>Opening HQ…</p>');
    });
  }

  /* ---------------- the screens' own files ---------------- */

  app.get('*', (c) => {
    const requested = decodeURIComponentSafe(c.req.path);
    if (requested === null || requested.includes('\0') || requested.split('/').includes('..')) {
      return c.json(plainError('bad_path', 'HQ has no such file.'), 403);
    }
    const relative = requested === '/' ? 'index.html' : requested.replace(/^\/+/, '');
    const file = path.resolve(WEB_DIST, relative);
    if (file !== WEB_DIST && !file.startsWith(WEB_DIST + path.sep)) {
      return c.json(plainError('bad_path', 'HQ has no such file.'), 403);
    }
    const type = TYPES[path.extname(file).toLowerCase()];
    let data: Buffer;
    try {
      // The screens' own files only: a link that leads out of their folder is not followed.
      if (!type || !reallyInside(file, WEB_DIST)) throw new Error('not served');
      data = readBytes(file, 40 * 1024 * 1024);
    } catch {
      if (requested === '/' || requested === '/index.html') {
        return c.text('The HQ screens are not built yet. Run "npm run build" in the web folder.', 503);
      }
      return c.json(plainError('not_found', 'HQ has no such file.'), 404);
    }
    const hashed = relative.startsWith('assets/');
    return c.body(new Uint8Array(data), 200, {
      'Content-Type': type,
      'Cache-Control': hashed ? 'private, max-age=31536000, immutable' : 'no-cache',
    });
  });

  return Object.assign(app, {
    /** A one-time code for /dev/login. Only handed out when HQ_DEV=1. */
    newDevCode(): string {
      const code = randomBytes(18).toString('hex');
      devCodes.add(code);
      return code;
    },
  });
}

function decodeURIComponentSafe(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
