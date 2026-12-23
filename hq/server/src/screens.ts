/**
 * Builds the data of each screen from the readers. One function per screen;
 * each returns exactly the shape in shared/types.ts.
 */
import type {
  CallForm,
  ChatSummary,
  AutopilotSummary,
  Badge,
  CalendarStatus,
  Call,
  ChannelId,
  ChannelRow,
  ChatsData,
  DayEvent,
  EngineSummary,
  FolderChoice,
  HealthData,
  HomeData,
  InterviewProgress,
  NeedAction,
  NeedItem,
  OutreachData,
  RawNote,
  RunningItem,
  ScheduledTask,
  SourceStatus,
  TasksData,
  UpdateItem,
} from '../../shared/types.ts';
import { portalHost } from '../../shared/sites.ts';
import path from 'node:path';
import { HOME, KIT, KIT_CONFIG, PATHS, STAGE02, tilde, VERSION } from './config.ts';
import { dismissedAt, getSettings, getValue, updatesSeenAt } from './db.ts';
import { hqChats, type HqWait } from './hq-chats.ts';
import { intervalMinutes, nextRun, parseCron, runsBetween, describeCron } from './lib/cron.ts';
import { exists, missing, mtime, readText, shortId, signature, SourceError } from './lib/files.ts';
import { clip, count, findLink, firstSentence, organisationText, plainName, quoted } from './lib/text.ts';
import { dayLabel, daysBetween, isoOrNull, riyadhClock, riyadhDate, riyadhMidnight, toIso } from './lib/time.ts';
import { orderCalls, readBookings, readBriefs, type Booking, type Brief } from './readers/bookings.ts';
import { readEngineFacts, readUsage, type EngineFacts, type Usage } from './readers/engine.ts';
import { calendarStatus, mergeCalendar, readCalendar, type CalendarRead } from './readers/calendar.ts';
import { FEED_MISSING, NEED_DETAIL_MAX, readFeed, type FeedNeedRow, type FeedRead } from './readers/feed.ts';
import { applyPortal, ASK_RECORDING, emptyInterviews, freeMissed, readInterviews, recordingNotes, settleToday, type InterviewSlot, type Interviews } from './readers/interviews.ts';
import { newsFrom, type News } from './readers/news.ts';
import { newTimesFrom, readOutreach, type OutreachNumbers } from './readers/outreach.ts';
import {
  byState,
  hqRunning,
  chatList,
  projectName,
  readAppRecords,
  readLiveSessions,
  runningNow,
  type AppRecord,
  type LiveSession,
} from './readers/sessions.ts';
import { Sources } from './readers/sources.ts';
import { parseState, readState, type StateFile } from './readers/state.ts';
import { findTimetableFiles, nextStart, readTaskRecords, toScheduledTask, usualStartDelay, type TaskRecord } from './readers/tasks.ts';
import { missClicks, neverStarted, readControl, stepMissing, withdrawStaleAnswers, withdrawStaleForms, type ControlState } from './control.ts';
import { callForms, formRows, missedCalls, missRows } from './forms.ts';
import { alertOf, causeLine, pauseTrouble, type PauseTrouble } from './notice.ts';

const EMPTY_STATE: StateFile = parseState('', new Date(0));
/** How long a feed or a tracker may stay unreadable before the answers given to its questions, or the clicks on its calls, are taken back. */
export const FEED_SETTLE_MS = 30_000;
/** A tracker written less than this ago may be half of one: a click on a call is not taken back on its word yet. */
export const TRACKER_SETTLE_MS = 3_000;

/** For the feed and the tracker: when the first of the looks that failed in a row was. */
const unreadSince = new Map<string, number>();

export interface Bundle {
  now: Date;
  sources: Sources;
  state: StateFile;
  /** The autopilot's feed, or why it could not be read. */
  feed: FeedRead;
  /** Bookings joined with the Mac calendar (the plain bookings when there is no calendar). */
  bookings: Booking[];
  calendar: CalendarStatus;
  /** Other events of today and tomorrow on the Mac calendar. */
  today: DayEvent[];
  /** When the founder last marked the updates as read. */
  seenAt: Date | null;
  briefs: Brief[];
  interviews: Interviews | null;
  numbers: OutreachNumbers;
  taskRecords: TaskRecord[];
  records: AppRecord[];
  live: LiveSession[];
  /** HQ's own chats, and which of them wait for the founder. */
  hq: ChatSummary[];
  waits: HqWait[];
  facts: EngineFacts;
  usage: Usage;
  control: ControlState;
}

/** "Go on without it" was chosen in the first steps. */
const calendarSkipped = (): boolean => getValue<{ noCalendar?: unknown } | null>('setup.progress', null)?.noCalendar === true;

