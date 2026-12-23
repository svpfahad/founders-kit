/**
 * The calls that have started and what the founder can say about each with one click, for "After your
 * call" on Home and for the card at the top.
 * "Send the form": the call took place. "The form" is what the autopilot does after a call: it puts the
 * interview in the portal and then emails the person the confirmation form. With "afterCall.portalSubmit"
 * set to "founder" it only fills the draft there, and the button says "Prepare the entry"; the founder
 * reads the draft and presses Submit, and the confirmation form follows. The autopilot does its part by
 * itself some hours later. The founder's click makes it do so at its next run.
 * "Didn't come": the person did not come. The autopilot cannot see that, so only the founder's click
 * makes it log the call as one that did not happen, and offer the person new times.
 */
import type { AutopilotSummary, Call, CallClick, CallForm, NewTimes } from '../../shared/types.ts';
import { STAGE02 } from './config.ts';
import { clickedSince, formClick, missClick, samePerson, type FormClick, type FormRow } from './control.ts';
import type { Booking } from './readers/bookings.ts';
import { callsBySlot, countsWithoutRecording, personFit, recordingAfterCall, type CallOf, type InterviewSlot } from './readers/interviews.ts';
import { shortId } from './lib/files.ts';
import { clip } from './lib/text.ts';
import { dayLabel, daysBetween, riyadhClock, riyadhDate } from './lib/time.ts';

/** From two days after the call on, "Needs you" asks for an interview the portal still does not show. */
export const FORM_DAYS = 2;
/** The buttons come this long after a call was due to start, so that none is pressed instead of Join. */
export const FORM_AFTER_MS = 5 * 60_000;
/** How long a form that was sent stays on Home after the founder's click, when its call was not today. */
const SENT_SHOWN_MS = 12 * 3600_000;

export interface FormsInput {
  now: Date;
  slots: InterviewSlot[];
  bookings: Booking[];
  /** The clicks on "Send the form", and on "Didn't come". */
  clicks: readonly FormClick[];
  misses: readonly FormClick[];
  /** Which of the two the autopilot's instructions know. The other button would do nothing, so it is not shown. A click that waits keeps its Undo. */
  takesForms: boolean;
  takesMisses: boolean;
  autopilot: Pick<AutopilotSummary, 'enabled' | 'task' | 'paused' | 'nextRunAt'>;
  /** False while the Claude app is closed: then no run comes. */
  engineOn: boolean;
  emailOn: boolean;
  linkedinOn: boolean;
  /** The setting: true when the autopilot presses Submit itself. */
  autopilotSubmits: boolean;
  /** Who offers this person a new time after a missed call. */
  newTimes: (name: string) => NewTimes;
}

function runTime(iso: string | null, now: Date): string {
  if (iso === null) return '';
  const at = new Date(iso);
  const clock = riyadhClock(at);
  const day = riyadhDate(at);
  return day === riyadhDate(now) ? `, ${clock}` : `, ${dayLabel(day)} ${clock}`;
}

/**
 * The rows a click can name. The control file names a row by its number and date, so a row without
 * a plain one gets no button, and neither does one of two rows with the same number.
 */
function namedRows(slots: readonly InterviewSlot[]): Map<InterviewSlot, FormRow> {
  const out = new Map<InterviewSlot, FormRow>();
  for (const slot of slots) {
    if (slot.name === '' || slot.date === '' || !/^\d{1,3}$/.test(slot.no)) continue;
    if (slots.some((other) => other !== slot && Number(other.no) === Number(slot.no))) continue;
    const who = `${shortId('form-person', slot.name)}-${shortId('form-address', slot.email.trim().toLowerCase())}`;
    out.set(slot, { no: slot.no, date: slot.date, who });
  }
  return out;
}

/**
 * The rows a click on "Send the form" or "Prepare the entry" may stand for. A row that names a
 * programme witness in place of a recording gets no portal form and no confirmation form, so it has no
 * such button, nor has one where HQ cannot tell. The same goes for a recording that is not used, because
 * the person said no or nobody found a yes, unless the programme accepts the call without it.
 */
