/**
 * HQ data contract.
 *
 * The server returns these shapes and the screens render them. Nothing else
 * crosses between the two. Rules that hold for every field:
 * - Times are ISO 8601 strings with an offset ("2027-03-01T14:00:00+03:00").
 * - Text is plain text. It can come from emails, web pages and chats, so the
 *   screens show it as text and never as HTML.
 * - A list is complete. The screen decides how many rows to show (5 by default).
 */

export type Iso = string;
export type ScreenId = 'home' | 'outreach' | 'chats' | 'tasks' | 'health';

/* ------------------------------------------------------------------ */
/* Calls                                                               */
/* ------------------------------------------------------------------ */

export type JoinTarget =
  /**
   * A meeting link. `label` is the site's known name ("Meet", "Zoom", "Teams", "Webex", "Jitsi"), else
   * the part of the host that names who runs it ("example.org"). Show `label`, never the bare word "Join",
   * when it is not one of the known call services.
   */
  | { kind: 'link'; url: string; host: string; label: string }
  /** No link: an office, a room, "they call on Teams". */
  | { kind: 'place'; text: string }
  /**
   * The link is in the event in the founder's Calendar app, and HQ does not offer it: the call is in no
   * bookings file, so its event may have been put on a shared calendar by someone else.
   */
  | { kind: 'calendar' }
  | { kind: 'none' };

export interface Call {
  id: string;
  person: string;
  organisation: string;
  /** Customer segment as written in the file ("A", "B", "C", "D"). */
  segment: string;
  /** Start time, or null when no time is set yet. */
  start: Iso | null;
  /** Their local time as written in the file, e.g. "13:00 Oslo (UTC+1)". May be empty. */
  theirTime: string;
  join: JoinTarget;
  /** A second way in when the row has one (a Meet link behind an in-person call). */
  backup: JoinTarget;
  /** Id for GET /api/briefs/:id, or null when no brief exists yet. */
  briefId: string | null;
  /** True when the time is not confirmed by the other person. */
  tentative: boolean;
  status: 'upcoming' | 'past' | 'unscheduled';
  /** First sentence of the row's notes. */
  note: string;
  /**
   * Set when the notes name a call service other than the join link's, in plain words:
   * "The notes mention Teams, the link is Meet. Check how to join." Absent or null when they agree.
   */
  checkJoin?: string | null;
  /**
   * Set on a call still to come when the interview tracker says it is not recorded and a programme
   * witness joins instead: "Do not record this call. A programme witness joins instead." Absent or null
   * otherwise. Always one of HQ's own sentences, never text from a file. When the person said no
   * and nobody is named as witness: "They said no to recording. Do not record this call." When the tracker only
   * mentions a witness or no recording, or HQ cannot tell that it means this call, the sentence is
   * "The tracker is not clear about recording this call. Ask before you record."
   */
  recordingNote?: string | null;
  /** What `recordingNote` says, for the tag beside the call: 'no' do not record, 'ask' ask first. Absent when there is no note. */
  recordingFlag?: 'no' | 'ask';
  /** End time when known (the Mac calendar gives one; bookings.csv calls last 30 minutes). */
  end: Iso | null;
  /**
   * Where HQ found this call. both: in bookings.csv and on the Mac calendar.
   * calendar: only on the Mac calendar, in an event that the founder made. An invitation from
   * someone else never becomes a call by itself: it is listed with the day's other events.
   */
  source: 'bookings' | 'calendar' | 'both';
  /**
   * One plain sentence when the Mac calendar and bookings.csv disagree, else "":
   * "Moved on your calendar. The bookings file still says Thu 13:00."
   * `start` is the calendar's time only when the event carries this call's own meeting link, or the founder
   * made the event and the person is among its guests. Any other event that seems to be about this
   * call only adds a sentence that ends in "Check which is right."
   */
  calendarNote: string;
  /** What `calendarNote` is about, for the tag beside the call. Screens read this, never the sentence. */
  calendarFlag: CalendarFlag;
  /**
   * True when the person did not come: the founder clicked "Didn't come", or the notes in bookings.csv say that the
   * call of exactly this day and time did not happen. Such a call is over (`status` 'past') and was not held.
   */
  missed?: boolean;
}

