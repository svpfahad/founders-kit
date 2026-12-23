/** Made-up content for the demo. */
import type {
  Call,
  CalendarStatus,
  ChatDetail,
  ChatSummary,
  DayEvent,
  FolderChoice,
  NeedItem,
  RawNote,
  RunEntry,
  ScheduledTask,
  SlotState,
  SourceStatus,
  TaskInstructions,
  UpdateItem,
} from '../../../shared/types.ts';
import { MARKDOWN_REPLY, QUEUE_ROWS, approvalFrom, detailOf, threeQuestions } from './chats.ts';
import { clockFrom, isoAt, type DemoState } from './state.ts';

export type EngineScenario = 'running' | 'stopped' | 'late';
export type CalendarScenario = 'ok' | 'denied' | 'waiting';

export function normalState(engine: EngineScenario, cal: CalendarScenario = 'ok', feedFromNotes = false): DemoState {
  const baseNow = '2027-03-01T13:00:00+03:00';
  const { at, day } = clockFrom(baseNow);

  /* Calls ------------------------------------------------------------ */
  const meet = (code: string) => ({ kind: 'link' as const, url: `https://meet.google.com/${code}`, host: 'meet.google.com', label: 'Meet' });
  const none = { kind: 'none' as const };
  const plus30 = (iso: string | null) => (iso ? isoAt(Date.parse(iso) + 30 * 60_000) : null);
  const call = (c: Omit<Call, 'end' | 'source' | 'calendarNote' | 'calendarFlag'> & Partial<Pick<Call, 'source' | 'calendarNote' | 'calendarFlag'>>): Call => ({
    end: plus30(c.start),
    source: 'both',
    calendarNote: '',
    calendarFlag: '',
    ...c,
  });
  const calls: Call[] = [
    call({
      id: 'dana',
      person: 'Dana Whitfield',
      organisation: 'Palm Grove Farms',
      segment: 'A',
      start: day(0, '15:00'),
      theirTime: '12:00 London (UTC+0)',
      join: meet('plm-farm-dna'),
      backup: none,
      briefId: 'brief-dana',
      tentative: false,
      status: 'upcoming',
      note: 'Salty well water.',
    }),
    call({
      id: 'mei',
      person: 'Mei Tanaka',
      organisation: 'Dune Water Supply',
      segment: 'C',
      start: day(0, '17:30'),
      theirTime: '23:30 Tokyo (UTC+9)',
      join: meet('dwn-watr-prt'),
      backup: none,
      briefId: null,
      tentative: false,
      status: 'upcoming',
      note: 'Water unit supplier.',
      recordingNote: 'Do not record this call. A programme witness joins instead.',
      recordingFlag: 'no',
    }),
    call({
      id: 'luis',
      person: 'Luis Ortega',
      organisation: 'Northshore Greenhouses',
      segment: 'B',
      start: day(1, '10:30'),
      theirTime: '08:30 Madrid (UTC+1)',
      checkJoin: 'The notes mention Teams, the link is Meet. Check how to join.',
      join: meet('nsg-farm-grp'),
      backup: none,
      briefId: 'brief-luis',
      tentative: false,
      status: 'upcoming',
      note: 'Greenhouse operator.',
      calendarNote: 'Moved on your calendar. The bookings file still says Tue 11:00.',
      calendarFlag: 'moved',
    }),
    call({
      id: 'hana',
      person: 'Hana Kobayashi',
      organisation: 'Gulf Water Trust',
      segment: 'A',
      start: day(2, '14:00'),
      theirTime: '20:00 Tokyo (UTC+9)',
      join: meet('gwt-farm-hnk'),
      backup: none,
      briefId: null,
      tentative: false,
      status: 'upcoming',
      note: 'Farm water research.',
      calendarNote: 'Cancelled on your calendar.',
      calendarFlag: 'cancelled',
    }),
    call({
      id: 'priya',
      person: 'Priya Raman',
      organisation: 'Lakeside Irrigation',
      segment: 'A',
      start: day(3, '11:00'),
      theirTime: '13:30 Bengaluru (UTC+5:30)',
      join: meet('lmn-irrg-qwe'),
      backup: none,
      briefId: null,
      tentative: true,
      status: 'upcoming',
      note: 'Wants Tuesday instead.',
    }),
    call({
      id: 'omar',
      person: 'Omar Haddad',
      organisation: 'Hill Pump Depot',
      segment: 'B',
      start: day(4, '13:00'),
      theirTime: '',
      join: { kind: 'place', text: 'Their office, second floor' },
      backup: { kind: 'none' },
      briefId: null,
      tentative: false,
      status: 'upcoming',
      note: 'In person.',
      source: 'calendar',
      calendarNote: 'On your calendar. Not in the bookings file.',
      calendarFlag: 'extra',
    }),
    call({
      id: 'lena',
      person: 'Lena Okafor',
      organisation: 'Valley Well Drillers',
      segment: 'B',
      start: null,
      theirTime: '',
      join: none,
      backup: none,
      briefId: null,
      tentative: true,
      status: 'unscheduled',
      note: 'Said yes, picking a day.',
      source: 'bookings',
    }),
    call({
      id: 'nadia',
      person: 'Nadia Farouk',
      organisation: 'Delta Water Works',
      segment: 'B',
      start: day(0, '12:30'),
      theirTime: '11:30 Cairo (UTC+2)',
      join: meet('dlt-watr-nfk'),
      backup: none,
      briefId: 'brief-nadia',
      tentative: false,
      status: 'past',
      note: 'Interview 4.',
    }),
    call({
      id: 'jonas',
      person: 'Jonas Lindqvist',
      organisation: 'Nordic Water Research',
      segment: 'A',
      start: day(-3, '16:00'),
      theirTime: '14:00 Stockholm (UTC+1)',
      join: meet('nrd-watr-zxc'),
      backup: none,
      briefId: 'brief-jonas',
      tentative: false,
      status: 'past',
      note: 'Interview 3, held.',
    }),
    call({
      id: 'faisal',
      person: 'Faisal Example',
      organisation: 'Gulf Farm Ventures',
      segment: 'D',
      start: day(-6, '12:00'),
      theirTime: '',
      join: { kind: 'place', text: 'Office in town, second floor' },
      backup: meet('gfv-farm-tbn'),
      briefId: 'brief-faisal',
      tentative: false,
      status: 'past',
      note: 'Interview 1, submitted.',
      source: 'bookings',
    }),
  ];

  /* Needs: only what the founder has to do personally ------------------------- */
  const need = (n: Partial<NeedItem> & Pick<NeedItem, 'id' | 'kind' | 'title'>): NeedItem => ({
    detail: '',
    cautions: [],
    source: 'Autopilot',
    at: null,
    due: null,
    attention: true,
    action: null,
    second: null,
    answers: [],
    version: '',
    canTick: false,
    ...n,
  });
  const needs: NeedItem[] = [
    need({
      id: 'decide-priya',
      kind: 'decide',
      title: 'Move Priya Raman to Tuesday 16:00?',
      detail: 'She asked to move Thursday’s call because of a harvest review. Yes sends the drafted reply at the next run.',
      at: at(-30),
      version: 'demo-priya-1',
      canTick: true,
      answers: [
        { id: 'yes', label: 'Yes' },
        { id: 'no', label: 'No' },
      ],
    }),
    need({
      id: 'decide-luis',
      kind: 'decide',
      title: 'Confirm Tuesday 10:30 with Luis Ortega?',
      detail: 'The offer was 10:30 or 11:00. Yes confirms 10:30 by email.',
      at: at(-3 * 60),
      version: 'demo-luis-1',
      canTick: true,
      answers: [
        { id: 'yes', label: 'Yes' },
        { id: 'no', label: 'No' },
      ],
    }),
    need({
      id: 'portal-jonas',
      kind: 'portal',
      title: 'Submit interview 3 in the portal',
      detail: 'Held with Jonas Lindqvist on Friday. The notes are written; only you can submit.',
      source: 'Portal',
      at: day(-3, '17:00'),
      action: { label: 'Open example.edu', kind: 'url', target: 'https://portal.example.edu/interviews' },
      canTick: true,
    }),
    need({
      id: 'approval-queue',
      kind: 'approval',
      title: 'Allow or deny an edit to send-queue.csv',
      detail: 'The chat “Email queue” wants to add 9 rows.',
      source: 'Chat',
      at: at(-30),
      action: { label: 'Open chat', kind: 'chat', target: 'chat-queue' },
    }),
    need({
      id: 'do-linkedin',
      kind: 'do',
      title: 'Sign in to LinkedIn in Chrome',
      detail: 'LinkedIn is signed out, so 20 invitations wait.',
      at: at(-24 * 60 - 30),
      action: { label: 'Open LinkedIn', kind: 'url', target: 'https://www.linkedin.com/login' },
      canTick: true,
    }),
    need({
      id: 'do-omar',
      kind: 'do',
      title: 'Answer Omar Haddad’s voice note on WhatsApp',
      detail: 'Hill Pump Depot. Only you can listen and reply.',
      at: at(-2 * 60),
      action: { label: 'Open WhatsApp', kind: 'url', target: 'https://web.whatsapp.com/' },
      canTick: true,
    }),
  ];

  /* Updates: news, nothing to do ------------------------------------- */
  const update = (u: Partial<UpdateItem> & Pick<UpdateItem, 'id' | 'kind' | 'title' | 'at'>): UpdateItem => ({
    detail: '',
    person: '',
    action: null,
    unread: false,
    ...u,
  });
  const updates: UpdateItem[] = [
    update({ id: 'u-priya', kind: 'reply', person: 'Priya Raman', title: 'Asked to move Thursday’s call to Tuesday', detail: 'Lakeside Irrigation. A reply offering Tuesday 16:00 or 17:00 is drafted and waits for your yes.', at: at(-30), unread: true }),
    update({ id: 'u-sent-1230', kind: 'sent', title: 'Sent 6 emails from the email queue', detail: '10 emails are left in the queue.', at: day(0, '12:30'), unread: true }),
    update({ id: 'u-bounce', kind: 'problem', person: 'Birch Nurseries', title: 'One email bounced: the address is old', detail: 'The autopilot is looking for a new address. Nothing for you to do yet.', at: day(0, '12:00'), unread: true }),
    update({ id: 'u-brief-dana', kind: 'brief', person: 'Dana Whitfield', title: 'Brief ready for today’s 15:00 call', at: day(0, '11:00'), action: { label: 'Open brief', kind: 'brief', target: 'brief-dana' } }),
    update({ id: 'u-mei', kind: 'booked', person: 'Mei Tanaka', title: 'Booked a call for today 17:30', detail: 'Dune Water Supply. Booked through the email thread, on Google Meet.', at: day(0, '07:30') }),
    update({ id: 'u-luis', kind: 'changed', person: 'Luis Ortega', title: 'Moved Tuesday’s call to 10:30', at: day(-1, '18:30') }),
    update({ id: 'u-lena', kind: 'reply', person: 'Lena Okafor', title: 'Said yes and is picking a day', at: day(-1, '16:30') }),
    update({ id: 'u-karim', kind: 'reply', person: 'Karim Nasser', title: 'Not the right person; suggested a colleague', detail: 'Ridgeway Dairy. The autopilot added the colleague to the email list.', at: day(-1, '11:00') }),
    update({ id: 'u-li', kind: 'sent', title: 'Sent 4 LinkedIn invitations', at: day(-1, '09:30') }),
    update({ id: 'u-jonas', kind: 'info', person: 'Jonas Lindqvist', title: 'Interview 3 marked as held', at: day(-3, '17:00') }),
  ];

  /* The autopilot's own notes, as written ---------------------------- */
  const notes: RawNote[] = [
    { id: 'n1', at: at(-30), text: '- [2027-03-01 12:30] Priya Raman (Lakeside Irrigation) wants Tue instead of Thu. Draft in Gmail drafts, needs your OK before sending.' },
    { id: 'n2', at: at(-3 * 60), text: '- [2027-03-01 10:00] Luis Ortega offered 10:30 or 11:00 Tue. Proposed 10:30. Waiting on you to confirm.' },
    { id: 'n3', at: day(-1, '12:30'), text: '- [2027-02-28 12:30] LinkedIn signed out in Chrome. Cannot send invitations until you sign in. 20 queued.' },
  ];

  /* The Mac calendar ------------------------------------------------- */
  const today: DayEvent[] = [
    { id: 'e1', title: 'Mentor office hours', start: day(0, '16:00'), end: day(0, '17:00'), allDay: false, calendar: 'Work', location: 'Room 2' },
    { id: 'e2', title: 'Gym', start: day(0, '20:00'), end: day(0, '21:00'), allDay: false, calendar: 'Home', location: '' },
    { id: 'e3', title: 'Statistics class', start: day(1, '08:00'), end: day(1, '10:00'), allDay: false, calendar: 'Work', location: 'Room 4' },
  ];

  /* Interviews ------------------------------------------------------- */
  const slotNames = ['Faisal Example', 'Lina Haddad', 'Jonas Lindqvist', 'Nadia Farouk', 'Dana Whitfield', 'Mei Tanaka', 'Luis Ortega'];
  const slots = Array.from({ length: 15 }, (_, i) => {
    const state: SlotState = i < 2 ? 'submitted' : i < 3 ? 'witnessed' : i < 4 ? 'held' : i < 7 ? 'booked' : 'empty';
    return { no: String(i + 1).padStart(2, '0'), state, name: slotNames[i] ?? '' };
  });

  /* Runs ------------------------------------------------------------- */
  const firstRuns: Array<[number, string, RunEntry['flag'], string[]]> = [
    [0, 'Read the inbox. 1 new reply, answer drafted.', 'needs-you', ['Read 10 emails, 1 new reply', 'Drafted an answer to Priya Raman', 'Added "Review the answer to Priya Raman" to Waiting on the founder']],
    [-30, 'Sent 6 emails from the email queue.', 'none', ['Sent 6 of 16 queued emails', 'No bounces']],
    [-60, 'Sent 2 WhatsApp follow-ups.', 'none', ['Followed up with Omar Haddad and Lina Farouk']],
    [-90, 'Nothing to send. Nothing new to read.', 'none', []],
    [-120, 'Sent 6 emails from the email queue.', 'none', ['Sent 6 of 22 queued emails', '1 bounce: old address at Birch Nurseries']],
  ];
  const runs: RunEntry[] = firstRuns.map(([m, text, flag, details], i) => ({
    id: `run-${i}`,
    at: at(m),
    kind: i === 0 ? 'full run' : 'quick run',
    text,
    details,
    flag,
  }));
  const fillers: Array<[string, RunEntry['flag']]> = [
    ['Sent 4 LinkedIn invitations.', 'none'],
    ['Read the inbox. Nothing new.', 'none'],
    ['Mei Tanaka booked Tuesday 15:00.', 'booked'],
    ['Sent 6 emails from the email queue.', 'none'],
    ['LinkedIn asked for a sign-in. Sends wait.', 'needs-you'],
  ];
  for (let i = 5; i < 40; i++) {
    const f = fillers[i % fillers.length] ?? fillers[0]!;
    runs.push({ id: `run-${i}`, at: at(-120 - (i - 4) * 30), kind: 'quick run', text: f[0], details: i % 3 === 0 ? ['Checked 3 channels', 'Wrote one line to the run log'] : [], flag: f[1] });
  }

  /* Tasks ------------------------------------------------------------ */
  const task = (id: string, name: string, summary: string, timetable: string, last: string | null, enabled = false, model = 'Sonnet', folder = '~/FounderProject'): ScheduledTask => ({
    id,
    name,
    summary,
    enabled,
    cron: timetable === 'No timetable' ? null : '*/30 8-21 * * *',
    timetable,
    lastRunAt: last,
    nextRunAt: enabled ? at(30) : null,
    model,
    folder,
    mode: 'auto',
    pausable: id === 'stage02-autopilot' && enabled,
    paused: null,
  });
  const tasks: ScheduledTask[] = [
    task('stage02-autopilot', 'Outreach autopilot', 'Sends outreach, reads replies, books calls', 'Every 30 min, 08:00 to 21:30', day(0, '13:00'), true),
    task('weekly-review', 'Weekly review', 'Sums up the week across projects', 'Every Thursday at 18:00', day(-11, '18:00')),
    task('course-reading', 'Course reading list', 'Collects this week’s papers', 'Every Sunday at 08:00', day(-22, '08:00'), false, 'Sonnet', '~/Desktop/Course'),
    task('backup-check', 'Backup check', 'Checks that last night’s backup finished', 'Every day at 05:00', day(-30, '05:00')),
  ];
  const stage02 = [
    '## Step 0: dashboard controls',
    'Read dashboard-control.md before anything else.',
    'If it says PAUSED, add one line to dashboard-ack.md and end the run.',
    '',
    '## Step 1: read the state',
    'Read autopilot-state.md. Do the "Do first" items in order.',
    '',
    '## Step 2: send',
    'Email first, then LinkedIn, then WhatsApp. Obey the channel switches.',
    '',
    '## Step 3: write down what happened',
    'Add one line to the run log. List anything that needs you.',
  ].join('\n');
  const instructions: Record<string, TaskInstructions> = {};
  for (const t of tasks) {
    instructions[t.id] = {
      id: t.id,
      name: t.name,
      text: t.id === 'stage02-autopilot' ? stage02 : `## ${t.name}\n${t.summary || 'No summary yet.'}\n\nWrite the result to the run log.`,
      savedAt: t.id === 'stage02-autopilot' ? day(-2, '21:30') : day(-9, '10:00'),
      path: `~/.claude/scheduled-tasks/${t.id}/SKILL.md`,
    };
  }

  /* Sources ---------------------------------------------------------- */
  const src = (id: string, label: string, readFrom: string, found: string, state: SourceStatus['state'] = 'ok', message = 'Read at 13:00'): SourceStatus => ({
    id,
    label,
    readFrom,
    state,
    found,
    message,
    readAt: baseNow,
  });
  const sources: SourceStatus[] = [
    src('whatsapp', 'WhatsApp log', 'whatsapp-log.csv', '10 of 11 rows', 'warn', 'Line 5 has 9 columns, not 10. It is skipped.'),
    src('state', 'Autopilot state', 'autopilot-state.md', '4 sections'),
    src('bookings', 'Bookings', 'bookings.csv', '7 calls'),
    src('tasks', 'Scheduled tasks', 'Claude app timetable', '4 tasks'),
    src('chats', 'Chats', 'Chats on this Mac', '40 chats'),
    src('outreach-log', 'Outreach log', 'outreach-log.csv', '100 rows'),
    src('prospects', 'Prospects', 'prospects.csv', '200 rows'),
    src('usage', 'Plan usage', 'Claude app', '2 readings'),
  ];

  /* Chats ------------------------------------------------------------ */
  const folders: FolderChoice[] = [
    { path: '~/FounderProject', label: 'FounderProject', mode: 'ask', model: 'sonnet', effort: 'high', outreach: true },
    { path: '~/Desktop/Website', label: 'Website', mode: 'edits', model: 'opus', effort: 'high' },
    { path: '~/Desktop/Portfolio', label: 'Portfolio', mode: 'ask', model: 'sonnet', effort: 'medium' },
    { path: '~/Desktop/Course', label: 'Course', mode: 'plan', model: 'sonnet', effort: 'medium' },
    { path: '~/Desktop/Research', label: 'Research', mode: 'ask', model: 'opus', effort: 'high' },
  ];
  const chat = (id: string, title: string, project: string, state: ChatSummary['state'], last: string, model = 'Sonnet', origin: ChatSummary['origin'] = 'hq', effort = 'high', mode = 'ask'): ChatSummary => ({
    id,
    title,
    folder: project === 'All projects' ? '~/Desktop' : project === 'FounderProject' ? '~/FounderProject' : `~/Desktop/${project}`,
    project,
    state,
    lastActivityAt: last,
    origin,
    model,
    effort,
    mode,
    archived: false,
  });
  const chats: ChatSummary[] = [
    chat('chat-queue', 'Email queue', 'FounderProject', 'waiting', at(-30)),
    chat('chat-followup', 'Follow-up plan', 'FounderProject', 'waiting', at(-60)),
    chat('chat-site', 'Website build', 'Website', 'working', at(-30), 'Opus', 'hq', 'high', 'edits'),
    chat('chat-brief-dana', 'Brief for Dana Whitfield', 'FounderProject', 'idle', day(0, '11:00'), 'Opus'),
    chat('chat-costs', 'Treatment cost sources', 'Research', 'idle', day(0, '10:00'), 'Opus'),
    chat('chat-thanks', 'Thank-you note drafts', 'FounderProject', 'idle', day(0, '09:30')),
    chat('chat-form', 'Contact form tests', 'Website', 'idle', day(0, '09:00'), 'Opus'),
    chat('chat-market', 'Farm water market size', 'FounderProject', 'idle', day(-2, '17:30'), 'Opus', 'app'),
  ];
  const olderTitles = [
    'First prospect list', 'Follow-up wording', 'Interview notes: Jonas Lindqvist', 'Portal form questions', 'Website pricing page',
    'Essay outline', 'Waitlist email', 'Palm Grove Farms research',
    'Booking sheet cleanup', 'WhatsApp template', 'Water test sources', 'Pitch slide 4', 'Onboarding copy',
    'Literature search: membranes', 'Calendar clean-up', 'LinkedIn invitation text', 'Market sizing check', 'Grant form answers',
    'Week 12 reading', 'Bounce list', 'Membrane cost table', 'Customer segments', 'Interview guide v3',
    'Website bug triage', 'Expense sheet', 'Northshore Greenhouses background', 'Dune Water Supply notes', 'Mentor update',
    'Email signature',
  ];
  const projects = ['FounderProject', 'Website', 'Course', 'Portfolio', 'Research'];
  olderTitles.forEach((title, i) => {
    chats.push(chat(`chat-old-${i}`, title, projects[i % projects.length] ?? 'FounderProject', 'idle', at(-3 * 1440 - i * 600), i % 4 === 0 ? 'Opus' : 'Sonnet', i % 5 === 2 ? 'app' : 'hq'));
  });

  const details: Record<string, ChatDetail> = {};
  const byId = (id: string): ChatSummary => chats.find((c) => c.id === id)!;
  const queue = byId('chat-queue');
  details[queue.id] = {
    chat: queue,
    messages: [
      { id: 'm1', role: 'user', at: day(0, '12:00'), blocks: [{ type: 'text', text: 'Add the new prospects to the email queue. Skip anyone we already contacted.' }] },
      {
        id: 'm2',
        role: 'assistant',
        at: day(0, '12:00'),
        blocks: [
          { type: 'text', text: '12 prospects are new. 3 of them were already contacted on LinkedIn, so 9 go into the queue.' },
          { type: 'tool', summary: 'Read prospects.csv', ok: true },
          { type: 'tool', summary: 'Read outreach-log.csv', ok: true },
          { type: 'tool', summary: 'Read queue/send-queue.csv', ok: true },
        ],
      },
    ],
    hasOlder: false,
    approval: approvalFrom(
      {
        id: 'appr-1',
        chatId: queue.id,
        askedAt: at(-30),
        title: 'Claude wants to edit a file',
        target: 'queue/send-queue.csv',
        summary: 'Adds 9 rows at the end, numbers 201 to 209. No other row changes.',
      },
      QUEUE_ROWS.join('\n'),
      '+',
    ),
    question: null,
    queued: [],
    canWrite: true,
    readOnlyReason: '',
  };
  const site = byId('chat-site');
  details[site.id] = {
    chat: site,
    messages: [
      { id: 's1', role: 'user', at: at(-30), blocks: [{ type: 'text', text: 'Build the next task on the website board and run the tests.' }] },
      {
        id: 's2',
        role: 'assistant',
        at: at(-30),
        blocks: [
          { type: 'text', text: 'The next task is "Show prices with two decimals". I changed the pricing function and am running the tests now.' },
          { type: 'tool', summary: 'Edit src/pricing.ts', ok: true },
          { type: 'tool', summary: 'Run npm test', ok: null },
        ],
      },
    ],
    hasOlder: true,
    approval: null,
    question: null,
    queued: ['When the tests pass, write two lines about it in the project notes.'],
    canWrite: true,
    readOnlyReason: '',
  };
  const market = byId('chat-market');
  details[market.id] = {
    chat: market,
    messages: [
      { id: 'k1', role: 'user', at: day(-2, '17:00'), blocks: [{ type: 'text', text: 'How big is the market for small farm water treatment by 2035? Use sources from the last two years.' }] },
      { id: 'k2', role: 'assistant', at: day(-2, '17:30'), blocks: [{ type: 'text', text: 'The estimates differ a lot, because some count greenhouses and some do not. The three sources I trust most are listed in market-size.md.' }, { type: 'tool', summary: 'Write market-size.md', ok: true }] },
    ],
    hasOlder: false,
    approval: null,
    question: null,
    queued: [],
    canWrite: false,
    readOnlyReason: 'Started in the Claude app. HQ can show it but not write in it.',
  };

  const said = (id: string, when: string, text: string) => ({ id, role: 'user' as const, at: when, blocks: [{ type: 'text' as const, text }] });
  const followup = byId('chat-followup');
  details[followup.id] = detailOf(
    followup,
    [
      said('f1', at(-60), 'Plan the follow-ups for the new prospects.'),
      { id: 'f2', role: 'assistant', at: at(-60), blocks: [{ type: 'text', text: 'I read the list. **Three short questions** before I write the plan.' }, { type: 'tool', summary: 'Read prospects.csv', ok: true }] },
    ],
    { question: threeQuestions(followup.id, at(-60), 'q-followup')[0]! },
  );
  const costs = byId('chat-costs');
  details[costs.id] = detailOf(costs, [
    said('r1', day(0, '10:00'), 'What does treatment cost per cubic metre? Use the reports in the sources folder.'),
    { id: 'r2', role: 'assistant', at: day(0, '10:00'), blocks: [{ type: 'text', text: MARKDOWN_REPLY }, { type: 'tool', summary: 'Write treatment-cost.md', ok: true }] },
  ]);
  const thanks = byId('chat-thanks');
  details[thanks.id] = detailOf(thanks, [
    said('t1', day(0, '09:30'), 'Draft thank-you notes for the last three interviews.'),
    { id: 't2', role: 'assistant', at: day(0, '09:30'), blocks: [{ type: 'text', text: 'The first one is ready. I am writing the second.' }, { type: 'tool', summary: 'Write notes/thanks-1.md', ok: true }] },
    { id: 't3', role: 'assistant', at: day(0, '09:30'), blocks: [{ type: 'notice', text: 'You stopped Claude at 09:30.', tone: 'plain' }] },
  ]);
  const contact = byId('chat-form');
  details[contact.id] = detailOf(contact, [
    said('i1', day(0, '09:00'), 'Run the contact form tests and fix what fails.'),
    { id: 'i2', role: 'assistant', at: day(0, '09:00'), blocks: [{ type: 'text', text: '2 of 20 tests fail. I am looking at the first one.' }, { type: 'tool', summary: 'Run npm test', ok: false }] },
    { id: 'i3', role: 'assistant', at: day(0, '09:00'), blocks: [{ type: 'notice', text: 'Claude could not finish: the internet connection was lost.', tone: 'warn' }] },
  ]);

  /* Engine ----------------------------------------------------------- */
  const stopped = engine === 'stopped';
  const late = engine !== 'running';
  if (stopped) {
    needs.unshift(
      need({
        id: 'engine',
        kind: 'engine',
        title: 'Start the engine',
        detail: 'The Claude app stopped at 12:00, so the autopilot and the WhatsApp sends stopped too. 2 runs missed.',
        source: 'Engine',
        at: day(0, '12:00'),
        action: { label: 'Start engine', kind: 'start-engine', target: '' },
      }),
    );
  }

  return {
    version: '0.1.0-demo',
    baseNow,
    autopilot: {
      enabled: true,
      paused: null,
      timetable: 'Every 30 min, 08:00 to 21:30',
      lastRunAt: day(0, late ? '12:00' : '13:00'),
      nextRunAt: at(30),
      lastRunText: late ? 'sent 2 WhatsApp follow-ups.' : 'read the inbox and drafted 1 answer for you to review.',
      late,
      missedRuns: late ? 2 : 0,
      controllable: true,
      today: { due: 11, ran: 11 },
    },
    engine: {
      state: engine,
      claudeApp: stopped
        ? { running: false, detail: 'It runs the timetable and the WhatsApp sends. Not running since 12:00.' }
        : { running: true, detail: 'Hidden. Started 08:00 by HQ.' },
      chrome: { running: true, connected: true, detail: 'Claude in Chrome answered at 13:00' },
      mac: { onPower: true, battery: 100, detail: 'Sleep stops the timetable until it wakes' },
      usage: { fiveHour: 2, sevenDay: 6, at: baseNow },
    },
    needs,
    updates,
    feed: feedFromNotes
      ? { source: 'notes', updatedAt: day(0, '09:00'), problem: 'The autopilot’s short list could not be read, so this list comes from its notes.' }
      : { source: 'feed', updatedAt: day(0, '13:00'), problem: '' },
    notes,
    calls,
    forms: [
      {
        no: '4',
        date: '2027-03-01',
        who: 'demo-4',
        person: 'Nadia Farouk',
        organisation: 'Delta Water Works',
        callId: 'nadia',
        start: day(0, '12:30'),
        step: 'prepare',
        state: 'ready',
        clicked: null,
        offers: ['form', 'missed'],
        newTimes: 'autopilot',
        askedAt: null,
        line: '',
        portalUrl: '',
      },
      // A draft that waits for Submit: the founder's turn, so no click for the autopilot.
      {
        no: '5',
        date: '2027-02-28',
        who: 'demo-5',
        person: 'Yusuf Karim',
        organisation: 'Palm Grove Farms',
        callId: null,
        start: day(-1, '15:00'),
        step: 'prepare',
        state: 'yours',
        clicked: null,
        offers: [],
        newTimes: 'autopilot',
        askedAt: null,
        line: 'The draft is in the portal: read it there and press Submit.',
        portalUrl: 'https://portal.example.edu/interviews',
      },
    ],
    today,
    calendar: calendarStatus(cal, day(0, '13:00')),
    interviews: {
      target: 15,
      submitted: 2,
      witnessed: 1,
      held: 1,
      booked: 3,
      toBook: 13,
      dueDate: '2027-03-21',
      daysLeft: 20,
      perDay: 0.9,
      slots,
      portal: { submitted: 2, checkedAt: day(0, '07:00') },
    },
    running: [
      { id: 'autopilot', title: 'Autopilot', state: stopped ? 'idle' : 'working', detail: stopped ? 'Stopped with the engine' : 'Working · reading email replies', since: day(0, '13:00'), chatId: null },
      { id: 'run-queue', title: 'Email queue', state: 'waiting', detail: 'Waiting for you · Allow or Deny', since: at(-30), chatId: 'chat-queue' },
      { id: 'run-site', title: 'Website build', state: 'working', detail: 'Working · running the tests', since: at(-30), chatId: 'chat-site' },
    ],
    channels: [
      { id: 'linkedin', label: 'LinkedIn', sending: { on: true, pending: false }, sent: 50, answered: 10, bounced: 0, queued: 20, lastSentAt: day(-1, '18:30'), note: 'Signed out in Chrome. Sends wait.', warn: true },
      { id: 'email', label: 'Email', sending: { on: true, pending: false }, sent: 40, answered: 5, bounced: 2, queued: 10, lastSentAt: day(0, '12:30'), note: '6 sent at 12:30 from the email queue', warn: false },
      { id: 'whatsapp', label: 'WhatsApp', sending: { on: true, pending: false }, sent: 10, answered: 5, bounced: 0, queued: 3, lastSentAt: day(0, '12:00'), note: '2 follow-ups sent at 12:00', warn: false },
    ],
    doFirst: [
      { id: 'df-1', done: false, text: 'Answer Priya Raman once you approve the draft' },
      { id: 'df-2', done: true, text: 'Send email batch 2' },
    ],
    runs,
    runCount: 100,
    rules: [
      { id: 'r1', when: '1 Dec 2026 09:00', title: 'Calls on Google Meet', text: 'Offer another way only when somebody asks.' },
      { id: 'r2', when: '1 Dec 2026 09:00', title: 'No calls before 10:00', text: 'Offer the afternoon first.' },
      { id: 'r3', when: '2 Dec 2026 09:00', title: 'Farms near the coast first', text: 'They have the most salt in their wells.' },
      { id: 'r4', when: '2 Dec 2026 09:00', title: 'Short emails', text: 'Five sentences at most.' },
      { id: 'r5', when: '3 Dec 2026 09:00', title: 'Each booked call gets a call script', text: 'Written the day before the call.' },
      { id: 'r6', when: '3 Dec 2026 09:00', title: 'Do not pitch before the call', text: 'Ask about their water first.' },
    ],
    pendingNotes: [],
    tasks,
    instructions,
    sources,
    settings: { bannerNeedsYou: true, bannerBeforeCall: true, openAtLogin: true, shortcut: 'ctrl+alt+space', appearance: 'auto' },
    chats,
    details,
    folders,
    can: stopped ? { run: false, reason: 'The engine is not running, so chats cannot start or continue. Start it on the Health screen.' } : { run: true, reason: '' },
    replies: {},
    ticked: new Set(),
  };
}

function calendarStatus(cal: CalendarScenario, readAt: string): CalendarStatus {
  if (cal === 'denied') {
    return { state: 'denied', message: 'macOS does not let HQ read your calendar. Allow it in System Settings, Privacy and Security, Calendars.', events: 0, readAt: null };
  }
  if (cal === 'waiting') return { state: 'waiting', message: 'HQ has not read your calendar yet. macOS may be asking for it.', events: 0, readAt: null };
  return { state: 'ok', message: '', events: 40, readAt };
}