/** Reads every source once. Each reader keeps its own cache, so this is cheap to call per request. */
export function gather(now = new Date()): Bundle {
  const sources = new Sources(now);

  // Without the kit's settings HQ does not know where the project is: Health says so first.
  if (KIT.problem) {
    sources.read<null>(
      { id: 'kit', label: "Kit settings", readFrom: tilde(KIT_CONFIG) },
      () => {
        throw new SourceError(KIT.problem);
      },
      null,
    );
  }

  const feed = sources.read<FeedRead>(
    { id: 'feed', label: 'Autopilot feed', readFrom: 'dashboard-feed.json' },
    () => {
      const value = readFeed();
      const f = value.feed;
      return {
        value,
        found: f ? `${count(f.needs.length, 'need')}, ${count(f.updates.length, 'update')}` : 'Nothing',
        warn: f ? undefined : value.problem,
        // Before its first run there can be no feed.
        nothing: !f && value.problem === FEED_MISSING && neverRan(now),
      };
    },
    { feed: null, problem: FEED_MISSING },
  );

  const state = sources.read(
    { id: 'state', label: 'Autopilot notes', readFrom: 'autopilot-state.md' },
    () => {
      const value = readState(now);
      const waiting = value.waiting.filter((entry) => !entry.done).length;
      const empty = value.runs.length === 0 && value.waiting.length === 0 && value.rules.length === 0;
      return {
        value,
        found: `${count(waiting, 'waiting item')}, ${count(value.runs.length, 'run')}`,
        warn: empty ? 'The file has none of the sections HQ knows: Waiting on the founder, Standing facts, Run log.' : undefined,
      };
    },
    EMPTY_STATE,
  );

  const briefs = sources.read(
    { id: 'briefs', label: 'Meeting briefs', readFrom: 'interviews/briefs/*.html, *.pdf' },
    () => {
      const value = readBriefs();
      return { value, found: count(value.length, 'brief') };
    },
    [] as Brief[],
  );

  const rawBookings = sources.read(
    { id: 'bookings', label: 'Booked calls', readFrom: 'bookings.csv' },
    () => {
      const value = readBookings(now);
      const upcoming = value.filter((b) => b.call.status === 'upcoming').length;
      return { value, found: `${count(value.length, 'call')}, ${upcoming} to come` };
    },
    [] as Booking[],
  );

  const calendarRead = sources.read<CalendarRead>(
    { id: 'calendar', label: 'Mac calendar', readFrom: 'Calendar on this Mac' },
    () => {
      const value = readCalendar();
      const status = calendarStatus(value, now);
      return {
        value,
        found:
          status.state === 'denied'
            ? 'Not allowed'
            : value.data
              ? `${count(value.data.events.length, 'event')}, ${count(value.data.calendars.length, 'calendar')}`
              : 'Nothing',
        // Saying no is a choice, and HQ works without the calendar.
        warn: status.state === 'waiting' && !calendarSkipped() ? status.message : undefined,
      };
    },
    { data: null, problem: '' },
  );
  const read = calendarStatus(calendarRead, now);
  const calendar: CalendarStatus = read.state !== 'ok' && calendarSkipped() ? { ...read, skipped: true } : read;
  const merged = mergeCalendar(rawBookings, calendarRead.data, now);

  const portal = feed.feed?.portal ?? null;
  const tracked = sources.read<{ interviews: Interviews; missed: ReadonlySet<Call> } | null>(
    { id: 'tracker', label: 'Interview tracker', readFrom: 'interview-tracker.csv' },
    () => {
      const tracker = readInterviews(now);
      const people = merged.bookings.map((booking) => ({ call: booking.call, email: booking.email }));
      // First the calls nobody came to: they are no interviews, whatever the clock or the portal's count says.
      const missed = missedCalls(tracker.slots, people, missClicks(now));
      const interviews = applyPortal(settleToday(freeMissed(tracker, missed.slots, now), people, now), portal, now);
      const warnings: string[] = [];
      if (tracker.slots.length < STAGE02.target) {
        warnings.push(`Only ${tracker.slots.length} of ${STAGE02.target} slots are in the file.`);
      }
      if (portal && portal.submitted !== tracker.progress.submitted) {
        warnings.push(
          `The portal shows ${portal.submitted} submitted, the tracker ${tracker.progress.submitted}. The autopilot corrects the tracker at its next portal check.`,
        );
      }
      return {
        value: { interviews, missed: missed.calls },
        found: `${count(tracker.slots.length, 'slot')}, ${tracker.progress.submitted} submitted`,
        warn: warnings.length > 0 ? warnings.join(' ') : undefined,
      };
    },
    null,
  );
  const interviews = tracked?.interviews ?? null;
  // A call the founder says nobody came to is over from that click on. The next one takes its place.
  const bookings = merged.bookings.map((booking) =>
    tracked?.missed.has(booking.call) ? { ...booking, call: { ...booking.call, status: 'past' as const, missed: true } } : booking,
  );

  const numbers = readOutreach(
    sources,
    (interviews?.slots ?? []).map((slot) => ({ name: slot.name, notes: slot.notes })),
  );


  const taskRecords = sources.read(
    { id: 'tasks', label: 'Scheduled tasks', readFrom: 'Claude app, scheduled-tasks.json' },
    () => {
      const value = readTaskRecords();
      const on = value.filter((task) => task.enabled).length;
      const hasAutopilot = value.some((task) => task.id === STAGE02.autopilotTaskId);
      return {
        value,
        found: `${count(value.length, 'task')}, ${on} on`,
        warn: hasAutopilot ? undefined : `The task "${STAGE02.autopilotTaskId}" is not in the timetable.`,
        nothing: value.length === 0 && findTimetableFiles().length === 0,
      };
    },
    [] as TaskRecord[],
  );

  const records = sources.read(
    { id: 'chats', label: 'Chats', readFrom: 'Claude app, chat records' },
    () => {
      const value = readAppRecords();
      const chats = value.filter((record) => !record.archived && record.taskId === '').length;
      return {
        value,
        found: `${count(chats, 'chat')}, ${count(value.length - chats, 'task run and archived chat', 'task runs and archived chats')}`,
        nothing: missing(PATHS.appSessionsDir),
      };
    },
    [] as AppRecord[],
  );

  const live = sources.read(
    { id: 'live', label: 'Open sessions', readFrom: '~/.claude/sessions' },
    () => {
      const value = readLiveSessions();
      const working = value.filter((session) => session.state === 'working').length;
      return { value, found: `${value.length} open, ${working} working` };
    },
    [] as LiveSession[],
  );

  const ownTranscripts = hqChats()?.transcripts() ?? new Set<string>();

  const usage = sources.read(
    { id: 'usage', label: 'Plan usage', readFrom: 'Claude app, plan-usage-history.json' },
    () => {
      if (missing(PATHS.usageFile)) return { value: { fiveHour: null, sevenDay: null, at: null } as Usage, found: '', nothing: true };
      const value = readUsage();
      const known = value.fiveHour !== null || value.sevenDay !== null;
      return {
        value,
        found: known ? `5-hour ${value.fiveHour ?? '?'}%, 7-day ${value.sevenDay ?? '?'}%` : 'No samples',
        warn: known ? undefined : 'The Claude app has not recorded any usage yet.',
      };
    },
    { fiveHour: null, sevenDay: null, at: null } as Usage,
  );

  // Before the control file is read: an answer whose question changed or left the feed is taken back.
  // A feed that cannot be read for a moment loses the founder nothing. One that was rewritten into something
  // HQ cannot read, and stays that way, may hold other questions now: the founder's answers go back then too.
  const settled = (file: string, ms: number): boolean => {
    const written = mtime(file);
    // A time ahead of the clock is no reason to wait either.
    return written !== null && Math.abs(now.getTime() - written.getTime()) >= ms;
  };
  // Counted from the first look that failed, not from the last change: a file that is days old can fail for a moment too.
  const stuck = (file: string): boolean => {
    const since = unreadSince.get(file) ?? now.getTime();
    unreadSince.set(file, Math.min(since, now.getTime()));
    return now.getTime() - since >= FEED_SETTLE_MS && settled(file, FEED_SETTLE_MS);
  };
  if (feed.feed) {
    unreadSince.delete(PATHS.feedFile);
    withdrawStaleAnswers(new Map(feed.feed.needs.filter((row) => row.answerable).map((row) => [row.id, needVersion(row)])), now);
  } else if (stuck(PATHS.feedFile)) withdrawStaleAnswers(new Map(), now);
  // The same for a click on a call: it is for the person the founder saw in that row of the tracker.
  const people = bookings.map((booking) => ({ call: booking.call, email: booking.email }));
  if (interviews) {
    unreadSince.delete(PATHS.tracker);
    const { slots } = interviews;
    if (settled(PATHS.tracker, TRACKER_SETTLE_MS)) withdrawStaleForms({ form: [...formRows(slots).values()], missed: [...missRows(slots, people).values()] }, now);
  } else if (stuck(PATHS.tracker)) withdrawStaleForms(null, now);
  const control = readControl(sources);
  // A call whose tracker row has a programme witness in place of a recording says so wherever it is shown.
  const recording = interviews ? recordingNotes(people, interviews) : new Map<Call, string>();
  return {
    now,
    sources,
    state,
    feed,
    bookings: bookings.map((booking) => {
      const note = recording.get(booking.call);
      if (!note) return booking;
      return { ...booking, call: { ...booking.call, recordingNote: note, recordingFlag: note === ASK_RECORDING ? ('ask' as const) : ('no' as const) } };
    }),
    calendar,
    today: merged.today,
    seenAt: updatesSeenAt(),
    briefs,
    interviews,
    numbers,
    // The start wait of each task, steadied with the starts of its recent runs.
    taskRecords: taskRecords.map((task) => {
      const cron = task.cron ? parseCron(task.cron) : null;
      if (!cron) return task;
      const starts = records.filter((record) => record.taskId === task.id).map((record) => record.createdAt);
      return { ...task, startDelayMs: usualStartDelay(cron, starts, task.startDelayMs) };
    }),
    records,
    // HQ's own engines are open sessions too: HQ shows them as its chats.
    live: live.filter((session) => !ownTranscripts.has(session.transcriptId)),
    hq: hqChats()?.list() ?? [],
    waits: hqChats()?.waits() ?? [],
    facts: readEngineFacts(),
    usage,
    control,
  };
}