export function formRows(slots: readonly InterviewSlot[]): Map<InterviewSlot, FormRow> {
  return new Map([...namedRows(slots)].filter(([slot]) => !slot.witness && !slot.recordingBarred && !(slot.witnessUnsure && !countsWithoutRecording(slot.notes))));
}

/**
 * The rows a click on "Didn't come" may stand for: also those with a programme witness. Not an
 * interview in writing: there was no call to come to. Nor one whose row says that the call took place:
 * something about it is in the portal, a recording is named, its form went out, or the notes say what was
 * said about recording in the call, or that the programme counts it. "Not recorded, no witness" alone does not say
 * so: the autopilot may have that from the clock. Nor one of two rows that would mean the same call. Each with the start of
 * its person's newest call (see FormRow): a call that was moved to another day is in the bookings or the
 * calendar before the tracker has the new day.
 */
export function missRows(slots: InterviewSlot[], booked: CallOf[]): Map<InterviewSlot, FormRow> {
  const calls = callsBySlot(booked, slots);
  const newest = new Map(slots.map((slot) => [slot, newestCall(slot, booked, calls, slots)]));
  const out = new Map<InterviewSlot, FormRow>();
  for (const [slot, row] of namedRows(slots)) {
    if (slot.written || slot.tookPlace || recordingAfterCall(slot.notes) || countsWithoutRecording(slot.notes)) continue;
    const call = newest.get(slot);
    if (call && [...newest].some(([other, theirs]) => other !== slot && theirs === call)) continue;
    out.set(slot, { ...row, since: call?.start ?? null });
  }
  return out;
}

/**
 * The call of the row's day, or a later one with the same person when there is one. A call that was moved to an earlier
 * day waits until the autopilot has put the new day into the tracker: an earlier call may be one that is long over.
 */
function newestCall(slot: InterviewSlot, booked: CallOf[], calls: ReadonlyMap<InterviewSlot, Call>, slots: readonly InterviewSlot[]): Call | undefined {
  const own = calls.get(slot);
  const later = booked.filter((next) => isTheirs(slot, next, calls, slots) && dayOf(next.call) > slot.date).map(({ call }) => call);
  return [...(own ? [own] : []), ...later].sort((a, b) => Date.parse(a.start as string) - Date.parse(b.start as string)).at(-1);
}

const dayOf = (call: Call): string => (call.start === null ? '' : riyadhDate(new Date(call.start)));

/** How well a call fits a row's person: 0 to 4, as personFit has it. 0 also when the names fit only loosely and the addresses are two different ones. */
function callFit(slot: InterviewSlot, { call, email }: CallOf): number {
  const fit = personFit(slot, { name: call.person, email });
  return fit === 1 && slot.email.trim() !== '' && (email ?? '').trim() !== '' ? 0 : fit;
}

/** Two rows for one person, such as a second call with somebody: names that fit and one address, or the same name and not two addresses. */
function onePerson(a: InterviewSlot, b: InterviewSlot): boolean {
  const fit = personFit(a, b);
  return fit > 2 || (fit === 2 && (a.email.trim() === '' || b.email.trim() === ''));
}

/**
 * A call that stands, with the person of this row. Names can be alike, and a call that was moved is on the day of no row.
 * So it goes to the person it fits best, whatever day that person's row has; of two whom it fits equally well, to the one
 * on whose day it is; and else to nobody, because HQ cannot tell them apart. Of two rows for one person it is the row of
 * its own day, or else the later one.
 */
function isTheirs(slot: InterviewSlot, item: CallOf, calls: ReadonlyMap<InterviewSlot, Call>, slots: readonly InterviewSlot[]): boolean {
  const { call } = item;
  if (call.start === null || call.calendarFlag === 'cancelled') return false;
  const fit = callFit(slot, item);
  if (fit === 0) return false;
  const own = calls.get(slot) === call;
  return !slots.some((other) => {
    const theirs = other === slot ? 0 : callFit(other, item);
    if (theirs === 0) return false;
    const onTheirDay = calls.get(other) === call;
    if (onePerson(slot, other)) return onTheirDay || (!own && other.date >= slot.date && other.date <= dayOf(call));
    return theirs > fit || (theirs === fit && (onTheirDay || !own));
  });
}