/**
 * '': the calendar and the bookings file agree, or the calendar is not read.
 * moved, cancelled, declined: the event that is surely this call says so, and HQ shows the call that way.
 * check: an event that is only likely this call disagrees. Nothing was changed; the founder is asked to look.
 * missing: the call is in the bookings file and not on the calendar. extra: the other way round.
 */
export type CalendarFlag = '' | 'moved' | 'cancelled' | 'declined' | 'check' | 'missing' | 'extra';

/** Something else on the Mac calendar today or tomorrow that is not an interview call. */
export interface DayEvent {
  id: string;
  title: string;
  start: Iso;
  end: Iso | null;
  allDay: boolean;
  /** The calendar's own name: "Work", "Home". */
  calendar: string;
  location: string;
}

/**
 * Whether HQ can read the Mac calendar.
 * ok: read. denied: macOS refused; `message` says where to allow it.
 * waiting: the Mac app has not written the calendar yet (first minute, or the question is on screen).
 * off: this copy of the Mac app does not read the calendar.
 */
export interface CalendarStatus {
  state: 'ok' | 'denied' | 'waiting' | 'off';
  /** One plain sentence. "" when ok. */
  message: string;
  /** HQ goes on without the calendar, by choice. */
  skipped?: boolean;
  /** Events read for yesterday to 45 days ahead. */
  events: number;
  readAt: Iso | null;
}

/* ------------------------------------------------------------------ */
/* Needs you and Updates                                               */
/* ------------------------------------------------------------------ */

/**
 * "Needs you" holds only what the founder has to do personally: nobody and nothing else can do it for the founder.
 * News (a reply came, a call was booked, a brief is ready) is an UpdateItem, never a NeedItem.
 */
export type NeedKind =
  | 'engine' // the Claude app or the autopilot is not running
  | 'approval' // a chat waits for Allow or Deny
  | 'portal' // an interview is held but not submitted in the portal
  | 'call' // a call or meeting of today that the founder has to attend
  | 'decide' // the autopilot waits for the founder's yes or no
  | 'do'; // something only the founder can do: sign in, read a message, send a form

export interface NeedAction {
  /**
   * Button text, 1 to 3 words: "Open brief", "Open chat", "Start engine". For a link it names the
   * site: "Open LinkedIn" for a site HQ knows, else the site's own address, "Open example.org".
   */
  label: string;
  kind: 'url' | 'brief' | 'screen' | 'chat' | 'start-engine';
  /** url | brief id | ScreenId | chat id | "" */
  target: string;
}

/** One button of a 'decide' need. Pressing it sends the answer to the autopilot. */
export interface NeedAnswer {
  id: 'yes' | 'no';
  /** Always "Yes" or "No": HQ writes these words itself, so the button says what it sends. */
  label: 'Yes' | 'No';
}

export interface NeedItem {
  id: string;
  kind: NeedKind;
  /** One short line, 80 characters at most, starting with what to do: "Join the call with …". */
  title: string;
  /** One or two short sentences, 220 characters at most. May be "". */
  detail: string;
  /**
   * HQ's own warnings about this need, each one whole sentence: "Do not record this call. A programme
   * witness joins instead." Shown as warnings, apart from `detail`, so that text from a file can
   * never pass for one. [] for most needs.
   */
  cautions: string[];
  /** Where it came from: "Autopilot", "Portal", "Engine", "Calendar", "Chat". */
  source: string;
  /** When it was raised, if known. */
  at: Iso | null;
  /** When it has to happen (a call's start). null when it has no set time. */
  due: Iso | null;
  /** Always true: every need asks something of the founder. Kept for the Mac app. */
  attention: boolean;
  /** The main button, or null. */
  action: NeedAction | null;
  /** A quieter second button, such as "Open brief", or null. */
  second: NeedAction | null;
  /**
   * For 'decide': the answer buttons. [] for every other kind, and for a question HQ cannot show
   * whole (too long, or with hidden characters): that one is answered with a note.
   */
  answers: NeedAnswer[];
  /**
   * A short code for exactly what this need says and when it was raised. Send it back with an
   * answer: the server refuses the answer when the question changed in the meantime. "" for the
   * needs HQ makes itself (calls, the portal, the engine).
   */
  version: string;
  /** True when "Done" may be pressed on it. */
  canTick: boolean;
}