/** True while the autopilot has logged no run at all. False when its notes cannot be read. */
function neverRan(now: Date): boolean {
  try {
    return readState(now).runs.length === 0;
  } catch (error) {
    return error instanceof SourceError && error.missing;
  }
}

/* ------------------------------------------------------------------ */
/* Autopilot and engine                                                */
/* ------------------------------------------------------------------ */

/** Why a pause from HQ may not stop the autopilot, or null. */
function troubleOf(b: Bundle): PauseTrouble | null {
  const task = b.taskRecords.find((record) => record.id === STAGE02.autopilotTaskId);
  const unread = !task && !b.sources.ok('tasks');
  return pauseTrouble({
    mayRun: task?.enabled === true || (unread && (b.control.pauseFailed === true || b.control.blocked === true)),
    installed: b.control.installed || unread,
    stepMissing: stepMissing(),
    pauseFailed: b.control.pauseFailed === true,
    blocked: b.control.blocked === true,
  });
}

function noticeOf(b: Bundle, enabled: boolean): AutopilotSummary['notice'] {
  const trouble = troubleOf(b);
  if (trouble) return alertOf(trouble);
  const { cause } = b.control;
  // Without a task that is switched on there is nothing to resume, but a new database is always said.
  if (!cause || (!enabled && cause !== 'database')) return undefined;
  return { text: causeLine(cause, b.control.startFirst === true || neverStarted()), alert: false };
}