/**
 * The calls nobody came to, and their rows: the founder clicked "Didn't come", or the notes of the
 * booking say so. A click counts from the moment it is given, so that the card at the top moves on at once.
 */
export function missedCalls(slots: InterviewSlot[], booked: CallOf[], clicks: readonly FormClick[]): { calls: Set<Call>; slots: Set<InterviewSlot> } {
  const calls = callsBySlot(booked, slots);
  const rows = missRows(slots, booked);
  const out = { calls: new Set<Call>(), slots: new Set<InterviewSlot>() };
  for (const slot of slots) {
    const row = rows.get(slot);
    const clicked = Boolean(row && missClick(clicks, row));
    const own = calls.get(slot);
    if (!own?.missed && !clicked) continue;
    const call = clicked ? newestCall(slot, booked, calls, slots) : own;
    if (call) out.calls.add(call);
    // Someone who missed the call and answered in writing that day gave an interview all the same.
    if (!slot.written) out.slots.add(slot);
  }
  return out;
}

/** A click, and which of the two buttons it was. */
interface Said {
  kind: CallClick;
  click: FormClick;
}

/** The click that stands for a row, or undefined. control.ts lets only one of the two kinds stand. */
function standing(form: FormRow | undefined, miss: FormRow | undefined, input: FormsInput): Said | undefined {
  const missed = miss && missClick(input.misses, miss);
  if (missed) return { kind: 'missed', click: missed };
  const sent = form && formClick(input.clicks, form);
  return sent ? { kind: 'form', click: sent } : undefined;
}

/** HQ took this click on "Didn't come" back before a run had read it, because the person was given a new time. */
function outrun(click: FormClick, row: FormRow): boolean {
  return Boolean(click.droppedAt) && !click.readAt && !clickedSince(click, row);
}

/** The founder's last click for this person and day, also one that was refused or taken back. */
function lastSaid(row: FormRow, input: FormsInput): Said | undefined {
  const missed = input.misses.filter((click) => clickedSince(click, row) || outrun(click, row));
  const all: Said[] = [...input.clicks.map((click) => ({ kind: 'form' as const, click })), ...missed.map((click) => ({ kind: 'missed' as const, click }))];
  return all
    .filter(({ click }) => click.date === row.date && samePerson(click, row))
    .sort((a, b) => Date.parse(a.click.at) - Date.parse(b.click.at))
    .at(-1);
}

/** What the autopilot does at its next run after a click, or what keeps that run from coming. `does`: "sends them new times". */
function nextRunLine(does: string, input: FormsInput): string {
  const later = does === 'does it' ? 'does this' : does;
  if (!input.engineOn) return `The Claude app is closed. The autopilot ${does} once the app is open again.`;
  if (input.autopilot.task === 'none') return `The autopilot is not set up yet. It ${later} once it is.`;
  if (input.autopilot.task === 'unread') return `HQ cannot read the Claude app’s timetable, so it cannot tell when the autopilot ${later}.`;
  if (!input.autopilot.enabled) return `The autopilot is switched off in the Claude app. It ${later} once it is switched on.`;
  if (input.autopilot.paused) return `The autopilot is paused. It ${later} once you resume it.`;
  return `The autopilot ${does} at its next run${runTime(input.autopilot.nextRunAt, input.now)}.`;
}

/** Why there is nothing to send, or why a click did not count. Always HQ's own words. May be "". */
function readyLine(step: CallForm['step'], slot: InterviewSlot, row: FormRow, offers: readonly CallClick[], last: Said | undefined): string {
  // "Press again" only where the button is there again.
  const again = last !== undefined && offers.includes(last.kind);
  if (last?.click.refusedAt) {
    const then = !again ? '' : last.kind === 'form' ? ' Press again, or leave it: it looks at this call by itself later.' : ' Press again if they did not come.';
    return `The autopilot did not take your click: it did not fit its tracker.${then}`;
  }
  if (last?.kind === 'missed' && outrun(last.click, row)) return 'This call got a new time after your click, so HQ took the click back. Press again if they did not come.';
  if (last?.click.droppedAt) return `The tracker changed after your click, so HQ took the click back.${again ? ' Press again if this is still right.' : ''}`;
  if (slot.state === 'submitted') return 'Already in the portal. Only the confirmation form is left to send.';
  if (slot.written) return 'Answered in writing, without a call.';
  if (offers.includes('form')) return '';
  const none = step === 'prepare' ? 'entry to prepare' : 'form to send';
  if (slot.witness) return `This call has a programme witness, so there is no ${none}.`;
  return slot.witnessUnsure ? `The tracker is not clear about recording this call, so HQ offers no ${none}.` : '';
}