export type UpdateKind =
  | 'reply' // someone answered
  | 'booked' // a call was booked
  | 'changed' // a time or place changed
  | 'brief' // a meeting brief is ready
  | 'sent' // messages went out
  | 'problem' // something is blocked or failed; nothing for the founder to do yet
  | 'info'; // anything else

/** News. Nothing to do: read it or skip it. */
export interface UpdateItem {
  id: string;
  kind: UpdateKind;
  /** One short line, 90 characters at most. No email addresses or phone numbers. */
  title: string;
  /** One or two short sentences, 220 characters at most. May be "". */
  detail: string;
  /** Who it is about. May be "". */
  person: string;
  at: Iso | null;
  /** An optional link: "Open brief", "Open link". */
  action: NeedAction | null;
  /** True when it is newer than the last time the founder marked updates as read. */
  unread: boolean;
}

/** What the founder can say about a call with one click. form: it took place ("Send the form", "Prepare the entry"). missed: "Didn't come". */
export type CallClick = 'form' | 'missed';

export type NewTimes = 'autopilot' | 'founder' | 'nobody';

/**
 * A call that has started, and what the founder can say about it with one click.
 * "Send the form" or "Prepare the entry": it took place and is over. What is left is its entry in the
 * portal, then the confirmation form to the person. The autopilot does its part by itself some hours
 * after a call; after the click it does it at its next run. What that part is follows the setting
 * `afterCall.portalSubmit`: see `step`.
 * "Didn't come": the person did not come. At its next run the autopilot logs that the call did not
 * happen and offers them new times. It cannot find that out by itself.
 */
export interface CallForm {
  /** The row's number in the interview tracker: the id for POST /api/interviews/:id/form and /missed. */
  no: string;
  /** "YYYY-MM-DD". Sent back with the click, so that it is never taken for another interview. */
  date: string;
  /** A code of the row's person and address. Sent back too: the click is for the person the founder saw. */
  who: string;
  person: string;
  organisation: string;
  /** The `Call.id` of this row's call, or null when the bookings have none for it. */
  callId: string | null;
  /** When the call started, or null when only its day is known. */
  start: Iso | null;
  /**
   * What a click on "it is over" leads to, and so what that button says. send: "Send the form", when the
   * entry is submitted already or the autopilot submits it itself. prepare: "Prepare the entry"
   * (transcript, notes and the draft in the portal, nothing submitted), when the founder presses Submit.
   */
  step: 'prepare' | 'send';
  /**
   * ready: nothing is clicked. asked: clicked, and not yet read by the autopilot, so it can be taken
   * back. working: the autopilot has read it. yours: the draft is in the portal and waits for the
   * founder's Submit, so there is no click to give. sent: in the portal, and the form is sent.
   */
  state: 'ready' | 'asked' | 'working' | 'yours' | 'sent';
  /** What the founder clicked, while the state is asked or working. Else null. */
  clicked: CallClick | null;
  /** The buttons this row has while nothing is clicked, never none. Empty in every other state. */
  offers: CallClick[];
  /**
   * Who offers this person a new time after "Didn't come". founder: the founder keeps the chat with them. nobody: they are
   * marked "do not contact". In both cases the autopilot writes nothing to them and only logs the missed call.
   */
  newTimes: NewTimes;
  /** state "yours": the portal's address, where the founder reads the draft and presses Submit. Else "". */
  portalUrl: string;
  /** When the founder pressed the button, or null. */
  askedAt: Iso | null;
  /** What happens next, or what holds it up: one or two of HQ's own sentences. May be "". */
  line: string;
}

/** Where "Needs you" and "Updates" came from. */
export interface FeedStatus {
  /**
   * feed: the autopilot's own short list (dashboard-feed.json).
   * notes: worked out from its raw notes, because the feed is missing or cannot be read.
   */
  source: 'feed' | 'notes';
  updatedAt: Iso | null;
  /** "" when fine, else one plain sentence. */
  problem: string;
}

/** One entry of the autopilot's own working notes ("Waiting on the founder"), shown as written. */
export interface RawNote {
  id: string;
  at: Iso | null;
  text: string;
}