export function autopilotSummary(b: Bundle): AutopilotSummary {
  const task = b.taskRecords.find((record) => record.id === STAGE02.autopilotTaskId);
  const cron = task?.cron ? parseCron(task.cron) : null;
  const enabled = task?.enabled === true;
  const lastRun = task?.lastRunAt ?? null;

  // A run in progress shows as an open, working session that the task started.
  const runIds = new Set(b.records.filter((r) => r.taskId === STAGE02.autopilotTaskId).map((r) => r.id));
  const runningNowFlag = b.live.some((session) => session.state === 'working' && runIds.has(session.hostId));

  let missedRuns = 0;
  let late = false;
  if (enabled && cron && lastRun && b.facts.claudeApp && !runningNowFlag) {
    missedRuns = runsBetween(cron, lastRun, b.now);
    // One run can take longer than the gap to the next, so one or two skipped slots are normal.
    const grace = 5 * 60_000;
    const lastSlot = missedRuns > 0 ? lastDueBefore(cron, lastRun, b.now) : null;
    late = missedRuns >= 3 && lastSlot !== null && b.now.getTime() - lastSlot.getTime() > grace;
  }

  // Today so far: how many timetable times came up, and how many runs the Claude app started.
  let today: AutopilotSummary['today'] = null;
  if (task && cron) {
    const dayStart = riyadhMidnight(b.now);
    const wait = task.startDelayMs;
    const due = runsBetween(cron, new Date(dayStart.getTime() - 1), new Date(b.now.getTime() - wait), 400);
    const ran = b.records.filter((r) => r.taskId === STAGE02.autopilotTaskId && r.createdAt >= dayStart.getTime()).length;
    today = { due, ran };
  }

  const newest = b.state.runs[0];
  let lastRunText = newest ? firstSentence(newest.text, 170) : '';
  // A quick run that finds nothing new writes no log entry, so the newest entry can be from an
  // earlier run. Say which run the words belong to.
  if (newest?.when && lastRun && lastRun.getTime() - newest.when.getTime() > 10 * 60_000) {
    lastRunText = `${runningNowFlag ? 'Working now.' : 'Nothing new logged.'} Latest entry, ${riyadhClock(newest.when)}: ${lastRunText}`;
  }
  const notice = noticeOf(b, enabled);
  return {
    enabled,
    paused: b.control.paused,
    ...(notice ? { notice } : {}),
    ...(b.control.blocked ? { unread: true } : {}),
    ...(b.control.startFirst ? { startFirst: true } : {}),
    timetable: task ? describeCron(task.cron) : 'Not in the timetable',
    // A timetable that was read and has no such task is one thing; one HQ could not read is another.
    ...(task ? {} : { task: b.sources.ok('tasks') ? ('none' as const) : ('unread' as const) }),
    ...(enabled && !b.control.installed && stepMissing() ? { stepMissing: true } : {}),
    lastRunAt: isoOrNull(lastRun),
    nextRunAt: enabled && cron ? isoOrNull(nextStart(cron, b.now, task?.startDelayMs ?? 0)) : null,
    lastRunText,
    late,
    missedRuns: late ? missedRuns : 0,
    controllable: b.control.installed,
    today,
  };
}

/** The latest due time at or before `to` (after `from`). */
function lastDueBefore(cron: NonNullable<ReturnType<typeof parseCron>>, from: Date, to: Date): Date | null {
  const step = intervalMinutes(cron) ?? 60;
  // Start a little before `to` and walk forward: cheap, and exact for evenly spaced timetables.
  let cursor = new Date(Math.max(from.getTime(), to.getTime() - (step + 1) * 60_000 * 4));
  let last: Date | null = null;
  for (let i = 0; i < 50; i += 1) {
    const next = nextRun(cron, cursor);
    if (!next || next.getTime() > to.getTime()) break;
    last = next;
    cursor = next;
  }
  return last;
}

export function engineSummary(b: Bundle, autopilot = autopilotSummary(b)): EngineSummary {
  const f = b.facts;
  const state: EngineSummary['state'] = !f.claudeApp ? 'stopped' : autopilot.late ? 'late' : 'running';
  return {
    state,
    claudeApp: {
      running: f.claudeApp,
      detail: f.claudeApp ? 'Open' : 'Closed. Scheduled tasks and the autopilot do not run.',
    },
    autopilot,
    chrome: {
      running: f.chrome,
      connected: f.chrome && f.chromeLinked,
      detail: !f.chrome
        ? 'Closed. The autopilot needs Chrome for LinkedIn and email.'
        : f.chromeLinked
          ? 'Open and linked to Claude'
          : 'Open, but the Claude extension is not linked',
    },
    mac: {
      onPower: f.onPower,
      battery: f.battery,
      detail:
        f.onPower === null
          ? 'Power state unknown'
          : f.onPower
            ? 'Plugged in. Tasks stop while the Mac sleeps.'
            : 'Not plugged in. Tasks stop while the Mac sleeps.',
    },
    usage: b.usage,
  };
}

/* ------------------------------------------------------------------ */
/* Needs you and Updates                                               */
/* ------------------------------------------------------------------ */

const UPDATE_MAX_AGE_MS = 7 * 86_400_000;

/**
 * A button for a link, named after where it really goes: "Open LinkedIn" for a site HQ knows, else
 * the site's own address ("Open example.org"). The words beside a link came from an email or a web
 * page; the button's name comes from the link alone.
 */
/** The programme's portal, by the address in the settings. */
const PORTAL = portalHost(STAGE02.portalUrl);

export function linkAction(url: string): NeedAction {
  const link = findLink(url, PORTAL);
  return { label: `Open ${link ? link.label : 'link'}`, kind: 'url', target: url };
}

/** "Join the call with " + name + " (not confirmed)", with the name cut so that the whole stays within `max`. */
function fit(before: string, name: string, after: string, max: number): string {
  return `${before}${clip(name, Math.max(8, max - before.length - after.length))}${after}`;
}

function sentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  const cap = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?…]$/.test(cap) ? cap : `${cap}.`;
}

function need(partial: Pick<NeedItem, 'id' | 'kind' | 'title' | 'detail' | 'source'> & Partial<NeedItem>): NeedItem {
  return { at: null, due: null, attention: true, action: null, second: null, answers: [], version: '', canTick: false, cautions: [], ...partial };
}

/** The news of this bundle: the autopilot's feed, or its notes when the feed is missing. */
export function newsOf(b: Bundle): News {
  return newsFrom(b.feed, b.state, b.now);
}

/** A pause from HQ may not hold: it cannot be ticked off, and goes when it is put right. */
function pauseNeeds(b: Bundle): NeedItem[] {
  const trouble = troubleOf(b);
  if (!trouble) return [];
  const { id, title, detail } = trouble;
  // Outreach has the message for Claude that updates the instructions.
  const action: NeedAction | null = id === 'pause-not-read' ? { label: 'Open Outreach', kind: 'screen', target: 'outreach' } : null;
  return [need({ id, kind: 'engine', title, detail, source: 'Engine', action })];
}