/** What happens next after the founder's click, or what holds it up. Always HQ's own words. */
function clickedLine({ kind, click }: Said, step: CallForm['step'], slot: InterviewSlot, input: FormsInput): string {
  // The instructions were put back to a version from before this button, or cannot be read right now.
  if (!click.readAt && !(kind === 'missed' ? input.takesMisses : input.takesForms)) {
    if (input.takesForms || input.takesMisses) return 'The autopilot’s instructions do not know this button, so your click waits. Press Undo, or update them at the top of Home.';
    // They do not know HQ at all: then HQ can steer nothing, and Undo has to wait as well.
    return 'The autopilot’s instructions do not know HQ, so your click waits. Update them at the top of Home. If the click was wrong, press Undo right after that, before the next run.';
  }
  const late = click.undoneAt ? 'The autopilot had already started when you pressed Undo. ' : '';
  // A line that already says why no run comes says enough.
  const running = input.engineOn && input.autopilot.task !== 'none' && input.autopilot.task !== 'unread' && input.autopilot.enabled && !input.autopilot.paused;
  const waits = (what: string): string => (input.emailOn || !running ? '' : ` Email is switched off, so ${what} waits until you switch it on.`);
  if (kind === 'missed') {
    const from = input.newTimes(slot.name);
    const does = from === 'autopilot' ? 'sends them new times' : 'logs it';
    // The notes say where the call was agreed: the message goes there.
    const there = /\bvia linkedin\b/i.test(slot.notes);
    const held = !there ? waits('a message by email') : input.linkedinOn || !running ? '' : ' LinkedIn is switched off, so the message waits until you switch it on.';
    const more = { autopilot: held, founder: ' The chat with them is yours, so a new time comes from you.', nobody: ' It writes nothing to them: they are marked “do not contact”.' }[from];
    if (!click.readAt) return `${nextRunLine(does, input)}${more}`;
    return `${late}The autopilot has it, and ${does}.${more} If they came after all, tell it in a note.`;
  }
  // Preparing an entry sends nothing, so email being off holds nothing up.
  if (!click.readAt) return `${nextRunLine('does it', input)}${step === 'prepare' ? '' : waits('the confirmation form')}`;
  if (slot.state !== 'submitted') {
    if (slot.written) return `${late}The autopilot has it. It waits if it does not know yet what your programme wants in the portal for answers in writing.`;
    return `${late}The autopilot has it. If the ${step === 'prepare' ? 'transcript' : 'recording'} is not ready yet, it tries again by itself.`;
  }
  return input.emailOn ? `${late}In the portal. The confirmation form is next.` : `${late}In the portal. Email is switched off, so the confirmation form waits until you switch it on.`;
}

/** What the row says under the name. May be "". */
function lineOf(state: CallForm['state'], step: CallForm['step'], slot: InterviewSlot, row: FormRow, offers: readonly CallClick[], said: Said | undefined, input: FormsInput): string {
  if (state === 'yours') return 'The draft is in the portal: read it there and press Submit.';
  if (state === 'sent') return 'In the portal, and the confirmation form is sent.';
  return said ? clickedLine(said, step, slot, input) : readyLine(step, slot, row, offers, lastSaid(row, input));
}

