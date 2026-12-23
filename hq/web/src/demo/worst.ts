/** Worst case: long text, unbreakable strings, empty lists, 0 and 9,999, Arabic and emoji. */
import type { Call, ChatDetail, ChatSummary, NeedItem, NeedKind, SourceStatus, UpdateItem, UpdateKind } from '../../../shared/types.ts';
import { COMMAND_300, FILE_400, WORD_500, WORST_REPLY, approvalFrom, detailOf } from './chats.ts';
import { clockFrom, type DemoState } from './state.ts';

const LONG_NAME = 'Maximiliana Alexandrovna Konstantinopoulou-Vanderbilt-Ramaswamy de la Cruz';
const LONG_ORG = 'Intercontinental Water Treatment, Desalination and Logistics Consortium (Asia-Pacific and Middle East Division)';
/** 80 characters, no spaces. */
export const EMAIL_80 = 'procurement.office.of.the.chief.director.general@intercontinental-waters-co.test';
const ARABIC = 'مكالمة مع شركة تحلية المياه في الرياض لمناقشة معالجة مياه المزارع';
const EMOJI = '🚰🌴✨';

/** The contract caps titles at 80 and details at 220; the worst case fills them, and some go past. */
function cut(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) : s;
}
function longTitle(i: number): string {
  const variants = [
    `Answer ${LONG_NAME} about the new time for the call`,
    `${EMAIL_80}`,
    `Submit interview ${i + 1} in the portal: ${ARABIC}`,
    `${LONG_ORG} ${EMOJI}`,
  ];
  return cut(variants[i % variants.length] ?? '', i % 5 === 4 ? 140 : 80);
}