function engineNeeds(engine: EngineSummary): NeedItem[] {
  if (engine.state === 'stopped') {
    return [
      need({
        id: 'engine-stopped',
        kind: 'engine',
        title: 'The engine is not running',
        detail: 'The Claude app is closed, so the autopilot and the scheduled tasks are stopped.',
        source: 'Engine',
        action: { label: 'Start engine', kind: 'start-engine', target: '' },
      }),
    ];
  }
  if (engine.state === 'late') {
    const last = engine.autopilot.lastRunAt ? riyadhClock(new Date(engine.autopilot.lastRunAt)) : 'an unknown time';
    return [
      need({
        id: 'engine-late',
        kind: 'engine',
        title: `The autopilot missed ${count(engine.autopilot.missedRuns, 'run')}`,
        detail: `Its last run started at ${last}. The Mac may have been asleep, or a run is stuck waiting in the Claude app.`,
        source: 'Engine',
        at: engine.autopilot.lastRunAt,
        action: { label: 'Open Health', kind: 'screen', target: 'health' },
      }),
    ];
  }
  return [];
}

function sameDay(a: Date, b: Date): boolean {
  return riyadhDate(a) === riyadhDate(b);
}

/** True for a call that the event which is surely this call says is cancelled. */
export function isCancelled(call: Call): boolean {
  return call.calendarFlag === 'cancelled';
}

/** Calls that start today and have not ended: the founder has to be there. */
function callNeeds(b: Bundle): NeedItem[] {
  const out: NeedItem[] = [];
  for (const { call, start } of b.bookings) {
    if (!start || !call.end || isCancelled(call) || call.missed) continue;
    if (!sameDay(start, b.now) || b.now.getTime() >= new Date(call.end).getTime()) continue;
    const after = call.tentative ? ' (not confirmed)' : '';
    const [before, how] =
      call.join.kind === 'link'
        ? ['Join the call with ', `on ${call.join.label}`]
        : call.join.kind === 'place'
          ? ['Meet ', call.join.text]
          : call.join.kind === 'calendar'
            ? ['Join the call with ', ''] // its calendar note says where: from the Calendar app
            : ['Call with ', ''];
    // The title is HQ's own sentence, so only a plain name goes into it. A cell that holds more
    // than a name is quoted in the detail instead, and the title names the call by its time.
    const who = plainName(call.person);
    const at = riyadhClock(start);
    const title =
      who === null
        ? call.join.kind === 'place'
          ? `Meet in person at ${at}${after}`
          : call.join.kind === 'none'
            ? `Call at ${at}${after}`
            : `Join the ${at} call${after}`
        : call.join.kind === 'place'
          ? fit(before, who, ` in person${after}`, 80)
          : fit(before, who, after, 80);
    const detail = [who === null ? `Booked as ${quoted(call.person)}.` : '', sentence([organisationText(call.organisation), how].filter(Boolean).join(', '))]
      .filter(Boolean)
      .join(' ');
    out.push(
      need({
        id: `call-${call.id}`,
        kind: 'call',
        title,
        detail: clip(detail, 220),
        // HQ's own sentences, apart from the detail: nothing a file says can pass for one of them.
        cautions: [call.recordingNote ?? '', call.checkJoin ?? '', call.calendarNote].filter(Boolean),
        source: call.source === 'bookings' ? 'Bookings' : 'Calendar',
        due: call.start,
        action: call.join.kind === 'link' ? { label: `Join on ${call.join.label}`, kind: 'url', target: call.join.url } : null,
        second: call.briefId ? { label: 'Open brief', kind: 'brief', target: call.briefId } : null,
      }),
    );
  }
  return out.sort((x, y) => (x.due ?? '').localeCompare(y.due ?? ''));
}

/**
 * When the kit is set so, the autopilot submits each held interview in the portal and sends its
 * confirmation form itself. So a held interview is
 * not the founder's to do while the autopilot has it: it becomes a need only when the portal still does not
 * show it as submitted two days after the call, which means the autopilot could not. One held with
 * a programme witness is "witnessed", not "held": it has no portal form, so it never asks for one. Nor
 * does one whose recording is not used, because the person said no or nobody found a yes: nothing of
 * it may be submitted, unless the programme accepts the call without it.
 */
export const PORTAL_GRACE_DAYS = 2;

/** Why a held interview is a need, as the kit is set up: the autopilot submits, or the founder does. */
function notSubmitted(slot: InterviewSlot): string {
  if (slot.draft) return 'The draft is in the portal and is not submitted. Read it there and press Submit.';
  // The autopilot never submits these, and prepares none before it knows how the programme wants them.
  if (slot.written) return 'It was answered in writing, and there is no draft of it in the portal yet. If you have not told the autopilot what your programme wants there, do it in a note.';
  return KIT.autopilotSubmits
    ? 'The autopilot has not managed to submit it, and the portal does not show it as submitted.'
    : 'The portal does not show it as submitted, and there is no draft of it there yet.';
}

function portalNeeds(b: Bundle): NeedItem[] {
  const out: NeedItem[] = [];
  const today = riyadhDate(b.now);
  for (const slot of b.interviews?.slots ?? []) {
    if (slot.state !== 'held' || slot.recordingBarred) continue;
    if (slot.date === '' || daysBetween(slot.date, today) < PORTAL_GRACE_DAYS) continue;
    // As for a call: only a plain name goes into HQ's own sentence. Anything else is quoted.
    const who = plainName(slot.name);
    const number = /^\d{1,3}$/.test(slot.no) ? ` ${slot.no}` : '';
    out.push(
      need({
        id: `portal-${slot.no}`,
        kind: 'portal',
        title: who === null ? `Submit interview${number} in the portal` : fit('Submit the ', who, ' interview in the portal', 80),
        detail: `${who === null ? `The tracker names it ${quoted(slot.name)}. ` : ''}Interviewed ${dayLabel(slot.date)}. ${notSubmitted(slot)}`,
        source: 'Portal',
        action: { label: 'Open portal', kind: 'url', target: STAGE02.portalUrl },
        canTick: true,
      }),
    );
  }
  return out;
}

