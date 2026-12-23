/* "After your call": one click sends an interview's form or prepares its entry, or says that nobody came. On Home, and in the menu-bar panel. */
import { useEffect, useState } from 'react';
import type { CallClick, CallForm, NewTimes } from '../../../shared/types.ts';
import * as actions from '../lib/actions.ts';
import { openUrl } from '../lib/mac.ts';
import { dayTag, hhmm, stamp, ymdLabel } from '../lib/time.ts';
import { IconCheck } from './Icons.tsx';
import { SectionHead } from './ui.tsx';

const REST_MS = 700;

/** The words of the button that is a click for the autopilot: what the click leads to. */
export function formButton(form: CallForm): { text: string; label: string; undo: string } {
  return form.step === 'prepare'
    ? { text: 'Prepare the entry', label: `Prepare the entry for ${form.person}`, undo: `Undo: do not prepare the entry for ${form.person}` }
    : { text: 'Send the form', label: `Send the form for ${form.person}`, undo: `Undo: do not send the form for ${form.person}` };
}

/**
 * True for a moment after `what` has changed. What stands under the mouse then is new: the second half
 * of a double click, or a click meant for what stood there before, is not for it.
 */
export function useRest(what: string): boolean {
  const [settled, setSettled] = useState(what);
  useEffect(() => {
    if (settled === what) return;
    const timer = window.setTimeout(() => setSettled(what), REST_MS);
    return () => window.clearTimeout(timer);
  }, [what, settled]);
  return settled !== what;
}

/** The mark of a row. */
export const rowMark = (form: CallForm): string => `${form.no}-${form.date}`;

/** The mark of a button, for the keyboard to find it again. Undo has the mark of the click it takes back. */
const clickMark = (form: CallForm, kind: CallClick): string => `${rowMark(form)}-${kind}`;

/**
 * The button that was pressed is gone after a click, and the keyboard with it. It goes on from that click's Undo as soon as
 * that can be pressed, or from the same button when the click did not count or was taken back. Never from the other
 * button: the next press would say the opposite. Somebody who has moved on meanwhile is left alone.
 */
function keepPlace(form: CallForm, kind: CallClick): void {
  window.setTimeout(() => {
    const at = document.activeElement;
    if (at !== null && at !== document.body) return;
    document.querySelector<HTMLButtonElement>(`[data-click="${clickMark(form, kind)}"]:not(:disabled)`)?.focus();
  }, REST_MS + 150);
}

/** Sends one click, and is busy until the answer is there. */
function useClick(form: CallForm): [boolean, (kind: CallClick, send: boolean) => Promise<void>] {
  const [busy, setBusy] = useState(false);
  return [
    busy,
    async (kind, send) => {
      setBusy(true);
      await actions.callClick(form, kind, send);
      setBusy(false);
      keepPlace(form, kind);
    },
  ];
}

/** What "Didn't come" leads to, for the button's tooltip. */
const MISSED_TITLE: Record<NewTimes, string> = {
  autopilot: 'The autopilot sends them new times.',
  founder: 'The autopilot logs it. The chat with them is yours, so a new time comes from you.',
  nobody: 'The autopilot logs it. It writes nothing to them: they are marked “do not contact”.',
};

/** "Didn't come": the autopilot logs that the call did not happen, and sends new times unless the founder keeps the chat with the person or nobody may write to them. */
export function MissedButton({ form, className = 'btn', disabled = false }: { form: CallForm; className?: string; disabled?: boolean }) {
  const [busy, act] = useClick(form);
  return (
    <button
      type="button"
      className={className}
      data-click={clickMark(form, 'missed')}
      aria-label={`${form.person} didn’t come`}
      title={MISSED_TITLE[form.newTimes]}
      disabled={busy || disabled}
      onClick={() => void act('missed', true)}
    >
      Didn’t come
    </button>
  );
}