/** Newest call first: the one the founder comes from. */
export function callForms(input: FormsInput): CallForm[] {
  const { now, slots } = input;
  const today = riyadhDate(now);
  const booked = input.bookings.map(({ call, email }) => ({ call, email }));
  const calls = callsBySlot(booked, slots);
  const ahead = booked.filter(({ call }) => call.start !== null && new Date(call.start).getTime() > now.getTime() - FORM_AFTER_MS);
  // A button the instructions do not know is not offered. A click that waits stays in sight all the same, with its Undo.
  const known = (rows: Map<InterviewSlot, FormRow>, takes: boolean, clicked: (row: FormRow) => unknown): Map<InterviewSlot, FormRow> =>
    takes ? rows : new Map([...rows].filter(([, row]) => clicked(row)));
  const sendable = known(formRows(slots), input.takesForms, (row) => formClick(input.clicks, row));
  const missable = known(missRows(slots, booked), input.takesMisses, (row) => missClick(input.misses, row));
  const out: CallForm[] = [];
  for (const slot of slots) {
    const form = sendable.get(slot);
    const miss = missable.get(slot);
    const row = miss ?? form;
    if (!row || slot.date > today) continue;
    // Answers in writing: no call to wait for, and the autopilot never submits them by itself.
    // Else the call of the row's day, or the one it was moved to once that has begun: the tracker may still have the old day.
    const newest = slot.written ? undefined : newestCall(slot, booked, calls, slots);
    const call = slot.written || !newest ? undefined : Date.parse(newest.start as string) <= now.getTime() ? newest : calls.get(slot);
    const submits = input.autopilotSubmits && !slot.written;
    const said = standing(form, miss, input);
    // Today's call must have started. Without a call to go by, the row waits for the next day.
    const started = slot.date < today || slot.written || (Boolean(call?.start) && now.getTime() - new Date(call?.start as string).getTime() >= FORM_AFTER_MS);
    const submitted = slot.state === 'submitted';
    // A filled draft is the founder's to read and submit. Where the autopilot submits by itself, a
    // click it has not read yet can still be taken back, so that row stays "asked".
    const yours = !submitted && slot.draft && !(submits && said !== undefined && !said.click.readAt);
    // What was clicked stays in sight whatever happens to the call, so that it can be taken back.
    // A draft in the portal says by itself that the call took place.
    if (!said && !yours && (!started || call?.calendarFlag === 'cancelled' || call?.missed)) continue;

    const sent = submitted && slot.formSent;
    // The form confirms a call. Whether the programme wants one for answers in writing is not in the tracker, so HQ offers none.
    if (slot.written && submitted && !sent) continue;
    const step: CallForm['step'] = submitted || submits ? 'send' : 'prepare';
    const state: CallForm['state'] = sent ? 'sent' : yours ? 'yours' : !said ? 'ready' : said.click.readAt ? 'working' : 'asked';
    // A call that was moved: the bookings have the new day, the tracker still the old one.
    if (state === 'ready' && ahead.some((next) => isTheirs(slot, next, calls, slots))) continue;
    // Also a row with nothing but "Didn't come": a call late in the evening has no other day to say it.
    // From the day of the call: the tracker may still have the day it was moved from.
    const recent = daysBetween(call ? dayOf(call) : slot.date, today) < FORM_DAYS;
    if (sent ? slot.date !== today && !(said && now.getTime() - new Date(said.click.at).getTime() < SENT_SHOWN_MS) : !recent && !said) continue;
    const offers: CallClick[] = state === 'ready' ? [...(form && input.takesForms ? ['form' as const] : []), ...(miss && input.takesMisses ? ['missed' as const] : [])] : [];
    out.push({
      no: row.no,
      date: row.date,
      who: row.who,
      person: clip(slot.name, 80),
      organisation: clip(slot.organisation, 80),
      callId: call?.id ?? null,
      start: call?.start ?? null,
      step,
      state,
      clicked: said && !sent && !yours ? said.kind : null,
      offers,
      newTimes: input.newTimes(slot.name),
      portalUrl: state === 'yours' ? STAGE02.portalUrl : '',
      askedAt: said?.click.at ?? null,
      line: lineOf(state, step, slot, row, offers, said, input),
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || (b.start ?? '').localeCompare(a.start ?? '') || Number(b.no) - Number(a.no));
}
