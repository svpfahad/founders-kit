/**
 * Demo transport: answers every Api request from memory. Only bundled when
 * VITE_HQ_DEMO=1. Choose the dataset with ?demo=worst, and the engine state of
 * the normal dataset with ?engine=stopped or ?engine=late.
 */
import type {
  Badge,
  Call,
  CallClick,
  CallForm,
  ChatBlock,
  ChatDetail,
  ChatMessage,
  ChatsData,
  HealthData,
  HomeData,
  NeedItem,
  OutreachData,
  ScreenId,
  ServerEvent,
  TasksData,
} from '../../../shared/types.ts';
import type { ApiKey, Req, Res, Transport } from '../api.ts';
import { HqError } from '../api.ts';
import { dayDiff, hhmm, nowMs, setClock } from '../lib/time.ts';
import { LONG_COMMAND, MARKDOWN_REPLY, SECOND_REPLY, approvalFrom, detailOf, threeQuestions } from './chats.ts';
import { normalState, type CalendarScenario, type EngineScenario } from './normal.ts';
import { isoAt, type DemoState } from './state.ts';
import { worstState } from './worst.ts';

const MODEL_WORDS: Record<string, string> = { sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' };

export function createDemoTransport(emit: (e: ServerEvent) => void): Transport {
  const params = new URLSearchParams(window.location.search);
  // "?demo=worst" picks the data. A demo build can also be made with one as its default (VITE_HQ_DEMO_DATA=worst).
  const demoParam = params.get('demo') ?? (import.meta.env.VITE_HQ_DEMO_DATA as string | undefined) ?? null;
  const dataset = demoParam === 'worst' ? 'worst' : demoParam === 'empty' ? 'empty' : 'normal';
  const engineParam = params.get('engine');
  const scenario: EngineScenario = engineParam === 'stopped' || engineParam === 'late' ? engineParam : 'running';
  const calParam = params.get('calendar');
  const calendar: CalendarScenario = calParam === 'denied' || calParam === 'waiting' ? calParam : 'ok';
  const s: DemoState = dataset === 'worst' ? worstState() : normalState(scenario, calendar, params.get('feed') === 'notes');
  // "?chats=off": the screens when chats run in the Claude app.
  if (params.get('chats') === 'off') {
    s.can = { run: false, reason: 'Chats run in the Claude app. HQ shows them here.' };
  }
  if (dataset === 'empty') {
    // Nothing booked, nothing to do, no news: every empty state at once.
    s.needs = s.needs.filter((n) => n.kind === 'engine');
    s.updates = [];
    s.notes = [];
    s.calls = s.calls.filter((c) => c.status === 'past');
    s.forms = [];
    s.today = [];
    s.running = [];
    s.pendingNotes = [];
  }
  setClock(s.baseNow);
  // "?call=now": the first call started 8 minutes ago. "?call=witness": it has a programme witness, so no entry or form.
  // With "&chat=founder" the founder keeps the chat with that person.
  const callParam = params.get('call');
  if (callParam === 'now' || callParam === 'witness') {
    const first = s.calls.filter((c) => c.status === 'upcoming' && c.start).sort((a, b) => Date.parse(a.start ?? '') - Date.parse(b.start ?? ''))[0];
    if (first) {
      const base = Date.parse(s.baseNow);
      Object.assign(first, { start: isoAt(base - 8 * 60_000), end: isoAt(base + 22 * 60_000) });
      const witness = callParam === 'witness';
      s.forms.unshift({
        no: '6',
        date: s.baseNow.slice(0, 10),
        who: 'demo-6',
        person: first.person,
        organisation: first.organisation,
        callId: first.id,
        start: first.start,
        step: 'prepare',
        state: 'ready',
        clicked: null,
        offers: witness ? ['missed'] : ['form', 'missed'],
        newTimes: params.get('chat') === 'founder' ? 'founder' : 'autopilot',
        askedAt: null,
        line: witness ? 'This call has a programme witness, so there is no entry to prepare.' : '',
        portalUrl: '',
      });
    }
  }

  const now = () => isoAt(nowMs());
  const nowHm = () => hhmm(now());
  let seq = 0;
  const nextId = (p: string) => `${p}-${Date.now().toString(36)}-${++seq}`;

  const changed = (...screens: ScreenId[]) => window.setTimeout(() => emit({ type: 'changed', screens }), 0);
  const later = (msDelay: number, fn: () => void) => window.setTimeout(fn, msDelay);

  /* Derived screens ---------------------------------------------------- */
  const engine = () => ({ ...s.engine, autopilot: s.autopilot });
  const upcoming = () =>
    s.calls
      .filter((c) => c.status === 'upcoming' && c.start && Date.parse(c.start) + 30 * 60_000 > nowMs())
      .sort((a, b) => Date.parse(a.start ?? '') - Date.parse(b.start ?? ''));

  /** Today's calls that have not ended, as 'call' needs (the server adds these the same way). */
  const callNeeds = (): NeedItem[] =>
    upcoming()
      .filter((c) => dayDiff(c.start, nowMs()) === 0 && c.calendarFlag !== 'cancelled')
      .filter((c) => !s.ticked.has(`call-${c.id}`))
      .map((c: Call) => ({
        id: `call-${c.id}`,
        kind: 'call' as const,
        title: `Join the call with ${c.person}`,
        detail: [c.organisation, c.tentative ? 'Time not confirmed.' : ''].filter(Boolean).join('. '),
        cautions: [c.recordingNote, c.checkJoin, c.calendarNote].filter((x): x is string => Boolean(x)),
        source: 'Calendar',
        at: null,
        due: c.start,
        attention: true,
        action: c.join.kind === 'link' ? { label: `Join on ${c.join.label}`, kind: 'url' as const, target: c.join.url } : null,
        second: c.briefId ? { label: 'Open brief', kind: 'brief' as const, target: c.briefId } : null,
        answers: [],
        version: '',
        canTick: true,
      }));
  /** Engine first, then needs with a time (soonest first), then the rest (oldest first). */
  const allNeeds = (): NeedItem[] => {
    const list = [...s.needs, ...callNeeds()];
    const t = (v: string | null) => (v ? Date.parse(v) : Number.POSITIVE_INFINITY);
    const rank = (n: NeedItem) => (n.kind === 'engine' ? 0 : n.due ? 1 : 2);
    return list.sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? t(a.due) - t(b.due) : t(a.at) - t(b.at)));
  };
  const updatesNew = () => s.updates.filter((u) => u.unread).length;

  const home = (): HomeData => ({
    now: now(),
    nextUp: upcoming()[0] ?? null,
    needs: allNeeds(),
    forms: s.forms,
    updates: s.updates,
    updatesNew: updatesNew(),
    feed: s.feed,
    calls: upcoming(),
    today: s.today.filter((e) => Date.parse(e.end ?? e.start) > nowMs()),
    calendar: s.calendar,
    interviews: s.interviews,
    running: s.running,
    engine: engine(),
  });
  const outreach = (): OutreachData => ({
    now: now(),
    autopilot: s.autopilot,
    channels: s.channels,
    asks: s.needs
      .filter((n) => n.kind === 'decide' || n.kind === 'do' || n.kind === 'portal')
      .sort((a, b) => Date.parse(a.at ?? '0') - Date.parse(b.at ?? '0')),
    updates: s.updates,
    updatesNew: updatesNew(),
    feed: s.feed,
    notes: s.notes,
    doFirst: s.doFirst,
    runs: s.runs,
    runCount: s.runCount,
    calls: s.calls,
    rules: s.rules,
    interviews: s.interviews,
    pendingNotes: s.pendingNotes,
  });
  const tasks = (): TasksData => {
    const p = s.autopilot.paused;
    return {
      now: now(),
      tasks: s.tasks.map((t) => (t.pausable ? { ...t, paused: p ? { until: p.until, confirmed: p.confirmedAt !== null } : null } : t)),
    };
  };
  const health = (): HealthData => ({
    now: now(),
    engine: engine(),
    sources: s.sources,
    calendar: s.calendar,
    settings: s.settings,
    version: s.version,
  });
  const chats = (): ChatsData => {
    const order = { waiting: 0, working: 1, idle: 2 } as const;
    const list = [...s.chats].sort(
      (a, b) => order[a.state] - order[b.state] || Date.parse(b.lastActivityAt ?? '0') - Date.parse(a.lastActivityAt ?? '0'),
    );
    return { now: now(), chats: list, folders: s.folders, can: s.can };
  };
  const badge = (): Badge => {
    const att = allNeeds().filter((n) => n.attention);
    return {
      now: now(),
      needs: att.length,
      topNeeds: att.slice(0, 4),
      nextCall: upcoming()[0] ?? null,
      forms: s.forms.filter((f) => f.state !== 'sent'),
      autopilot: s.autopilot,
      engine: s.engine.state,
      settings: s.settings,
    };
  };

  /** The buttons a row had before the click, for Undo. */
  const offered = new Map<CallForm, CallClick[]>();
  /** "Send the form", "Prepare the entry" or "Didn't come" for a call that has started, or Undo. */
  const clickCall = (kind: CallClick, no: string | null, send: boolean): HomeData => {
    const f = s.forms.find((x) => x.no === no);
    if (!f || (f.state === 'ready' && !f.offers.includes(kind))) throw new HqError('HQ has no button for that call any more.', 'no_form');
    if (send ? f.state !== 'ready' : f.state !== 'asked' || f.clicked !== kind) {
      throw new HqError(send ? 'You clicked for this call already.' : 'The autopilot has already started on this one.', 'too_late');
    }
    const booked = kind === 'missed' ? s.calls.find((c) => c.id === f.callId) : undefined;
    if (!send) {
      Object.assign(f, { state: 'ready', clicked: null, offers: offered.get(f) ?? [kind], askedAt: null, line: '' });
      if (booked) {
        delete booked.missed;
        booked.status = Date.parse(booked.end ?? '') > nowMs() ? 'upcoming' : 'past';
      }
    } else {
      const askedAt = now();
      const run = hhmm(s.autopilot.nextRunAt);
      const own = kind === 'missed' && f.newTimes === 'founder';
      const does = kind === 'form' ? 'does it' : own ? 'logs it' : 'sends them new times';
      const yours = own ? ' The chat with them is yours, so a new time comes from you.' : '';
      offered.set(f, f.offers);
      Object.assign(f, { state: 'asked', clicked: kind, offers: [], askedAt, line: `The autopilot ${does} at its next run, ${run}.${yours}` });
      if (booked) Object.assign(booked, { status: 'past', missed: true });
      const step = (fn: () => void) => {
        if (f.askedAt !== askedAt) return;
        fn();
        emit({ type: 'changed', screens: ['home'] });
      };
      later(20_000, () =>
        step(() =>
          Object.assign(f, {
            state: 'working',
            line:
              kind === 'missed'
                ? `The autopilot has it, and ${does}.${yours} If they came after all, tell it in a note.`
                : `The autopilot has it. If the ${f.step === 'prepare' ? 'transcript' : 'recording'} is not ready yet, it tries again by itself.`,
          }),
        ),
      );
      later(40_000, () =>
        step(() => {
          if (kind === 'missed') s.forms = s.forms.filter((x) => x !== f);
          else if (f.step === 'prepare') Object.assign(f, { state: 'yours', clicked: null, line: 'The draft is in the portal: read it there and press Submit.', portalUrl: 'https://portal.example.edu/interviews' });
          else Object.assign(f, { state: 'sent', clicked: null, line: 'In the portal, and the confirmation form is sent.' });
        }),
      );
    }
    changed('home', 'outreach');
    return home();
  };

  /* Chats -------------------------------------------------------------- */
  const summary = (id: string) => {
    const c = s.chats.find((x) => x.id === id);
    if (!c) throw new HqError('This chat is not on this Mac any more. Pick another chat from the list.', 'not-found');
    return c;
  };
  const detail = (id: string): ChatDetail => {
    const chat = summary(id);
    let d = s.details[id];
    if (!d) {
      const hq = chat.origin === 'hq';
      d = detailOf(
        chat,
        [
          { id: `${id}-1`, role: 'user', at: chat.lastActivityAt, blocks: [{ type: 'text', text: `${chat.title}: start here.` }] },
          { id: `${id}-2`, role: 'assistant', at: chat.lastActivityAt, blocks: [{ type: 'text', text: 'Done. The result is saved in the project folder.' }] },
        ],
        { canWrite: hq, readOnlyReason: hq ? '' : 'Started in the Claude app. HQ can show it but not write in it.' },
      );
      s.details[id] = d;
    }
    d.chat = chat;
    return d;
  };
  const setChatState = (id: string, state: 'working' | 'waiting' | 'idle') => {
    const c = summary(id);
    c.state = state;
    c.lastActivityAt = now();
    const r = s.running.find((x) => x.chatId === id);
    if (r) {
      if (state === 'idle') s.running = s.running.filter((x) => x !== r);
      else {
        r.state = state;
        r.detail = state === 'working' ? `Working · ${c.project}` : 'Waiting for you';
        r.since = now();
      }
    } else if (state !== 'idle') {
      s.running.push({ id: `run-${id}`, title: c.title, state, detail: `Working · ${c.project}`, since: now(), chatId: id });
    }
  };
  const push = (id: string, role: ChatMessage['role'], blocks: ChatBlock[]) => {
    detail(id).messages.push({ id: nextId('msg'), role, at: now(), blocks });
  };
  const guardRun = () => {
    if (!s.can.run) throw new HqError(s.can.reason, 'engine-stopped');
  };

  /** One count per chat: a reply that was stopped, or followed by another, writes no more. */
  const turns: Record<string, number> = {};
  const writing = new Set<string>();

  /** Writes a reply word by word through chat-text events, then saves it. */
  const reply = (id: string, text: string, extra?: () => void) => {
    const turn = (turns[id] = (turns[id] ?? 0) + 1);
    setChatState(id, 'working');
    writing.add(id);
    const messageId = nextId('msg');
    const words = text.split(' ');
    let i = 0;
    const step = () => {
      if (turns[id] !== turn) return;
      i = Math.min(words.length, i + 2);
      emit({ type: 'chat-text', chatId: id, messageId, text: words.slice(0, i).join(' ') });
      if (i < words.length) {
        later(120, step);
        return;
      }
      detail(id).messages.push({ id: messageId, role: 'assistant', at: now(), blocks: [{ type: 'text', text }] });
      endTurn(id, extra);
    };
    later(700, step);
  };
  /** Claude is done: the founder is asked something, or the first waiting message goes out, or the chat rests. */
  const endTurn = (id: string, extra?: () => void) => {
    writing.delete(id);
    setChatState(id, 'idle');
    extra?.();
    const d = detail(id);
    if (!d.approval && !d.question) {
      const next = d.queued.shift();
      if (next !== undefined) {
        push(id, 'user', [{ type: 'text', text: next }]);
        reply(id, SECOND_REPLY);
      }
    }
    emit({ type: 'chat', chatId: id });
    emit({ type: 'changed', screens: ['chats', 'home'] });
  };

  const removeNeed = (pred: (n: DemoState['needs'][number]) => boolean) => {
    s.needs = s.needs.filter((n) => !pred(n));
  };

  /* Handlers ------------------------------------------------------------- */
  type Handler<K extends ApiKey> = (id: string, body: Req<K>) => Res<K>;
  const handlers: { [K in ApiKey]: Handler<K> } = {
    'GET /api/meta': () => ({ version: s.version, demo: true, windows: 1 }),
    'GET /api/home': () => home(),
    'GET /api/outreach': () => outreach(),
    'GET /api/tasks': () => tasks(),
    'GET /api/tasks/:id/instructions': (id) => {
      const t = s.instructions[id];
      if (!t) throw new HqError('This task has no instructions file yet. Run it once in the Claude app to create one.', 'not-found');
      return t;
    },
    'GET /api/health': () => health(),
    'GET /api/chats': () => chats(),
    'GET /api/chats/:id': (id) => detail(id),
    'GET /api/badge': () => badge(),
    'GET /api/briefs/:id': () => 'application/pdf',
    'GET /api/events': () => ({ type: 'hello', version: s.version }),

    'POST /api/engine/show': () => ({ shown: true }),
    'POST /api/engine/start': () => {
      s.engine = {
        ...s.engine,
        state: 'running',
        claudeApp: { running: true, detail: `Hidden. Started ${nowHm()} by HQ.` },
      };
      s.autopilot = { ...s.autopilot, late: false, missedRuns: 0 };
      s.can = { run: true, reason: '' };
      removeNeed((n) => n.kind === 'engine');
      const ap = s.running.find((r) => r.id === 'autopilot');
      if (ap) Object.assign(ap, { state: 'working', detail: 'Working · catching up', since: now() });
      changed('home', 'health', 'chats', 'outreach');
      return health();
    },
    'POST /api/health/recheck': () => {
      s.sources = s.sources.map((x) => ({ ...x, readAt: now(), message: x.state === 'ok' ? `Read at ${nowHm()}` : x.message }));
      return health();
    },
    'PUT /api/settings': (_id, body) => {
      s.settings = { ...s.settings, ...body };
      return health();
    },
    'POST /api/needs/:id/tick': (id) => {
      const n = allNeeds().find((x) => x.id === id);
      if (!n) throw new HqError('This item is already gone. The list will reload.', 'not-found');
      if (!n.canTick) throw new HqError('This item clears by itself when it is handled. Open it instead.', 'cannot-tick');
      removeNeed((x) => x.id === id);
      s.ticked.add(id);
      changed('home', 'outreach');
      return home();
    },
    'POST /api/needs/:id/answer': (id, body) => {
      const n = s.needs.find((x) => x.id === id);
      if (!n) throw new HqError('This question is already answered. The list will reload.', 'not-found');
      if (n.kind !== 'decide' || n.answers.length === 0) throw new HqError('This one has no Yes or No. Click Done and the autopilot asks it again in plain words.', 'cannot_answer');
      if (body.version !== n.version) throw new HqError('This question changed while it was on your screen. Read it again, then answer.', 'changed');
      removeNeed((x) => x.id === id);
      s.pendingNotes = [{ id: nextId('note'), text: `${body.answer === 'yes' ? 'Yes' : 'No'}: ${n.title}`, sentAt: now() }, ...s.pendingNotes];
      changed('home', 'outreach');
      return home();
    },
    'POST /api/interviews/:id/form': (no, body) => clickCall('form', no, body.send),
    'POST /api/interviews/:id/missed': (no, body) => clickCall('missed', no, body.send),
    'POST /api/updates/seen': () => {
      s.updates = s.updates.map((u) => ({ ...u, unread: false }));
      changed('home', 'outreach');
      return home();
    },

    'POST /api/autopilot/pause': (_id, body) => {
      if (!s.autopilot.controllable) throw new HqError('Steering the autopilot from HQ is not switched on yet.', 'not-controllable');
      let until: string | null = null;
      if (body.mode === 'hour') until = isoAt(nowMs() + 3_600_000);
      if (body.mode === 'morning') {
        const d = new Date(nowMs() + 3 * 3_600_000);
        d.setUTCDate(d.getUTCDate() + 1);
        d.setUTCHours(7, 0, 0, 0);
        until = isoAt(d.getTime() - 3 * 3_600_000);
      }
      const askedAt = now();
      s.autopilot = { ...s.autopilot, paused: { until, askedAt, confirmedAt: null } };
      later(20_000, () => {
        if (s.autopilot.paused?.askedAt === askedAt) {
          s.autopilot = { ...s.autopilot, paused: { ...s.autopilot.paused, confirmedAt: now() } };
          emit({ type: 'changed', screens: ['outreach', 'home'] });
        }
      });
      const ap = s.running.find((r) => r.id === 'autopilot');
      if (ap) Object.assign(ap, { state: 'idle', detail: 'Paused by you', since: now() });
      changed('home', 'outreach', 'health');
      return outreach();
    },
    'POST /api/autopilot/resume': () => {
      s.autopilot = { ...s.autopilot, paused: null };
      const ap = s.running.find((r) => r.id === 'autopilot');
      if (ap) Object.assign(ap, { state: 'working', detail: 'Working · back from a pause', since: now() });
      changed('home', 'outreach', 'health');
      return outreach();
    },
    'POST /api/autopilot/channel': (_id, body) => {
      const ch = s.channels.find((c) => c.id === body.id);
      if (!ch) throw new HqError('HQ does not know this channel. Reload the window.', 'not-found');
      ch.sending = { on: body.on, pending: true };
      later(20_000, () => {
        ch.sending = { ...ch.sending, pending: false };
        emit({ type: 'changed', screens: ['outreach'] });
      });
      return outreach();
    },
    'POST /api/autopilot/note': (_id, body) => {
      const text = body.text.trim();
      if (!text) throw new HqError('The note is empty. Write what the autopilot should know, then send it.', 'empty');
      s.pendingNotes = [{ id: nextId('note'), text, sentAt: now() }, ...s.pendingNotes];
      return outreach();
    },

    'PUT /api/tasks/:id/instructions': (id, body) => {
      const t = s.instructions[id];
      if (!t) throw new HqError('This task has no instructions file. Reload the window.', 'not-found');
      s.instructions[id] = { ...t, text: body.text, savedAt: now() };
      return s.instructions[id]!;
    },
    'POST /api/chats': (_id, body) => {
      guardRun();
      const folder = s.folders.find((f) => f.path === body.folder);
      const id = nextId('chat');
      const title = body.prompt.trim().split(/\s+/).slice(0, 6).join(' ') || 'New chat';
      s.chats.unshift({
        id,
        title,
        folder: body.folder,
        project: folder?.label ?? body.folder,
        state: 'working',
        lastActivityAt: now(),
        origin: 'hq',
        model: MODEL_WORDS[body.model] ?? body.model,
        effort: body.effort,
        mode: body.mode,
        archived: false,
      });
      if (folder) Object.assign(folder, { model: body.model, effort: body.effort, mode: body.mode });
      s.details[id] = detailOf(summary(id), [{ id: nextId('msg'), role: 'user', at: now(), blocks: [{ type: 'text', text: body.prompt }] }]);
      reply(id, 'Started. I read the folder and will write the result in a new file when I am done.');
      changed('chats', 'home');
      return detail(id);
    },
    'POST /api/chats/:id/message': (id, body) => {
      guardRun();
      const d = detail(id);
      if (!d.canWrite) throw new HqError(d.readOnlyReason || 'This chat is view-only here.', 'read-only');
      if (d.chat.state !== 'idle') {
        if (d.queued.length >= 5) throw new HqError('5 messages are waiting already. Wait until Claude is done, then send this one.', 'queue-full');
        d.queued.push(body.text);
        // A chat that only looks busy gets done after a while, so the waiting messages go out.
        if (d.chat.state === 'working' && !writing.has(id)) {
          writing.add(id);
          const turn = (turns[id] = (turns[id] ?? 0) + 1);
          later(12_000, () => {
            if (turns[id] === turn) endTurn(id);
          });
        }
        return d;
      }
      push(id, 'user', [{ type: 'text', text: body.text }]);
      const n = (s.replies[id] = (s.replies[id] ?? 0) + 1);
      if (n % 2 === 1) reply(id, MARKDOWN_REPLY);
      else {
        reply(id, 'Understood. Three questions before I go on.', () => {
          d.question = threeQuestions(id, now(), nextId('q'))[0]!;
          setChatState(id, 'waiting');
        });
      }
      changed('chats');
      return d;
    },
    'POST /api/chats/:id/stop': (id) => {
      const d = detail(id);
      turns[id] = (turns[id] ?? 0) + 1;
      writing.delete(id);
      d.queued = [];
      push(id, 'assistant', [{ type: 'notice', text: `You stopped Claude at ${nowHm()}.`, tone: 'plain' }]);
      d.approval = null;
      d.question = null;
      setChatState(id, 'idle');
      removeNeed((n) => n.kind === 'approval' && n.action?.target === id);
      changed('chats', 'home');
      return d;
    },
    'POST /api/chats/:id/continue': (id) => {
      guardRun();
      const src = detail(id);
      const copyId = nextId('chat');
      s.chats.unshift({ ...src.chat, id: copyId, title: `${src.chat.title} (continued)`, origin: 'hq', state: 'idle', lastActivityAt: now() });
      s.details[copyId] = { ...src, chat: summary(copyId), messages: [...src.messages], canWrite: true, readOnlyReason: '', approval: null, question: null, queued: [] };
      changed('chats');
      return detail(copyId);
    },
    'POST /api/chats/:id/approval': (id, body) => {
      const d = detail(id);
      if (!d.approval || d.approval.id !== body.approvalId) throw new HqError('This question was already answered. The chat will reload.', 'stale');
      const hm = nowHm();
      const first = d.approval.id === 'appr-1';
      d.approval = null;
      removeNeed((n) => n.kind === 'approval' && n.action?.target === id);
      if (body.decision === 'deny') {
        push(id, 'assistant', [{ type: 'notice', text: `You denied this at ${hm}.`, tone: 'warn' }]);
        reply(id, 'I did not do it. Tell me what to do instead.');
      } else {
        push(id, 'assistant', [{ type: 'notice', text: `You allowed this at ${hm}.`, tone: 'good' }]);
        if (first) {
          // The next request comes right after: a long command.
          reply(id, 'Added 9 rows. Now I take out everyone who already got an email.', () => {
            d.approval = approvalFrom(
              { id: nextId('appr'), chatId: id, askedAt: now(), title: 'Claude wants to run a command', target: 'python3, in ~/FounderProject', summary: 'Rewrites queue/send-queue.csv without the people in outreach-log.csv, and keeps a copy of the old file.' },
              LONG_COMMAND,
              ' ',
            );
            setChatState(id, 'waiting');
          });
        } else reply(id, SECOND_REPLY);
      }
      changed('chats', 'home');
      return d;
    },
    'POST /api/chats/:id/answer': (id, body) => {
      const d = detail(id);
      if (!d.question || d.question.id !== body.questionId) throw new HqError('This question was already answered. The chat will reload.', 'stale');
      const parts = [...body.picked, body.other.trim()].filter(Boolean);
      const { index, total } = d.question;
      const stem = d.question.id.replace(/-\d+$/, '');
      push(id, 'user', [{ type: 'text', text: parts.join(', ') }]);
      d.question = index < total ? (threeQuestions(id, now(), stem)[index] ?? null) : null;
      if (!d.question) reply(id, `Thanks. That is all I need. The last answer was: **${parts.join(', ')}**.`);
      changed('chats', 'home');
      return d;
    },
    'POST /api/chats/:id/settings': (id, body) => {
      const c = summary(id);
      if (body.model) c.model = MODEL_WORDS[body.model] ?? body.model;
      if (body.effort) c.effort = body.effort;
      if (body.mode) c.mode = body.mode;
      changed('chats');
      return detail(id);
    },
  };

  return async <K extends ApiKey>(key: K, id: string | null, body: Req<K>): Promise<Res<K>> => {
    // A short wait, like a real request.
    await new Promise((r) => window.setTimeout(r, key.startsWith('GET') ? 60 : 140));
    const h = handlers[key] as Handler<K>;
    // Copy so screens never hold the demo's live objects.
    return structuredClone(h(id ?? '', body));
  };
}