// Not "answer it with a note": a typed "yes" would approve words the founder could not see. Done makes the autopilot ask again.
const ANSWER_WITH_A_NOTE = 'HQ cannot show all of this question, so it offers no Yes or No. Click Done and the autopilot asks it again in plain words.';
// A to-do is not answered with a click, but the founder may answer it with a note, and is told that what is on screen is not all the autopilot wrote.
const UNSEEN_TEXT = 'HQ took out text here that cannot be seen. If you answer by note, say in full what you want done.';

/** A code for everything a need holds, shown or not. It changes when anything in the need changes. */
export function needVersion(row: FeedNeedRow): string {
  return shortId('need-version', row.whole);
}

/**
 * The autopilot writes its times to the minute and sometimes a little ahead of the clock: up to
 * this far ahead a time counts as now. Further ahead it says nothing about when a need was raised.
 */
const AHEAD_OK_MS = 10 * 60_000;

function feedNeeds(b: Bundle): NeedItem[] {
  const news = newsOf(b);
  return news.needs.map((row) => {
    // A time ahead of the clock can never bring a need the founder ticked back early, and a time far ahead is
    // not a time: such a need has none, so it stays ticked and a question gets no Yes or No.
    const ahead = row.since === null ? 0 : row.since.getTime() - b.now.getTime();
    const since = row.since === null || ahead > AHEAD_OK_MS ? null : ahead > 0 ? b.now : row.since;
    // Yes and No only for a question from the feed that the screen shows whole: the autopilot acts
    // on its own wording, looked up by its own id and time, so the founder has to have seen all of it.
    const canAnswer = row.type === 'decide' && row.answerable && since !== null && news.status.source === 'feed';
    const warning = row.type === 'decide' ? (canAnswer ? '' : ANSWER_WITH_A_NOTE) : row.unseen ? UNSEEN_TEXT : '';
    const detail = warning === '' ? row.detail : [clip(row.detail, NEED_DETAIL_MAX - warning.length - 1), warning].filter(Boolean).join(' ');
    return need({
      id: row.id,
      kind: row.type,
      title: row.title,
      detail,
      source: 'Autopilot',
      at: isoOrNull(since),
      action: row.type === 'do' && row.link ? linkAction(row.link) : null,
      // HQ writes the two words itself: a button always says what it sends.
      answers: canAnswer
        ? [
            { id: 'yes', label: 'Yes' },
            { id: 'no', label: 'No' },
          ]
        : [],
      version: needVersion(row),
      canTick: true,
    });
  });
}

/** Oldest first, and the ones with no time last. */
/** Chats of HQ that wait for the founder. They clear by themselves once answered. */
function chatNeeds(b: Bundle): NeedItem[] {
  return b.waits.map((wait) =>
    need({
      id: `approval-${wait.id}`,
      kind: 'approval',
      title: clip(wait.title, 80),
      detail: clip([`Chat "${clip(wait.chat, 60)}"`, wait.detail].filter(Boolean).join(': '), 220),
      source: 'Chat',
      at: wait.at,
      action: { label: 'Open chat', kind: 'chat', target: wait.chatId },
    }),
  );
}

function byTime(list: NeedItem[]): NeedItem[] {
  return list
    .map((item, order) => ({ item, order }))
    .sort((x, y) => (x.item.at === null ? 1 : 0) - (y.item.at === null ? 1 : 0) || (x.item.at ?? '').localeCompare(y.item.at ?? '') || x.order - y.order)
    .map(({ item }) => item);
}

/**
 * The autopilot writes its times to the minute and sometimes a little ahead of the clock, so "later
 * than the founder's click" only counts when it is later by more than this.
 */
const RAISED_AGAIN_MS = 60 * 60_000;
const PORTAL_LOOKED_AGAIN_MS = 20 * 60_000;

/**
 * "Done" and an answer hide a need, but not for ever, so a click can never bury something real:
 * a need the autopilot raises again later is a new one, and a portal need comes back when a later
 * look at the portal still does not show the interview. Returns the need to show, or null to keep it hidden.
 */
export function backAfterTick(item: NeedItem, tickedAt: Date, portalChecked: Date | null, tickedVersion = ''): NeedItem | null {
  const ticked = tickedAt.getTime();
  if (Number.isNaN(ticked)) return item;
  if (item.kind === 'decide' || item.kind === 'do') {
    // The founder answered exactly these words, raised at exactly this time. Other words or another time are
    // another question, shown at once; the same ones stay answered however the clock moves.
    if (item.kind === 'decide' && tickedVersion !== '' && item.version !== '') return item.version !== tickedVersion ? item : null;
    const raised = item.at === null ? Number.NaN : Date.parse(item.at);
    return raised - ticked > RAISED_AGAIN_MS ? item : null;
  }
  if (item.kind === 'portal' && portalChecked !== null && portalChecked.getTime() - ticked > PORTAL_LOOKED_AGAIN_MS) {
    const detail = `You marked this done at ${riyadhClock(tickedAt)}. The portal, looked at again at ${riyadhClock(portalChecked)}, still does not show it as submitted.`;
    return { ...item, detail: clip(detail, 220) };
  }
  return null;
}

/**
 * Only what the founder has to do personally. Engine trouble first, then what has a set time (today's calls),
 * soonest first, then the rest, oldest first. Anything the founder ticked off or answered is left out
 * (see backAfterTick for when it returns).
 */
export function allNeeds(b: Bundle, engine: EngineSummary): NeedItem[] {
  const ticked = dismissedAt();
  // A look at the portal dated ahead of the clock counts as a look now: it cannot bring a reminder back early.
  const lookedAt = b.feed.feed?.portal?.checked ?? null;
  const portalChecked = lookedAt !== null && lookedAt.getTime() > b.now.getTime() ? b.now : lookedAt;
  const seen = new Set<string>();
  const out: NeedItem[] = [];
  for (const item of [...engineNeeds(engine), ...pauseNeeds(b), ...chatNeeds(b), ...callNeeds(b), ...byTime([...feedNeeds(b), ...portalNeeds(b)])]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const was = item.kind === 'engine' || item.kind === 'approval' ? undefined : ticked.get(item.id);
    const shown = was === undefined ? item : backAfterTick(item, was.at, portalChecked, was.version);
    if (shown) out.push(shown);
  }
  return out;
}