/** The buttons, Undo, the way to the portal, or how far it got. `offers`: the buttons to show here, if not all the row has. */
export function FormStep({ form, offers = form.offers, primary = false }: { form: CallForm; offers?: CallClick[]; primary?: boolean }) {
  const [busy, act] = useClick(form);
  const words = formButton(form);
  const resting = useRest(`${form.state} ${offers.join(' ')}`);
  if (form.state === 'ready') {
    return (
      <>
        {offers.includes('form') && (
          <button
            type="button"
            className={primary ? 'btn btn-sm btn-primary' : 'btn btn-sm'}
            data-click={clickMark(form, 'form')}
            aria-label={words.label}
            disabled={busy || resting}
            onClick={() => void act('form', true)}
          >
            {words.text}
          </button>
        )}
        {offers.includes('missed') && <MissedButton form={form} className="btn btn-sm btn-quiet" disabled={busy || resting} />}
      </>
    );
  }
  // The founder's turn: nothing here is a click for the autopilot.
  if (form.state === 'yours') {
    return (
      <button type="button" className={primary ? 'btn btn-sm btn-primary' : 'btn btn-sm'} disabled={resting} aria-label={`Open the portal to submit the interview with ${form.person}`} onClick={() => openUrl(form.portalUrl)}>
        Open portal
      </button>
    );
  }
  if (form.state === 'asked') {
    const kind = form.clicked ?? 'form';
    return (
      <button
        type="button"
        className="text-btn"
        data-click={clickMark(form, kind)}
        aria-label={kind === 'missed' ? `Undo: do not say that ${form.person} didn’t come` : words.undo}
        aria-describedby={`row-${rowMark(form)}`}
        disabled={busy || resting}
        onClick={() => void act(kind, false)}
      >
        Undo
      </button>
    );
  }
  if (form.state === 'working') return <span className="tag">under way</span>;
  return (
    <span className="form-sent">
      <IconCheck />
      Sent
    </span>
  );
}

/** What the row says under the name. */
export function formDetail(form: CallForm, now: number): string {
  const asked = form.state === 'asked' && form.askedAt ? `Asked ${stamp(form.askedAt, now)}.` : '';
  const line = [form.clicked === 'missed' ? 'Didn’t come.' : asked, form.line].filter(Boolean).join(' ');
  return line || form.organisation;
}

/** The newest row whose form or entry a click asks for: the call the founder comes from. */
export const newestToSend = (forms: CallForm[]): CallForm | undefined => forms.find((f) => f.offers.includes('form'));

/** The same, or a draft that waits for Submit when that is newer. Its button is the filled one. */
export const newestToDo = (forms: CallForm[]): CallForm | undefined => forms.find((f) => f.offers.includes('form') || f.state === 'yours');

/**
 * Shown only when a call has started: before that there is nothing to say about it.
 * `top`: the row whose "Didn't come" stands on the card at the top. It is not repeated here.
 */
export function AfterCall({ forms, top, now }: { forms: CallForm[]; top: CallForm | null; now: number }) {
  const rows = forms
    .map((form) => ({ form, offers: form === top ? form.offers.filter((o) => o !== 'missed') : form.offers }))
    .filter(({ form, offers }) => form.state !== 'ready' || offers.length > 0);
  if (rows.length === 0) return null;
  const newest = newestToDo(forms);
  const sendable = rows.filter(({ offers }) => offers.includes('form'));
  const missable = rows.filter(({ offers }) => offers.includes('missed'));
  const says = [
    sendable.length > 0 &&
      (sendable.some(({ form }) => form.step === 'prepare')
        ? 'Click once the call is over. The autopilot writes your notes and fills the draft in the portal. It does not submit: you read the draft and press Submit. Without a click it does this later by itself.'
        : 'Click once the call is over. The autopilot sends the form: the interview goes into the portal if it is not there yet, and the confirmation form is emailed. Without a click it does this later by itself.'),
    missable.length > 0 && (missable.some(({ form }) => form.newTimes === 'autopilot') ? '“Didn’t come” sends them new times.' : '“Didn’t come” logs that they were not there.'),
  ].filter(Boolean);
  // One line in every case: without it the row would move up from under the mouse on a click.
  const help = says.join(' ') || (rows.some(({ form }) => form.state === 'asked') ? 'You can undo it until the autopilot’s next run starts.' : '');
  return (
    <section aria-labelledby="after-h" className="section">
      <SectionHead id="after-h" title={rows.length === 1 ? 'After your call' : 'After your calls'} />
      {help && <p className="quiet-line section-sub">{help}</p>}
      <ul className="rows">
        {rows.map(({ form: f, offers }) => (
          <li key={`${f.no} ${f.date} ${f.who}`} className="need">
            <div className="time-col">
              {f.start ? (
                <>
                  {dayTag(f.start, now) && <span className="time-day">{dayTag(f.start, now)}</span>}
                  <span className="time">{hhmm(f.start)}</span>
                </>
              ) : (
                <span className="time-day">{ymdLabel(f.date)}</span>
              )}
            </div>
            <div className="need-body">
              <span className="need-text is-open">
                <span className="need-title">{f.person}</span>
                <span className="need-detail" id={`row-${rowMark(f)}`}>
                  {formDetail(f, now)}
                </span>
              </span>
            </div>
            <div className="need-actions is-step">
              <FormStep form={f} offers={offers} primary={f === newest} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
