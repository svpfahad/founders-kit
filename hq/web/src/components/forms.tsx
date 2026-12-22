/* "After your call": one click sends an interview's form, or prepares its entry. On Home, and in the menu-bar panel. */
import { useState } from 'react';
import type { CallForm } from '../../../shared/types.ts';
import * as actions from '../lib/actions.ts';
import { openUrl } from '../lib/mac.ts';
import { dayTag, hhmm, stamp, ymdLabel } from '../lib/time.ts';
import { IconCheck } from './Icons.tsx';
import { SectionHead } from './ui.tsx';

/** Undo comes where the button was, and the button where Undo was: the second half of a double click is not meant for it. */
const REST_MS = 700;

/** The words of the button that is a click for the autopilot: what the click leads to. */
export function formButton(form: CallForm): { text: string; label: string; undo: string } {
  return form.step === 'prepare'
    ? { text: 'Prepare the entry', label: `Prepare the entry for ${form.person}`, undo: `Undo: do not prepare the entry for ${form.person}` }
    : { text: 'Send the form', label: `Send the form for ${form.person}`, undo: `Undo: do not send the form for ${form.person}` };
}

/** The button, Undo, the way to the portal, or how far it got. */
export function FormStep({ form, primary = false }: { form: CallForm; primary?: boolean }) {
  const [busy, setBusy] = useState(false);
  const act = async (send: boolean) => {
    setBusy(true);
    await actions.callForm(form, send);
    await new Promise((done) => setTimeout(done, REST_MS));
    setBusy(false);
  };
  const words = formButton(form);
  if (form.state === 'ready') {
    return (
      <button type="button" className={primary ? 'btn btn-sm btn-primary' : 'btn btn-sm'} aria-label={words.label} disabled={busy} onClick={() => void act(true)}>
        {words.text}
      </button>
    );
  }
  // The founder's turn: nothing here is a click for the autopilot.
  if (form.state === 'yours') {
    return (
      <button type="button" className={primary ? 'btn btn-sm btn-primary' : 'btn btn-sm'} aria-label={`Open the portal to submit the interview with ${form.person}`} onClick={() => openUrl(form.portalUrl)}>
        Open portal
      </button>
    );
  }
  if (form.state === 'asked') {
    return (
      <button type="button" className="text-btn" aria-label={words.undo} disabled={busy} onClick={() => void act(false)}>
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
  const line = [asked, form.line].filter(Boolean).join(' ');
  return line || form.organisation;
}

/** Shown only when a call has started: before that there is nothing to do. */
export function AfterCall({ forms, now }: { forms: CallForm[]; now: number }) {
  if (forms.length === 0) return null;
  const ready = forms.filter((f) => f.state === 'ready');
  // The filled button is the newest call's: the one the founder comes from.
  const newest = forms.find((f) => f.state === 'ready' || f.state === 'yours');
  // One line in both cases: without it the row would move up from under the mouse on a click.
  const help =
    ready.length > 0
      ? ready.some((f) => f.step === 'prepare')
        ? 'Click once the call is over. The autopilot writes your notes and fills the draft in the portal. It does not submit: you read the draft and press Submit. Without a click it does this later by itself.'
        : 'Click once the call is over. The autopilot sends the form: the interview goes into the portal if it is not there yet, and the confirmation form is emailed. Without a click it does this later by itself.'
      : forms.some((f) => f.state === 'asked')
        ? 'You can undo it until the autopilot’s next run starts.'
        : '';
  return (
    <section aria-labelledby="after-h" className="section">
      <SectionHead id="after-h" title={forms.length === 1 ? 'After your call' : 'After your calls'} />
      {help && <p className="quiet-line section-sub">{help}</p>}
      <ul className="rows">
        {forms.map((f) => (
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
                <span className="need-detail">{formDetail(f, now)}</span>
              </span>
            </div>
            <div className="need-actions">
              <FormStep form={f} primary={f === newest} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