function briefIdsOf(b: Bundle): Set<string> {
  return new Set(b.briefs.map((brief) => brief.id));
}

/** News, newest first, 40 at most, nothing older than a week. */
export function allUpdates(b: Bundle): UpdateItem[] {
  const briefs = briefIdsOf(b);
  return newsOf(b)
    .updates.filter((row) => row.at === null || b.now.getTime() - row.at.getTime() <= UPDATE_MAX_AGE_MS)
    .map((row, order) => ({ row, order }))
    .sort((x, y) => (y.row.at?.getTime() ?? -Infinity) - (x.row.at?.getTime() ?? -Infinity) || x.order - y.order)
    .slice(0, 40)
    .map(({ row }): UpdateItem => ({
      id: row.id,
      kind: row.type,
      title: row.title,
      detail: row.detail,
      person: row.person,
      at: isoOrNull(row.at),
      action:
        row.brief && briefs.has(row.brief)
          ? { label: 'Open brief', kind: 'brief', target: row.brief }
          : row.link
            ? linkAction(row.link)
            : null,
      unread: b.seenAt === null || (row.at !== null && row.at.getTime() > b.seenAt.getTime()),
    }));
}

/* ------------------------------------------------------------------ */
/* Screens                                                             */
/* ------------------------------------------------------------------ */

function progressOf(b: Bundle): InterviewProgress {
  return b.interviews?.progress ?? applyPortal(emptyInterviews(b.now), b.feed.feed?.portal ?? null, b.now).progress;
}

/** The calls that have started, with what the founder can say about each in one click. */
export function formsOf(b: Bundle, engine: EngineSummary): CallForm[] {
  return callForms({
    now: b.now,
    slots: b.interviews?.slots ?? [],
    bookings: b.bookings,
    clicks: b.control.forms,
    misses: b.control.misses,
    takesForms: b.control.takesForms,
    takesMisses: b.control.takesMisses,
    autopilot: engine.autopilot,
    engineOn: b.facts.claudeApp,
    emailOn: b.control.channels.email.on,
    linkedinOn: b.control.channels.linkedin.on,
    autopilotSubmits: KIT.autopilotSubmits,
    newTimes: newTimesFrom(),
  });
}

function upcomingCalls(b: Bundle): Call[] {
  return b.bookings
    .filter((booking) => booking.call.status === 'upcoming')
    .sort((x, y) => (x.start?.getTime() ?? 0) - (y.start?.getTime() ?? 0))
    .map((booking) => booking.call);
}

/** The first call that has not ended and is not cancelled. */
function nextUpOf(calls: Call[]): Call | null {
  return calls.find((call) => !isCancelled(call)) ?? null;
}

export function buildHome(b: Bundle): HomeData {
  const engine = engineSummary(b);
  const calls = upcomingCalls(b);
  const updates = allUpdates(b);
  return {
    now: toIso(b.now),
    nextUp: nextUpOf(calls),
    needs: allNeeds(b, engine),
    forms: formsOf(b, engine),
    updates,
    updatesNew: updates.filter((update) => update.unread).length,
    feed: newsOf(b).status,
    calls,
    today: b.today,
    calendar: b.calendar,
    interviews: progressOf(b),
    // Open but idle chats are not "running": they are on the Chats screen.
    running: byState([...runningNow(b.records, b.live), ...b.hq.map(hqRunning)])
      .filter((item) => item.state !== 'idle')
      .slice(0, 12),
    engine,
  };
}

const CHANNEL_LABELS: Record<ChannelId, string> = { linkedin: 'LinkedIn', email: 'Email', whatsapp: 'WhatsApp' };
const CHANNEL_WORDS: Record<ChannelId, RegExp> = {
  linkedin: /\blinkedin\b/i,
  email: /\b(e-?mails?|gmail|outlook)\b/i,
  whatsapp: /\bwhatsapp\b/i,
};
const BLOCKED =
  /\b(signed out|sign in|logged out|log in again|blocked|needed approval|needs approval|needs a person's approval|captcha|verification|rate.?limit|search limit|restricted|not checked|could not|couldn't|failed|unreachable|not connected)\b/i;

/** The newest run that mentions a channel says whether that channel is blocked. */
function channelTrouble(b: Bundle, id: ChannelId): string | null {
  for (const run of b.state.runs.slice(0, 4)) {
    const sentences = [run.text, ...run.details].join(' ').split(/(?<=[.;])\s+/);
    const about = sentences.filter((sentence) => CHANNEL_WORDS[id].test(sentence));
    if (about.length === 0) continue;
    const bad = about.find((sentence) => BLOCKED.test(sentence));
    return bad ? clip(bad.replace(/^(Blocked|Flag):\s*/i, ''), 110) : null;
  }
  return null;
}

function channelRows(b: Bundle): ChannelRow[] {
  return (['linkedin', 'email', 'whatsapp'] as const).map((id) => {
    const n = b.numbers[id];
    const sending = b.control.channels[id];
    const trouble = sending.on ? channelTrouble(b, id) : null;
    let note = 'Nothing waiting to send';
    if (!sending.on) note = sending.pending ? 'Off from the next run' : 'Off';
    else if (trouble) note = trouble;
    else if (sending.pending) note = 'On from the next run';
    else if (n.queued > 0) note = `${n.queued.toLocaleString('en-US')} waiting to send`;
    return {
      id,
      label: CHANNEL_LABELS[id],
      sending,
      sent: n.sent,
      answered: n.answered,
      bounced: n.bounced,
      queued: n.queued,
      lastSentAt: isoOrNull(n.lastSentAt),
      note,
      warn: trouble !== null,
    };
  });
}

