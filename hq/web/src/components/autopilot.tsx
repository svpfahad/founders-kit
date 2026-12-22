/* The autopilot in words, and the Pause control used in page headers. */
import { useCallback, useRef, useState } from 'react';
import type { AutopilotSummary } from '../../../shared/types.ts';
import * as actions from '../lib/actions.ts';
import { apDot, apRed, apState, autopilotNote, pauseChoices } from '../lib/autopilot.ts';
import { HomeLink } from './homeLink.tsx';
import { IconChevron } from './Icons.tsx';
import { useDismiss } from './ui.tsx';

export { apState, autopilotNote, pausedUntil, type ApState } from '../lib/autopilot.ts';

/** What paused it when the founder did not, in one quiet line. What is wrong with a pause stands in "Needs you" and in the state itself. */
export function PausedBy({ a }: { a: AutopilotSummary | null | undefined }) {
  return a?.notice && !a.notice.alert ? (
    <p className="ap-by" role="status">
      {a.notice.text}
    </p>
  ) : null;
}

/** Header control: the state in words, then Pause (with its three choices) or Resume. */
export function AutopilotControl({ a, now }: { a: AutopilotSummary; now: number }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);
  const st = apState(a);
  const canSteer = a.controllable && a.enabled;

  const run = async (fn: () => Promise<boolean>) => {
    setOpen(false);
    setBusy(true);
    await fn();
    setBusy(false);
  };

  return (
    <div className="ap-control" ref={ref}>
      <span className={apRed(st) ? 'ap-word is-red' : 'ap-word'} role="status">
        <span aria-hidden="true" className={apDot(st)} />
        Autopilot <span className="ap-note">{autopilotNote(a, now)}</span>
      </span>
      {canSteer &&
        (a.paused && a.startFirst ? (
          <span className="quiet-line">
            First steps on <HomeLink />
          </span>
        ) : a.paused ? (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => run(actions.resume)}>
            Resume
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-sm" aria-haspopup="menu" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
              Pause
              <IconChevron />
            </button>
            {open && (
              <div className="menu" role="menu" aria-label="Pause the autopilot">
                {pauseChoices(now).map((c, i) => (
                  <button key={c.mode} type="button" role="menuitem" className="menu-item" autoFocus={i === 0} onClick={() => run(() => actions.pause(c.mode))}>
                    {c.label}
                  </button>
                ))}
              </div>
            )}
          </>
        ))}
    </div>
  );
}
