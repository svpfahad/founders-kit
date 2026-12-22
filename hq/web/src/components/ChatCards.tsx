/* The two cards that wait for the founder in a chat: Allow or Deny, and a question with answers to pick. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ChatDetail, PendingApproval, PendingQuestion } from '../../../shared/types.ts';
import { chat as chatActions } from '../lib/actions.ts';
import { hhmm, num } from '../lib/time.ts';
import { visible } from '../lib/text.ts';

type Put = (d: ChatDetail | null) => void;

/** A card that has only just come under the pointer takes no yes: a second click may be meant for what was there before. */
const SETTLE_MS = 600;

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
const tone = (sign: string) => (sign === '+' ? 'diff-add' : sign === '-' ? 'diff-del' : 'diff-ctx');

/** Give it `key={a.id}`: a new request is a new card, so nothing pressed or focused on the last one carries over. */
export function ApprovalCard({ a, chatId, disabled, put }: { a: PendingApproval; chatId: string; disabled: boolean; put: Put }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const boxId = useId();
  const root = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const rowTop = useRef<number | null>(null);
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = performance.now();
  }, []);

  const decide = async (decision: 'allow' | 'deny' | 'always') => {
    if (busy || (decision !== 'deny' && performance.now() - shownAt.current < SETTLE_MS)) return;
    setBusy(true);
    const d = await chatActions.approve(chatId, a.id, decision);
    setBusy(false);
    put(d);
  };

  // The text opens above the buttons, and the conversation moves by as much: Allow and Deny stay
  // on the same spot of the screen, and the text is always in view.
  const toggle = () => {
    rowTop.current = row.current?.getBoundingClientRect().top ?? null;
    setOpen(!open);
  };
  useLayoutEffect(() => {
    const before = rowTop.current;
    rowTop.current = null;
    const el = row.current;
    const card = root.current;
    const scroller = el?.closest('.chat-messages');
    if (before == null || !el || !card || !scroller) return;
    const off = () => el.getBoundingClientRect().top - before;
    card.style.marginBottom = '';
    scroller.scrollTop += off();
    // A short conversation has nothing to scroll yet: the empty space under the card stays under it.
    const rest = off();
    if (open && rest > 1) {
      card.style.marginBottom = `${Math.ceil(rest)}px`;
      scroller.scrollTop += rest;
    }
  }, [open]);

  const preview = a.preview.slice(0, 8);
  // A preview line that was cut short leaves something out too.
  const clipped = preview.some((l) => l.text.endsWith('…'));
  const more = a.full !== '' && (a.hiddenLines > 0 || a.fullCut || clipped);
  const whole = more && open;
  const signed = preview.some((l) => l.sign !== ' ');
  // A command is its own target. Once is enough.
  const repeats = !signed && flat(a.full).startsWith(flat(a.target).replace(/…$/, ''));

  return (
    <div role="group" aria-label="Approval needed" className="card-approval" data-card="" ref={root}>
      <p className="card-kicker">
        <span aria-hidden="true" className="state-dot is-red" />
        Waiting for you · asked {hhmm(a.askedAt)}
      </p>
      <p className="card-title">{visible(a.title)}</p>
      {a.target && !repeats && <p className="card-target mono">{visible(a.target)}</p>}
      {a.summary && <p className="card-text">{visible(a.summary)}</p>}
      {preview.length > 0 && !whole && (
        <div className="diff mono" role="region" aria-label="What will change" tabIndex={0}>
          {preview.map((l, i) => (
            <div key={i} className={tone(l.sign)}>
              {l.sign === ' ' ? visible(l.text) : `${l.sign} ${visible(l.text)}`}
            </div>
          ))}
        </div>
      )}
      {whole && (
        <pre id={boxId} className="card-full mono" role="region" aria-label="The whole request" tabIndex={0}>
          {signed
            ? visible(a.full).split('\n').map((line, i) => (
                <span key={i} className={tone(line.charAt(0))}>
                  {`${line}\n`}
                </span>
              ))
            : visible(a.full)}
        </pre>
      )}
      {a.fullCut && <p className="card-warn">This request is longer than HQ can show. Allow covers all of it, also the part that is not shown.</p>}
      {more && (
        <p className="card-more">
          <span>
            {whole
              ? a.fullCut
                ? 'This is the text HQ has.'
                : 'This is all of it.'
              : a.hiddenLines > 0
                ? `The preview leaves out ${num(a.hiddenLines)} ${a.hiddenLines === 1 ? 'line' : 'lines'}.`
                : 'The preview leaves out part of this.'}
          </span>
          <button type="button" className="text-btn" aria-expanded={open} aria-controls={open ? boxId : undefined} onClick={toggle}>
            {open ? 'Show less' : a.fullCut ? 'Show the text HQ has' : 'Show all of it'}
          </button>
        </p>
      )}
      <div className="btn-row" ref={row}>
        <button type="button" className="btn btn-primary" disabled={busy || disabled} onClick={() => void decide('allow')}>
          Allow
        </button>
        <button type="button" className="btn" disabled={busy || disabled} onClick={() => void decide('deny')}>
          Deny
        </button>
        {a.alwaysLabel && (
          <button type="button" className="text-btn always" disabled={busy || disabled} onClick={() => void decide('always')}>
            {a.alwaysLabel}
          </button>
        )}
      </div>
      <p className="quiet-line">Nothing changes until you choose.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */

/**
 * Give it `key={q.id}`: each question starts empty. `focus`: the question before this one
 * was just answered from the keyboard, so the next one is where the founder goes on.
 */
export function QuestionCard(props: { q: PendingQuestion; chatId: string; disabled: boolean; primary: boolean; focus: boolean; onAnswer: () => void; put: Put }) {
  const { q, chatId, disabled, primary, focus, onAnswer, put } = props;
  const [picked, setPicked] = useState<number[]>([]);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const words = useRef<HTMLSpanElement>(null);
  const name = useId();
  useEffect(() => {
    // Never away from something that is being typed in.
    if (focus && document.activeElement === document.body) words.current?.focus({ preventScroll: true });
    // `focus` is read once, when the card appears.
  }, []);

  const toggle = (i: number) => {
    if (q.multi) setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i].sort((a, b) => a - b)));
    else setPicked([i]);
  };
  const ready = picked.length > 0 || other.trim().length > 0;
  return (
    <form
      className="card-question"
      data-card=""
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready || busy || disabled) return;
        onAnswer();
        setBusy(true);
        const labels = picked.map((i) => q.options[i]?.label ?? '').filter(Boolean);
        const d = await chatActions.answer(chatId, q.id, labels, other.trim());
        setBusy(false);
        put(d);
      }}
    >
      <fieldset className="q-fieldset" disabled={busy || disabled}>
        <legend className="q-legend">
          <span className="card-kicker">
            <span aria-hidden="true" className="state-dot is-red" />
            <span>
              Claude asks{q.total > 1 ? ` · ${q.index} of ${q.total}` : ''} · {hhmm(q.askedAt)}
              {q.options.length > 0 && (q.multi ? ' · pick any' : ' · pick one')}
            </span>
          </span>
          <span className="card-title" dir="auto" ref={words} tabIndex={-1}>
            {q.question}
          </span>
        </legend>
        {q.options.length > 0 && (
          <div className="q-options">
            {q.options.map((o, i) => (
              <label key={i} className="q-option">
                <input type={q.multi ? 'checkbox' : 'radio'} name={name} checked={picked.includes(i)} onChange={() => toggle(i)} />
                <span className="q-option-text">
                  <span className="q-option-label" dir="auto">
                    {o.label}
                  </span>
                  {o.description && (
                    <span className="q-option-sub" dir="auto">
                      {o.description}
                    </span>
                  )}
                </span>
              </label>
            ))}
          </div>
        )}
        <label className="label" htmlFor={`${name}-other`}>
          {q.options.length > 0 ? 'Other' : 'Your answer'}
        </label>
        <input id={`${name}-other`} className="input" type="text" dir="auto" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Write your own answer" />
        <div>
          <button type="submit" className={primary ? 'btn btn-primary' : 'btn'} disabled={!ready}>
            Send answer
          </button>
        </div>
      </fieldset>
    </form>
  );
}

/** "Claude needs you: …", for a screen reader and for the button that leads to the card. */
export function cardWords(d: ChatDetail): string {
  if (d.approval) return `Claude needs you: ${d.approval.title}. Allow or Deny.`;
  if (d.question) {
    const of = d.question.total > 1 ? `, question ${d.question.index} of ${d.question.total}` : '';
    return `Claude asks${of}: ${d.question.question.slice(0, 200)}`;
  }
  return '';
}