/* ------------------------------------------------------------------ */
/* Interviews                                                          */
/* ------------------------------------------------------------------ */

/**
 * submitted: in the portal. witnessed: interview done without a recording, with a programme witness on
 * the call, so there is no confirmation form and no portal form to send. held: interview done,
 * not submitted. booked: has a future date.
 */
export type SlotState = 'submitted' | 'witnessed' | 'held' | 'booked' | 'empty';

export interface InterviewProgress {
  target: number;
  submitted: number;
  /** Held with a programme witness instead of a recording: nothing left for the founder to send. */
  witnessed: number;
  held: number;
  booked: number;
  toBook: number;
  /** "YYYY-MM-DD" */
  dueDate: string;
  daysLeft: number;
  /** Interviews still to hold for each remaining day, one decimal. */
  perDay: number;
  slots: Array<{ no: string; state: SlotState; name: string }>;
  /**
   * What the portal itself showed when the autopilot last opened it, or null when it never did.
   * `submitted` above is the larger of this number and the tracker's count.
   */
  portal: { submitted: number; checkedAt: Iso | null } | null;
}

/* ------------------------------------------------------------------ */
/* Engine and autopilot                                                */
/* ------------------------------------------------------------------ */

export type RunState = 'working' | 'waiting' | 'idle';

export interface RunningItem {
  id: string;
  title: string;
  state: RunState;
  /** "Working · FounderProject" */
  detail: string;
  /** When this state began. */
  since: Iso | null;
  /** Chat to open in the Chats screen, if any. */
  chatId: string | null;
}

export type PauseMode = 'hour' | 'morning' | 'open';
export type ChannelId = 'linkedin' | 'email' | 'whatsapp';

/**
 * What paused the autopilot when the founder did not do so in HQ. outside: the control file was changed
 * by hand or by something else. settings: HQ could not use the settings. database: HQ started with a new one.
 */
export type PauseCause = 'outside' | 'settings' | 'database';

/** One sentence of HQ's own about the pause. alert: a pause from HQ may not hold, and the sentence says what to do. */
export interface AutopilotNotice {
  text: string;
  alert: boolean;
}

export interface AutopilotSummary {
  /** Switched on in the Claude app's timetable. */
  enabled: boolean;
  /**
   * Set only when HQ sees no task for the autopilot. none: the timetable has none yet.
   * unread: the timetable could not be read, so HQ cannot tell.
   */
  task?: 'none' | 'unread';
  /** The task is there and switched on, and its instructions really do not name HQ's own control file. */
  stepMissing?: boolean;
  /** Shown beside the state wherever the autopilot is. */
  notice?: AutopilotNotice;
  /** macOS does not let HQ look at the outreach folder: HQ knows neither that the autopilot runs nor that it is paused. */
  unread?: boolean;
  /**
   * A pause in HQ. null when not paused, and also when HQ cannot promise that the autopilot obeys it.
   * `until` null means "until you resume". `by` says what paused it when the founder did not, in HQ.
   */
  paused: null | { until: Iso | null; askedAt: Iso; confirmedAt: Iso | null; by?: PauseCause };
  /** Paused and "Start sending" was never pressed: the screens point to Home instead of "Resume". */
  startFirst?: boolean;
  /** "Every 30 min, 08:00 to 21:30" */
  timetable: string;
  lastRunAt: Iso | null;
  nextRunAt: Iso | null;
  /** Newest line of the run log, trimmed to one sentence. */
  lastRunText: string;
  /** True when runs are overdue. */
  late: boolean;
  missedRuns: number;
  /** True when HQ can pause it and switch channels (the control file is installed). */
  controllable: boolean;
  /**
   * Today so far: `due` timetable times have come up and `ran` runs started. A run does not start
   * while the Mac sleeps or is offline, or while the Claude app is closed. null without a timetable.
   */
  today: { due: number; ran: number } | null;
}

export interface EngineSummary {
  /** running: fine. late: the app runs but the autopilot is overdue. stopped: the Claude app is not running. */
  state: 'running' | 'stopped' | 'late';
  claudeApp: { running: boolean; detail: string };
  autopilot: AutopilotSummary;
  chrome: { running: boolean; connected: boolean; detail: string };
  mac: { onPower: boolean | null; battery: number | null; detail: string };
  /** Plan usage in percent. null when unknown. */
  usage: { fiveHour: number | null; sevenDay: number | null; at: Iso | null };
}

