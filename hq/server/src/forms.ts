/**
 * The interviews whose call has started and whose form is still to send, for "After your call" on
 * Home. "The form" is what the autopilot does after a call: it puts the interview in the portal and
 * then emails the person the confirmation form. With "afterCall.portalSubmit" set to "founder" it
 * only fills the draft there; the founder reads it and presses Submit, and the confirmation form
 * follows. The autopilot does its part by itself some hours later. The founder's click makes it do
 * so at its next run.
 */
import type { AutopilotSummary, CallForm } from '../../shared/types.ts';
import { STAGE02 } from './config.ts';
import { formClick, samePerson, type FormClick, type FormRow } from './control.ts';
import type { Booking } from './readers/bookings.ts';
import { callsBySlot, countsWithoutRecording, personFit, type InterviewSlot } from './readers/interviews.ts';
import { shortId } from './lib/files.ts';
import { clip } from './lib/text.ts';
import { dayLabel, daysBetween, riyadhClock, riyadhDate } from './lib/time.ts';

/** From two days after the call on, "Needs you" asks for an interview the portal still does not show. */
export const FORM_DAYS = 2;
/** The button comes this long after a call was due to start, so that it is not pressed instead of Join. */
export const FORM_AFTER_MS = 5 * 60_000;
/** How long a form that was sent stays on Home after the founder's click, when its call was not today. */
const SENT_SHOWN_MS = 12 * 3600_000;

export interface FormsInput {
  now: Date;
  slots: InterviewSlot[];
  bookings: Booking[];
  clicks: readonly FormClick[];
  autopilot: Pick<AutopilotSummary, 'enabled' | 'task' | 'paused' | 'nextRunAt'>;
  /** False while the Claude app is closed: then no run comes. */
  engineOn: boolean;
  emailOn: boolean;
  /** The setting: true when the autopilot presses Submit itself. */
  autopilotSubmits: boolean;
}

function runTime(iso: string | null, now: Date): string {
  if (iso === null) return '';
  const at = new Date(iso);
  const clock = riyadhClock(at);
  const day = riyadhDate(at);
  return day === riyadhDate(now) ? `, ${clock}` : `, ${dayLabel(day)} ${clock}`;
}

/**
 * The rows a click may stand for. The control file names a row by its number and date, so a row
 * without a plain one gets no button, and neither does one of two rows with the same number. A row
 * that names a programme witness in place of a recording gets no portal form and no confirmation form, so
 * it has none either, nor has one where HQ cannot tell. The same goes for a recording that is not used,
 * because the person said no or nobody found a yes, unless the programme accepts the call without it.
 */
export function formRows(slots: readonly InterviewSlot[]): Map<InterviewSlot, FormRow> {
  const out = new Map<InterviewSlot, FormRow>();
  for (const slot of slots) {
    if (slot.name === '' || slot.date === '' || !/^\d{1,3}$/.test(slot.no)) continue;
    if (slots.some((other) => other !== slot && Number(other.no) === Number(slot.no))) continue;
    if (slot.witness || slot.recordingBarred || (slot.witnessUnsure && !countsWithoutRecording(slot.notes))) continue;
    const who = `${shortId('form-person', slot.name)}-${shortId('form-address', slot.email.trim().toLowerCase())}`;
    out.set(slot, { no: slot.no, date: slot.date, who });
  }
  return out;
}