/** The autopilot's own working notes as written, newest first. Done entries are left out. */
function rawNotes(b: Bundle): RawNote[] {
  return b.state.waiting
    .filter((entry) => !entry.done)
    .map((entry, order) => ({ entry, order }))
    .sort((x, y) => (y.entry.at?.getTime() ?? -Infinity) - (x.entry.at?.getTime() ?? -Infinity) || x.order - y.order)
    .map(({ entry }) => ({ id: entry.id, at: isoOrNull(entry.at), text: clip(entry.full, 1200) }));
}

export function buildOutreach(b: Bundle): OutreachData {
  const updates = allUpdates(b);
  const asks = byTime(allNeeds(b, engineSummary(b)).filter((item) => item.kind === 'decide' || item.kind === 'do' || item.kind === 'portal'));
  return {
    now: toIso(b.now),
    autopilot: autopilotSummary(b),
    channels: channelRows(b),
    asks,
    updates,
    updatesNew: updates.filter((update) => update.unread).length,
    feed: newsOf(b).status,
    notes: rawNotes(b),
    doFirst: b.state.doFirst,
    runs: b.state.runs.slice(0, 40).map(({ when: _when, ...run }) => run),
    runCount: b.state.runs.length,
    calls: orderCalls(b.bookings),
    rules: b.state.rules,
    interviews: progressOf(b),
    pendingNotes: b.control.pendingNotes,
  };
}

export function buildTasks(b: Bundle): TasksData {
  const paused = b.control.paused;
  const tasks: ScheduledTask[] = b.taskRecords
    .map((record) => {
      const task = toScheduledTask(record, b.now);
      // HQ can pause and resume one task itself, through its control file: the autopilot, while it
      // is switched on in the Claude app. Everything else about any task is changed in the Claude app.
      // No switch where HQ cannot tell which way it stands.
      const sure = b.control.paused !== null || !(b.control.pauseFailed || b.control.blocked);
      const pausable = record.id === STAGE02.autopilotTaskId && task.enabled && b.control.installed && sure;
      return {
        ...task,
        pausable,
        paused: pausable && paused ? { until: paused.until, confirmed: paused.confirmedAt !== null } : null,
        ...(pausable && b.control.startFirst ? { startFirst: true } : {}),
      };
    })
    .sort(
      (x, y) =>
        Number(y.enabled) - Number(x.enabled) || (y.lastRunAt ?? '').localeCompare(x.lastRunAt ?? '') || x.name.localeCompare(y.name),
    );
  return { now: toIso(b.now), tasks };
}

export function buildHealth(b: Bundle): HealthData {
  // Touch every screen's inputs first, so the list of sources is complete.
  return {
    now: toIso(b.now),
    engine: engineSummary(b),
    sources: b.sources.list(),
    calendar: b.calendar,
    settings: getSettings(),
    version: VERSION,
  };
}

/** True for the outreach folder itself and a project folder around it (never the home folder or above). */
function holdsOutreach(cwd: string): boolean {
  const folder = path.resolve(cwd);
  if (folder === HOME || HOME.startsWith(folder + path.sep) || folder === path.parse(folder).root) return false;
  return PATHS.stage02 === folder || PATHS.stage02.startsWith(folder + path.sep);
}

function folderChoices(b: Bundle): FolderChoice[] {
  const seen = new Map<string, number>();
  for (const record of b.records) {
    if (!record.cwd || record.archived || record.taskId !== '') continue;
    // Throwaway folders (temporary and scratch ones) are not places to start a chat in.
    if ((/^\/(private\/)?(tmp|var)\//.test(record.cwd) && !record.cwd.startsWith(`${HOME}/`)) || /\/scratch[-_]/.test(record.cwd)) continue;
    seen.set(record.cwd, Math.max(seen.get(record.cwd) ?? 0, record.lastActivityAt));
  }
  const chats = hqChats();
  for (const { path: folder, at } of chats?.folders() ?? []) seen.set(folder, Math.max(seen.get(folder) ?? 0, at));
  return [...seen.entries()]
    .sort((x, y) => y[1] - x[1])
    // A folder where HQ would refuse the chat is no choice.
    .filter(([cwd]) => exists(cwd) && chats?.folder(cwd) !== false)
    .slice(0, 8)
    .map(([cwd]) => {
      const last = chats?.folder(cwd) || { mode: 'ask' as const, model: 'sonnet' as const, effort: 'high' as const };
      return { path: cwd, label: projectName(cwd), ...last, ...(holdsOutreach(cwd) ? { outreach: true } : {}) } satisfies FolderChoice;
    });
}

export function buildChats(b: Bundle, can: ChatsData['can']): ChatsData {
  // A transcript that the Claude app lists too is shown once, as HQ's chat.
  const own = hqChats()?.transcripts() ?? new Set<string>();
  return { now: toIso(b.now), chats: byState([...chatList(b.records.filter((record) => !own.has(record.transcriptId)), b.live), ...b.hq]).slice(0, 400), folders: folderChoices(b), can };
}

export function buildBadge(b: Bundle): Badge {
  const engine = engineSummary(b);
  const needs = allNeeds(b, engine);
  return {
    now: toIso(b.now),
    needs: needs.length,
    topNeeds: needs.slice(0, 4),
    alerts: needs
      .filter((item) => item.kind !== 'call')
      .slice(0, 20)
      .map(({ id, title }) => ({ id, title })),
    nextCall: nextUpOf(upcomingCalls(b)),
    forms: formsOf(b, engine).filter((form) => form.state !== 'sent'),
    autopilot: engine.autopilot,
    engine: engine.state,
    settings: getSettings(),
  };
}

/** For Health: where a source's file lives, in "~" form. Exposed for the tests. */
export function describePaths(): Record<string, string> {
  return Object.fromEntries(Object.entries(PATHS).map(([key, value]) => [key, tilde(value)]));
}

export type { RunningItem, SourceStatus };
// Re-exported so index.ts has one place to import readers' helpers from.
export { readText, signature };