/* ------------------------------------------------------------------ */
/* Screens                                                             */
/* ------------------------------------------------------------------ */

export interface HomeData {
  now: Iso;
  /** The next call that has not ended, or null. */
  nextUp: Call | null;
  /**
   * Only what the founder has to do personally. Order: engine trouble, then needs with a set time (soonest
   * first), then the rest (oldest first). Today's calls are in here as kind 'call', with the id
   * "call-<Call.id>"; the screen leaves out the one it already shows as "next up".
   */
  needs: NeedItem[];
  /** Calls that have started and whose form is not sent yet, or was sent today. Newest first. */
  forms: CallForm[];
  /** News, newest first, 40 at most. */
  updates: UpdateItem[];
  /** How many of `updates` are unread. */
  updatesNew: number;
  feed: FeedStatus;
  /** Calls with a time that have not ended, soonest first. */
  calls: Call[];
  /** Other events on the Mac calendar today and tomorrow, soonest first, 12 at most. */
  today: DayEvent[];
  calendar: CalendarStatus;
  interviews: InterviewProgress;
  running: RunningItem[];
  engine: EngineSummary;
}

export interface ChannelRow {
  id: ChannelId;
  label: string;
  /** The sending switch as HQ last set it. `pending` until the autopilot confirms it. */
  sending: { on: boolean; pending: boolean };
  sent: number;
  /** People who answered (replied, agreed, booked or declined). */
  answered: number;
  bounced: number;
  /** Still to send. */
  queued: number;
  lastSentAt: Iso | null;
  /** One line about the channel right now. */
  note: string;
  /** True when `note` is a problem. */
  warn: boolean;
}

export interface RunEntry {
  id: string;
  at: Iso | null;
  /** "full run", "quick run", "manual", "reply watch", "scheduled run" */
  kind: string;
  text: string;
  details: string[];
  flag: 'booked' | 'needs-you' | 'none';
}

export interface RuleItem {
  id: string;
  /** Date as written: "1 Dec 2026 09:00". May be empty. */
  when: string;
  /** Short rule: "Calls are on Google Meet only". */
  title: string;
  text: string;
}

export interface DoFirstItem {
  id: string;
  done: boolean;
  text: string;
}

export interface OutreachData {
  now: Iso;
  autopilot: AutopilotSummary;
  channels: ChannelRow[];
  /** What the autopilot needs from the founder: kinds 'decide', 'do' and 'portal', oldest first. */
  asks: NeedItem[];
  /** News, newest first, 40 at most. */
  updates: UpdateItem[];
  updatesNew: number;
  feed: FeedStatus;
  /** The autopilot's own working notes ("Waiting on the founder"), as written, newest first. */
  notes: RawNote[];
  doFirst: DoFirstItem[];
  /** Newest first, 40 at most. */
  runs: RunEntry[];
  runCount: number;
  /** Every booking: upcoming soonest first, then no time yet, then past newest first. */
  calls: Call[];
  /** Standing facts, newest first. */
  rules: RuleItem[];
  interviews: InterviewProgress;
  /** Notes the founder sent to the autopilot that it has not confirmed yet. */
  pendingNotes: Array<{ id: string; text: string; sentAt: Iso }>;
}

export interface ScheduledTask {
  id: string;
  name: string;
  /** One line about what it does. May be empty. */
  summary: string;
  enabled: boolean;
  cron: string | null;
  /** "Every 30 min, 08:00 to 21:30". "No timetable" when cron is null. */
  timetable: string;
  lastRunAt: Iso | null;
  /** null when off or without a timetable. */
  nextRunAt: Iso | null;
  /** "Sonnet", "Opus", "Fable" or the raw model id. */
  model: string;
  /** "~/Desktop/FounderProject" */
  folder: string;
  /** Permission mode as the app stores it. */
  mode: string;
  /**
   * True for the one task HQ can pause and resume itself: the Outreach autopilot, through its
   * control file. Every other task is switched on or off, or started, in the Claude app only.
   */
  pausable: boolean;
  /** Its switch cannot turn it on: "Start sending" on Home was never pressed. */
  startFirst?: boolean;
  /** For the pausable task: paused from HQ right now. `confirmed` once a run has seen the pause. */
  paused: null | { until: Iso | null; confirmed: boolean };
}