export function worstState(): DemoState {
  const baseNow = '2027-03-01T13:00:00+03:00';
  const { at } = clockFrom(baseNow);

  const kinds: NeedKind[] = ['engine', 'approval', 'portal', 'decide', 'do', 'call', 'decide', 'do', 'portal', 'do', 'decide', 'do'];
  const needs: NeedItem[] = Array.from({ length: 60 }, (_, i) => {
    const kind = kinds[i % kinds.length] ?? 'do';
    return {
      id: `w-need-${i}`,
      kind,
      title: longTitle(i),
      detail: i % 7 === 3 ? '' : cut(`${EMAIL_80} ${ARABIC} ${EMOJI} ${LONG_ORG} `.repeat(3), i % 6 === 5 ? 400 : 220),
      // Every fifth need carries HQ's own warnings: all three at their longest (the first need is one of these), or one.
      cautions:
        i % 5 !== 0
          ? []
          : i % 10 === 0
            ? [
                'Do not record this call. A programme witness joins instead.',
                `The notes mention Teams, Zoom and an office at ${LONG_ORG}, the link is missing. Check how to join.`,
                `Moved on your calendar from Mon 1 Mar 16:00 to Tue 2 Mar 16:00. ${EMAIL_80} Check that it is still on.`,
              ]
            : ['The tracker is not clear about recording this call. Ask before you record.'],
      source: i % 2 ? 'Autopilot with a very long source name that keeps going' : 'بوابة',
      at: i === 3 ? null : at(-(i + 1) * 997),
      due: i % 4 === 1 ? at(i * 41) : null,
      attention: true,
      action:
        kind === 'decide'
          ? null
          : i % 3 === 0
            ? { label: 'Open a-very-long-site-name-that-keeps-going.co.uk', kind: 'url', target: `https://${'very-long-subdomain-'.repeat(3)}a-very-long-site-name-that-keeps-going.co.uk/path` }
            : i % 3 === 1
              ? { label: 'Open chat', kind: 'chat', target: 'w-chat-0' }
              : null,
      second: i % 4 === 2 ? { label: 'Open the brief for this call', kind: 'brief', target: 'w-brief' } : null,
      // Every second question is one HQ could not show whole: it has no Yes or No, and can be ticked off.
      answers:
        kind === 'decide' && i % 2 === 1
          ? [
              { id: 'yes', label: 'Yes' },
              { id: 'no', label: 'No' },
            ]
          : [],
      version: kind === 'decide' ? `w-version-${i}` : '',
      canTick: kind !== 'engine' && kind !== 'approval',
    };
  });

  const ukinds: UpdateKind[] = ['reply', 'booked', 'changed', 'brief', 'sent', 'problem', 'info'];
  const updates: UpdateItem[] = Array.from({ length: 40 }, (_, i) => ({
    id: `w-up-${i}`,
    kind: ukinds[i % ukinds.length] ?? 'info',
    title: cut(i % 3 === 0 ? `${LONG_ORG} ${ARABIC}` : i % 3 === 1 ? EMAIL_80 + EMAIL_80 : `${EMOJI} ok`, i % 5 === 0 ? 160 : 90),
    detail: i % 2 ? cut(`${EMAIL_80} ${ARABIC} ${LONG_ORG} `.repeat(4), 220) : '',
    person: i % 4 === 0 ? '' : i % 4 === 1 ? LONG_NAME : i % 4 === 2 ? 'وليد' : EMAIL_80,
    at: i === 2 ? null : at(-i * 600),
    action: i % 5 === 3 ? { label: 'Open the brief for this call now', kind: 'brief', target: 'w-brief' } : null,
    unread: true,
  }));

  const noLinkCall: Call = {
    id: 'w-call',
    person: `${LONG_NAME} ${EMOJI}`,
    organisation: `${LONG_ORG} · ${ARABIC}`,
    segment: 'D',
    start: at(9),
    theirTime: '03:00 Chatham Islands (UTC+13:45), the day after tomorrow by their calendar',
    join: { kind: 'none' },
    backup: { kind: 'none' },
    briefId: null,
    tentative: true,
    status: 'upcoming',
    note: EMAIL_80,
    recordingNote: 'The tracker is not clear about recording this call. Ask before you record.',
    recordingFlag: 'ask',
    checkJoin: `The notes mention Teams, Zoom and an office at ${LONG_ORG}, the link is missing. Check how to join.`,
    end: at(125),
    source: 'both',
    calendarNote: `Your calendar has this call at Wed 3 Mar 03:00. The bookings file says Thu 4 Mar 03:00. Check which is right. ${ARABIC}`,
    calendarFlag: 'check',
  };
  const placeCall: Call = {
    ...noLinkCall,
    id: 'w-call-2',
    start: at(30 * 60),
    join: { kind: 'place', text: `Room 4.117, ${LONG_ORG}, building 12, ask for ${EMAIL_80} at reception` },
    briefId: 'w-brief',
    tentative: false,
  };
  const oddLinkCall: Call = {
    ...noLinkCall,
    id: 'w-call-3',
    start: at(40 * 60),
    join: { kind: 'link', url: 'javascript:alert(1)', host: 'javascript', label: 'Unknown' },
    tentative: false,
  };
  /** A link that names a known site at the front of an address that is someone else's. */
  const trickLinkCall: Call = {
    ...noLinkCall,
    id: 'w-call-4',
    start: at(50 * 60),
    join: { kind: 'link', url: 'https://zoom.us.join-meeting-now.a-very-long-site-name-that-keeps-going.co.uk/j/8812', host: 'zoom.us.join-meeting-now.a-very-long-site-name-that-keeps-going.co.uk', label: 'Zoom' },
    tentative: false,
    source: 'bookings',
    calendarNote: 'Not on your Mac calendar.',
    calendarFlag: 'missing',
  };

  /** Only on the calendar: no link to join by, and the longest of the calendar notes. */
  const calendarOnlyCall: Call = {
    ...noLinkCall,
    id: 'w-call-5',
    start: at(55 * 60),
    join: { kind: 'calendar' },
    tentative: true,
    checkJoin: null,
    source: 'calendar',
    calendarNote: 'On your calendar, not in the bookings file. Join it from the Calendar app.',
    calendarFlag: 'extra',
  };
  /** Someone else's invitation with a meeting link that several calls share. */
  const sharedLinkCall: Call = {
    ...placeCall,
    id: 'w-call-6',
    start: at(58 * 60),
    source: 'both',
    calendarNote: "An invitation with this call's link is cancelled on your calendar. More than one call uses that link, so check that this one is still on.",
    calendarFlag: 'check',
  };

  const chats: ChatSummary[] = Array.from({ length: 40 }, (_, i) => ({
    id: `w-chat-${i}`,
    title:
      i % 3 === 0
        ? `${ARABIC} ${EMOJI} ${i + 1}`
        : i % 3 === 1
          ? `${EMAIL_80}${i}`
          : `Chat ${i + 1}: a very long chat title that goes on about ${LONG_ORG} and does not stop`,
    folder: `~/${'Very Long Folder Name/'.repeat(4)}FounderProject`,
    project: i % 2 ? 'Water-Treatment-Research-And-Development-Long-Project-Name' : 'مشروع',
    state: i === 0 ? 'waiting' : i === 1 ? 'working' : i === 2 ? 'waiting' : 'idle',
    lastActivityAt: i === 5 ? null : at(-i * 433),
    origin: i % 4 === 3 ? 'app' : 'hq',
    model: i % 2 ? 'claude-some-raw-model-id-2027-03-01-with-a-long-suffix' : '',
    effort: i % 2 ? 'xhigh' : '',
    mode: i % 2 ? 'bypassPermissionsWithAVeryLongModeName' : '',
    archived: false,
  }));

  const details: Record<string, ChatDetail> = {};
  const c0 = chats[0]!;
  details[c0.id] = {
    chat: c0,
    messages: [
      { id: 'w1', role: 'user', at: at(-30), blocks: [{ type: 'text', text: `${EMAIL_80}${EMAIL_80}\n${ARABIC} ${EMOJI}` }] },
      {
        id: 'w2',
        role: 'assistant',
        at: null,
        blocks: [
          { type: 'text', text: `${LONG_ORG} `.repeat(6) },
          { type: 'tool', summary: `Read ${'/very/long/path'.repeat(8)}/${EMAIL_80}.csv`, ok: false },
          { type: 'tool', summary: 'Run a command that is still going', ok: null },
          { type: 'notice', text: `A plain notice that is long. ${ARABIC}`, tone: 'plain' },
        ],
      },
    ],
    hasOlder: true,
    approval: approvalFrom(
      {
        id: 'w-appr',
        chatId: c0.id,
        askedAt: at(-29),
        title: `Claude wants to run a command in ${LONG_ORG}`,
        target: FILE_400,
        summary: `${LONG_ORG} `.repeat(3),
      },
      COMMAND_300,
      ' ',
      true,
    ),
    question: {
      id: 'w-q',
      chatId: c0.id,
      askedAt: at(-28),
      question: `Which of these should I send first? ${ARABIC} ${EMOJI} ${EMAIL_80}`,
      options: [
        { label: `${LONG_NAME}`, description: `${LONG_ORG} · ${EMAIL_80}` },
        { label: ARABIC, description: EMOJI },
        { label: EMAIL_80, description: '' },
        { label: `An answer that is three hundred characters long. ${LONG_ORG} ${LONG_ORG} ${LONG_ORG}`.slice(0, 300), description: '' },
        { label: WORD_500, description: WORD_500 },
      ],
      multi: true,
      index: 1,
      total: 4,
    },
    queued: [],
    canWrite: true,
    readOnlyReason: '',
  };
  const c1 = chats[1]!;
  details[c1.id] = detailOf(
    c1,
    [
      { id: 'w1-1', role: 'user', at: at(-9), blocks: [{ type: 'text', text: `**Your own text stays plain** ${WORD_500}\n${ARABIC}` }] },
      { id: 'w1-2', role: 'assistant', at: at(-8), blocks: [{ type: 'text', text: WORST_REPLY }] },
    ],
    // Five is the most that can wait: the next one is refused.
    { queued: [WORD_500, ARABIC, `${LONG_ORG} `.repeat(6), 'ok', `line 1\nline 2\n${EMAIL_80}`] },
  );
  const c2 = chats[2]!;
  details[c2.id] = detailOf(c2, [], {
    question: {
      id: 'w-q2',
      chatId: c2.id,
      askedAt: at(-3),
      question: 'أي قائمة يجب أن أستخدم للعملاء الجدد، وهل أبدأ اليوم أم أنتظر حتى الأسبوع القادم؟',
      options: [
        { label: 'ابدأ اليوم', description: 'ستة رسائل في كل مرة' },
        { label: 'انتظر حتى الأسبوع القادم', description: '' },
      ],
      multi: false,
      index: 2,
      total: 4,
    },
  });
  const c4 = chats[4]!;
  details[c4.id] = detailOf(c4, [
    { id: 'w4-1', role: 'user', at: null, blocks: [{ type: 'text', text: '.' }] },
    { id: 'w4-2', role: 'assistant', at: null, blocks: [{ type: 'notice', text: `Claude could not finish. ${LONG_ORG} ${WORD_500} ${ARABIC}`, tone: 'warn' }] },
  ]);
  const c3 = chats[3]!;
  details[c3.id] = {
    chat: c3,
    messages: [],
    hasOlder: false,
    approval: null,
    question: null,
    queued: [],
    canWrite: false,
    readOnlyReason: `Started in the Claude app on another Mac called ${EMAIL_80}. HQ can show it but not write in it.`,
  };

  const sources: SourceStatus[] = [
    { id: 'w-s1', label: LONG_ORG, readFrom: `${EMAIL_80}.csv`, state: 'error', found: '0 of 9,999 rows', message: `The file could not be read: ${EMAIL_80} ${ARABIC}`, readAt: at(0) },
    { id: 'w-s2', label: 'Bookings', readFrom: 'bookings.csv', state: 'warn', found: '9,999 calls', message: 'Line 14 has 9 columns, not 10. It is skipped.', readAt: at(0) },
  ];

  return {
    version: '0.1.0-demo-worst',
    baseNow,
    autopilot: {
      enabled: true,
      paused: { until: null, askedAt: at(-600), confirmedAt: null },
      timetable: 'Every 1 min, 00:00 to 23:59, except on public holidays in three countries',
      lastRunAt: null,
      nextRunAt: null,
      lastRunText: `${LONG_ORG} `.repeat(3),
      late: true,
      missedRuns: 9999,
      controllable: false,
      today: { due: 61, ran: 22 },
    },
    engine: {
      state: 'late',
      claudeApp: { running: true, detail: `Running. ${ARABIC} ${EMAIL_80}` },
      chrome: { running: false, connected: false, detail: `Chrome is closed. ${EMAIL_80}` },
      mac: { onPower: false, battery: 3, detail: `On battery at 3%. ${LONG_ORG}` },
      usage: { fiveHour: 100, sevenDay: null, at: null },
    },
    needs,
    updates,
    feed: { source: 'notes', updatedAt: null, problem: `dashboard-feed.json could not be read: unexpected token at line 9,999. ${EMAIL_80}` },
    notes: Array.from({ length: 30 }, (_, i) => ({ id: `w-n-${i}`, at: i % 3 ? at(-i * 300) : null, text: `- [2027-03-01] ${EMAIL_80}${EMAIL_80} ${ARABIC} ${LONG_ORG} ${EMOJI}` })),
    calls: [
      noLinkCall,
      placeCall,
      oddLinkCall,
      trickLinkCall,
      calendarOnlyCall,
      sharedLinkCall,
      ...Array.from({ length: 12 }, (_, i) => ({
        ...placeCall,
        id: `w-call-x${i}`,
        start: at(60 * 24 * (i + 2)),
        calendarNote: i % 2 ? 'Cancelled on your calendar.' : i % 4 === 0 ? `${LONG_NAME} declined the invitation.` : '',
        calendarFlag: (i % 2 ? 'cancelled' : i % 4 === 0 ? 'declined' : '') as Call['calendarFlag'],
      })),
    ],
    forms: (['working', 'asked', 'sent', 'ready', 'ready', 'yours'] as const).map((state, i) => ({
      no: String(90 + i),
      date: i < 3 ? '2027-02-28' : '2027-03-01',
      who: `demo-${i}`,
      person: i % 2 ? ARABIC : `${LONG_NAME} ${EMOJI}`,
      organisation: i % 2 ? EMAIL_80 : LONG_ORG,
      callId: null,
      start: i === 0 ? null : at(-60 * (30 - i * 7)),
      step: i % 2 ? ('prepare' as const) : ('send' as const),
      state,
      clicked: state === 'working' || state === 'asked' ? ('form' as const) : null,
      // One that is in the portal took place, so nobody can say of it that they didn't come.
      offers: state !== 'ready' ? [] : i === 3 ? ['form' as const] : (['form', 'missed'] as const).slice(),
      newTimes: i === 4 ? ('founder' as const) : ('autopilot' as const),
      portalUrl: state === 'yours' ? `https://portal.example.edu/interviews/${'a-very-long-path/'.repeat(8)}` : '',
      askedAt: state === 'ready' ? null : at(-600),
      line:
        state === 'working'
          ? 'The autopilot had already started when you pressed Undo. In the portal. Email is switched off, so the confirmation form waits until you switch it on.'
          : state === 'asked'
            ? 'The autopilot does it at its next run, Tue 2 Mar 07:00. Email is switched off, so the confirmation form waits until you switch it on.'
            : state === 'sent'
              ? 'In the portal, and the confirmation form is sent.'
              : state === 'yours'
                ? 'The draft is in the portal: read it there and press Submit.'
              : i === 3
                ? 'Already in the portal. Only the confirmation form is left to send.'
                : '',
    })).reverse(),
    today: Array.from({ length: 12 }, (_, i) => ({
      id: `w-e-${i}`,
      title: i % 2 ? `${LONG_ORG} ${EMOJI}` : EMAIL_80,
      start: at(30 + i * 50),
      end: i % 3 ? at(60 + i * 50) : null,
      allDay: i === 0,
      calendar: 'A calendar with a very long name',
      location: i % 2 ? `${LONG_ORG}` : '',
    })),
    calendar: { state: 'denied', message: `macOS does not let HQ read your calendar. Allow it in System Settings, Privacy and Security, Calendars. ${EMAIL_80}`, events: 0, readAt: null },
    interviews: {
      target: 30,
      submitted: 0,
      witnessed: 9999,
      held: 3,
      booked: 9999,
      toBook: 0,
      dueDate: '2027-03-01',
      daysLeft: 0,
      perDay: 9999,
      slots: Array.from({ length: 30 }, (_, i) => ({
        no: String(i + 1),
        state: i < 3 ? 'held' : i < 8 ? 'booked' : i < 10 ? 'submitted' : i < 12 ? 'witnessed' : 'empty',
        name: i % 2 ? LONG_NAME : ARABIC,
      })),
      portal: { submitted: 9999, checkedAt: null },
    },
    running: [],
    channels: [
      { id: 'linkedin', label: 'LinkedIn', sending: { on: false, pending: true }, sent: 9999, answered: 0, bounced: 9999, queued: 0, lastSentAt: null, note: `${EMAIL_80} ${ARABIC}`, warn: true },
      { id: 'email', label: 'Email with a long label name', sending: { on: true, pending: false }, sent: 0, answered: 0, bounced: 0, queued: 9999, lastSentAt: null, note: '', warn: false },
      { id: 'whatsapp', label: 'واتساب', sending: { on: true, pending: true }, sent: 1, answered: 9999, bounced: 0, queued: 0, lastSentAt: at(-1), note: `${LONG_ORG} `.repeat(2), warn: false },
    ],
    doFirst: [],
    runs: [],
    runCount: 0,
    rules: [],
    pendingNotes: [{ id: 'w-note', text: `${EMAIL_80} ${ARABIC} ${EMOJI} `.repeat(3), sentAt: at(-5) }],
    tasks: [],
    instructions: {},
    sources,
    settings: { bannerNeedsYou: false, bannerBeforeCall: false, openAtLogin: false, shortcut: 'none', appearance: 'auto' },
    chats,
    details,
    folders: [{ path: `~/${'Very Long Folder Name/'.repeat(4)}FounderProject`, label: `${ARABIC} ${EMAIL_80}`, mode: 'auto', model: 'fable', effort: 'max' }],
    can: { run: true, reason: '' },
    replies: {},
    ticked: new Set(),
  } satisfies DemoState;
}