/** What happens next, or what holds it up. Always HQ's own words. `click`: the last one for this person and day. */
function lineOf(state: CallForm['state'], step: CallForm['step'], slot: InterviewSlot, click: FormClick | undefined, input: FormsInput): string {
  if (state === 'yours') return 'The draft is in the portal: read it there and press Submit.';
  const inPortal = slot.state === 'submitted';
  if (state === 'sent') return 'In the portal, and the confirmation form is sent.';
  if (state === 'ready' && click?.refusedAt) return 'The autopilot did not take your click: it did not fit its tracker. Press again, or leave it: it looks at this call by itself later.';
  if (state === 'ready' && click?.droppedAt) return 'The tracker changed after your click, so HQ took the click back. Press again if this is still right.';
  if (state === 'ready') return inPortal ? 'Already in the portal. Only the confirmation form is left to send.' : slot.written ? 'Answered in writing, without a call.' : '';
  const late = click?.undoneAt ? 'The autopilot had already started when you pressed Undo. ' : '';
  if (state === 'working') {
    if (inPortal) return input.emailOn ? `${late}In the portal. The confirmation form is next.` : `${late}In the portal. Email is switched off, so the confirmation form waits until you switch it on.`;
    if (slot.written) return `${late}The autopilot has it. It waits if it does not know yet what your programme wants in the portal for answers in writing.`;
    return `${late}The autopilot has it. If the ${step === 'prepare' ? 'transcript' : 'recording'} is not ready yet, it tries again by itself.`;
  }
  if (!input.engineOn) return 'The Claude app is closed. The autopilot does it once the app is open again.';
  if (input.autopilot.task === 'none') return 'The autopilot is not set up yet. It does this once it is.';
  if (input.autopilot.task === 'unread') return 'HQ cannot read the Claude app’s timetable, so it cannot tell when the autopilot does this.';
  if (!input.autopilot.enabled) return 'The autopilot is switched off in the Claude app. It does this once it is switched on.';
  if (input.autopilot.paused) return 'The autopilot is paused. It does this once you resume it.';
  const when = `The autopilot does it at its next run${runTime(input.autopilot.nextRunAt, input.now)}.`;
  // Preparing an entry sends nothing, so email being off holds nothing up.
  return input.emailOn || step === 'prepare' ? when : `${when} Email is switched off, so the confirmation form waits until you switch it on.`;
}

/** Newest call first: the one the founder comes from. */
export function callForms(input: FormsInput): CallForm[] {
  const { now, slots, clicks } = input;
  const today = riyadhDate(now);
  const booked = input.bookings.map(({ call, email }) => ({ call, email }));
  const calls = callsBySlot(booked, slots);
  const ahead = booked.filter(({ call }) => call.start !== null && call.calendarFlag !== 'cancelled' && new Date(call.start).getTime() > now.getTime());
  const out: CallForm[] = [];
  for (const [slot, row] of formRows(slots)) {
    if (slot.date > today) continue;
    // Answers in writing: no call to wait for, and the autopilot never submits them by itself.
    const call = slot.written ? undefined : calls.get(slot);
    const submits = input.autopilotSubmits && !slot.written;
    const click = formClick(clicks, row);
    // Today's call must have started. Without a call to go by, the row waits for the next day.
    const started = slot.date < today || slot.written || (Boolean(call?.start) && now.getTime() - new Date(call?.start as string).getTime() >= FORM_AFTER_MS);
    const submitted = slot.state === 'submitted';
    // A filled draft is the founder's to read and submit. Where the autopilot submits by itself, a
    // click it has not read yet can still be taken back, so that row stays "asked".
    const yours = !submitted && slot.draft && !(submits && click !== undefined && !click.readAt);
    // What was clicked stays in sight whatever happens to the call, so that it can be taken back.
    // A draft in the portal says by itself that the call took place.
    if (!click && !yours && (!started || call?.calendarFlag === 'cancelled')) continue;

    const sent = submitted && slot.formSent;
    // The form confirms a call. Whether the programme wants one for answers in writing is not in the tracker, so HQ offers none.
    if (slot.written && submitted && !sent) continue;
    const step: CallForm['step'] = submitted || submits ? 'send' : 'prepare';
    const state: CallForm['state'] = sent ? 'sent' : yours ? 'yours' : !click ? 'ready' : click.readAt ? 'working' : 'asked';
    // A call that was moved: the bookings have the new day, the tracker still the old one.
    if (state === 'ready' && ahead.some((next) => personFit(slot, { name: next.call.person, email: next.email }) > 0)) continue;
    const recent = daysBetween(slot.date, today) < FORM_DAYS;
    if (sent ? slot.date !== today && !(click && now.getTime() - new Date(click.at).getTime() < SENT_SHOWN_MS) : !recent && !click) continue;
    out.push({
      ...row,
      person: clip(slot.name, 80),
      organisation: clip(slot.organisation, 80),
      start: call?.start ?? null,
      step,
      state,
      portalUrl: state === 'yours' ? STAGE02.portalUrl : '',
      askedAt: click?.at ?? null,
      line: lineOf(state, step, slot, click ?? clicks.findLast((one) => one.date === row.date && samePerson(one, row)), input),
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || (b.start ?? '').localeCompare(a.start ?? '') || Number(b.no) - Number(a.no));
}