export interface TasksData {
  now: Iso;
  tasks: ScheduledTask[];
  /** Whether "Refresh" can run now. `reason` says why not, in plain words. */
}

export interface TaskInstructions {
  id: string;
  name: string;
  text: string;
  /** When the file last changed. */
  savedAt: Iso | null;
  /** "~/.claude/scheduled-tasks/stage02-autopilot/SKILL.md" */
  path: string;
}

export interface SourceStatus {
  id: string;
  /** "Bookings" */
  label: string;
  /** "bookings.csv" */
  readFrom: string;
  /** none: there is nothing to read yet, which is no problem. */
  state: 'ok' | 'warn' | 'error' | 'none';
  /** "12 calls" */
  found: string;
  /** "Read at 13:00", or the problem in plain words. */
  message: string;
  readAt: Iso;
}

export type ShortcutChoice = 'ctrl+alt+space' | 'ctrl+alt+h' | 'cmd+shift+h' | 'none';

/** auto: light or dark as the Mac is set. */
export type AppearanceChoice = 'auto' | 'light' | 'dark';

export interface Settings {
  bannerNeedsYou: boolean;
  bannerBeforeCall: boolean;
  openAtLogin: boolean;
  shortcut: ShortcutChoice;
  appearance: AppearanceChoice;
}

export interface HealthData {
  now: Iso;
  engine: EngineSummary;
  /** Problems first. */
  sources: SourceStatus[];
  calendar: CalendarStatus;
  settings: Settings;
  version: string;
}

/* ------------------------------------------------------------------ */
/* Chats                                                               */
/* ------------------------------------------------------------------ */

export type ModelChoice = 'sonnet' | 'opus' | 'fable';
export type EffortChoice = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
/** ask: asks before changes. edits: file edits allowed. plan: plans only. auto: decides itself. */
export type ChatMode = 'ask' | 'edits' | 'plan' | 'auto';

export interface ChatSummary {
  id: string;
  title: string;
  /** "~/Desktop/FounderProject" */
  folder: string;
  /** "FounderProject" */
  project: string;
  state: RunState;
  lastActivityAt: Iso | null;
  /** app: started in the Claude app. hq: started here. */
  origin: 'app' | 'hq';
  /** "Sonnet", "Opus", "Fable" or "" */
  model: string;
  effort: string;
  mode: string;
  archived: boolean;
}

export interface FolderChoice {
  path: string;
  /** True for the folder that holds the outreach folder of the kit's settings: a new brief starts there. */
  outreach?: boolean;
  /** "FounderProject" */
  label: string;
  /** What the founder picked last time in this folder. A folder's first chat starts in "ask". */
  mode: ChatMode;
  model: ModelChoice;
  effort: EffortChoice;
}

export interface ChatsData {
  now: Iso;
  /** Working and waiting first, then newest first. */
  chats: ChatSummary[];
  folders: FolderChoice[];
  /** run false: chats can be read here but not started or continued. `reason` says why, in one line. */
  can: { run: boolean; reason: string };
}

export type ChatBlock =
  | { type: 'text'; text: string }
  /** One tool step: "Read prospects.csv". ok null while it runs. */
  | { type: 'tool'; summary: string; ok: boolean | null }
  /** A line HQ adds: "You allowed the edit at 13:00". */
  | { type: 'notice'; text: string; tone: 'good' | 'warn' | 'plain' };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  at: Iso | null;
  blocks: ChatBlock[];
}

export interface PendingApproval {
  id: string;
  chatId: string;
  askedAt: Iso;
  /** "Claude wants to edit a file" */
  title: string;
  /** "queue/send-queue.csv", a command, a URL. */
  target: string;
  /** What will change, in one or two plain sentences. */
  summary: string;
  /** Up to 8 lines: added and removed lines, or the command. */
  preview: Array<{ sign: '+' | '-' | ' '; text: string }>;
  /** Everything the founder is deciding on, as text: the whole command, all of the new text, or the request as JSON. */
  full: string;
  /** Lines of `full` that the preview leaves out. 0 when the preview shows all of it. */
  hiddenLines: number;
  /** True when even `full` is cut, because the request is very long. A decision still covers all of it. */
  fullCut: boolean;
  /** Label for the "always allow" link, or "" when there is none. */
  alwaysLabel: string;
}

export interface PendingQuestion {
  id: string;
  chatId: string;
  askedAt: Iso;
  question: string;
  options: Array<{ label: string; description: string }>;
  multi: boolean;
  /** Claude can ask up to four questions at once. HQ shows them one after the other: `index` of `total`, from 1. */
  index: number;
  total: number;
}

export interface ChatDetail {
  chat: ChatSummary;
  /** Oldest first. The screen shows the newest part and can load older ones. */
  messages: ChatMessage[];
  /** True when older messages exist that were not sent. */
  hasOlder: boolean;
  approval: PendingApproval | null;
  question: PendingQuestion | null;
  /** What was sent while Claude was working, oldest first. Each goes out when the turn before it ends. 5 at most. */
  queued: string[];
  /** True when the founder can write in this chat. False for a view-only chat. */
  canWrite: boolean;
  /** One line shown when canWrite is false. */
  readOnlyReason: string;
}

export interface NewChatRequest {
  prompt: string;
  folder: string;
  model: ModelChoice;
  effort: EffortChoice;
  mode: ChatMode;
}

/* ------------------------------------------------------------------ */
/* Menu bar, banners, live updates                                     */
/* ------------------------------------------------------------------ */

/** What the Mac app polls for the menu-bar item and the banners. */
export interface Badge {
  now: Iso;
  /** Count of needs with attention true. */
  needs: number;
  /** The first four of them. The menu-bar panel shows three: the next call has its own block there, so its row is left out. */
  topNeeds: NeedItem[];
  /**
   * Every need that earns a Mac banner when it is new: all needs except calls, which get the
   * "call in 10 min" banner instead. 20 at most. The Mac app reads it; pages do not need it.
   */
  alerts?: Array<{ id: string; title: string }>;
  nextCall: Call | null;
  /** As on Home, without the ones that are sent. */
  forms: CallForm[];
  autopilot: AutopilotSummary;
  engine: 'running' | 'stopped' | 'late';
  settings: Settings;
}

export interface Meta {
  version: string;
  /** True when the server is showing made-up data. */
  demo: boolean;
  /** How many HQ windows hold a live connection to the server right now. */
  windows: number;
}

export type ServerEvent =
  | { type: 'hello'; version: string }
  /** Data behind these screens changed: fetch them again. */
  | { type: 'changed'; screens: ScreenId[] }
  /** This chat changed: fetch it again. */
  | { type: 'chat'; chatId: string }
  /** Text so far of the reply being written: all of it, not only what is new. At most ten a second per chat. */
  | { type: 'chat-text'; chatId: string; messageId: string; text: string };

export interface ApiError {
  error: { code: string; message: string };
}

/* ------------------------------------------------------------------ */
/* Every request the screens can make                                  */
/* ------------------------------------------------------------------ */

/**
 * All paths are on the HQ server itself (same origin). The session cookie is
 * sent automatically. Every request that is not a GET also sends the header
 * `X-HQ: 1` and a JSON body. A failed request answers with ApiError and a
 * 4xx or 5xx status; `message` is plain words for the screen.
 *
 * A change request answers with the fresh data of the screen it changed.
 */
export interface Api {
  'GET /api/meta': { res: Meta };
  'GET /api/home': { res: HomeData };
  'GET /api/outreach': { res: OutreachData };
  'GET /api/tasks': { res: TasksData };
  'GET /api/tasks/:id/instructions': { res: TaskInstructions };
  'GET /api/health': { res: HealthData };
  'GET /api/chats': { res: ChatsData };
  'GET /api/chats/:id': { res: ChatDetail };
  'GET /api/badge': { res: Badge };
  /** Answers with the brief itself: its web page, or its PDF when there is no page. */
  'GET /api/briefs/:id': { res: 'text/html' | 'application/pdf' };
  /** Server-sent events. Each message's data is one ServerEvent as JSON. */
  'GET /api/events': { res: ServerEvent };

  /** Opens the Claude app, hidden. */
  'POST /api/engine/start': { req: Record<string, never>; res: HealthData };
  /** Brings the Claude app to the front: scheduled tasks are switched and started there. */
  'POST /api/engine/show': { req: Record<string, never>; res: { shown: boolean } };
  /** Reads every source again now. */
  'POST /api/health/recheck': { req: Record<string, never>; res: HealthData };
  'PUT /api/settings': { req: Partial<Settings>; res: HealthData };

  /** Hides a need here and tells the autopilot it is done. */
  'POST /api/needs/:id/tick': { req: Record<string, never>; res: HomeData };
  /**
   * Answers a 'decide' need. Hides it here and sends the answer to the autopilot for its next run.
   * `version` is the need's `version` as it was shown; 409 `changed` when the question is no longer that one.
   */
  'POST /api/needs/:id/answer': { req: { answer: 'yes' | 'no'; version: string }; res: HomeData };
  /**
   * "Send the form" or "Prepare the entry" for one interview, by its row number, or Undo while the autopilot has not read
   * it (`send` false). `date` and `who` are the interview's as they were shown: the row may hold
   * another person by then, and the click is not for them.
   */
  'POST /api/interviews/:id/form': { req: { date: string; who: string; send: boolean }; res: HomeData };
  /** "Didn't come" for one call, or Undo while the autopilot has not read it. The same three fields. */
  'POST /api/interviews/:id/missed': { req: { date: string; who: string; send: boolean }; res: HomeData };
  /** Marks every update up to now as read. */
  'POST /api/updates/seen': { req: Record<string, never>; res: HomeData };

  'POST /api/autopilot/pause': { req: { mode: PauseMode }; res: OutreachData };
  'POST /api/autopilot/resume': { req: Record<string, never>; res: OutreachData };
  'POST /api/autopilot/channel': { req: { id: ChannelId; on: boolean }; res: OutreachData };
  'POST /api/autopilot/note': { req: { text: string }; res: OutreachData };

  'PUT /api/tasks/:id/instructions': { req: { text: string }; res: TaskInstructions };

  'POST /api/chats': { req: NewChatRequest; res: ChatDetail };
  'POST /api/chats/:id/message': { req: { text: string }; res: ChatDetail };
  'POST /api/chats/:id/stop': { req: Record<string, never>; res: ChatDetail };
  /** Makes a copy of an app-started chat that can be continued here. */
  'POST /api/chats/:id/continue': { req: Record<string, never>; res: ChatDetail };
  'POST /api/chats/:id/approval': {
    req: { approvalId: string; decision: 'allow' | 'deny' | 'always' };
    res: ChatDetail;
  };
  'POST /api/chats/:id/answer': {
    req: { questionId: string; picked: string[]; other: string };
    res: ChatDetail;
  };
  'POST /api/chats/:id/settings': {
    req: { model?: ModelChoice; effort?: EffortChoice; mode?: ChatMode };
    res: ChatDetail;
  };
}

/**
 * Messages the screens send to the Mac app when they run inside it:
 *   window.webkit.messageHandlers.hq.postMessage(message)
 * In a normal browser the handler does not exist and the screen falls back to
 * window.open or a hash change.
 */
export type MacMessage =
  /** Open an http(s) link in the default browser. */
  | { type: 'open-url'; url: string }
  /** Show a brief PDF in its own window. */
  | { type: 'open-brief'; id: string }
  /** Bring the main window forward on this route ("#/home"). Sent by the menu-bar panel. */
  | { type: 'show-main'; route: string }
  /** Close the menu-bar panel. */
  | { type: 'close-panel' }
  /**
   * Ask macOS for the calendar if it was never asked; otherwise open System Settings at
   * Privacy & Security, Calendars, where the founder can switch HQ on.
   */
  | { type: 'calendar-access' }
  /** The look the founder chose in Health. The Mac app sets its windows and title bars to match. */
  | { type: 'appearance'; value: AppearanceChoice };

/**
 * Events the Mac app sends to the page:
 *   window.dispatchEvent(new CustomEvent('hq:command-bar'))  open the command bar
 */
export type MacEventName = 'hq:command-bar';

export const HQ_PORT = 47821;
export const HQ_ORIGIN = 'http://127.0.0.1:47821';
export const HQ_COOKIE = 'hq_session';
