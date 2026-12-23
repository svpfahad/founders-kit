import { useState } from 'react';
import type { Badge } from '../../../shared/types.ts';
import { apState, autopilotNote } from '../components/autopilot.tsx';
import { FormStep, newestToDo, rowMark } from '../components/forms.tsx';
import { LoadError, Loading } from '../components/ui.tsx';
import * as actions from '../lib/actions.ts';
import { apDot, apRed } from '../lib/autopilot.ts';
import { isCallLink, openUrl, showMain } from '../lib/mac.ts';
import { useBadge } from '../lib/store.ts';
import { countdown, dayTag, hhmm, minutesUntil, num, useNow } from '../lib/time.ts';
import { SHORTCUT_KEYS } from './Health.tsx';

export function MenuBar() {
  const { data, error, reload } = useBadge();
  const now = useNow(15_000);
  return (
    <div className="mb-page">
      {!data && error && <LoadError message={error} onRetry={reload} />}
      {!data && !error && <Loading what="HQ" />}
      {data && <Panel b={data} now={now} />}
    </div>
  );
}

function Panel({ b, now }: { b: Badge; now: number }) {
  const [busy, setBusy] = useState(false);
  const c = b.nextCall;
  const ap = b.autopilot;
  const st = apState(ap);
  const callNeed = c ? `call-${c.id}` : '';
  // The next call is shown above, so its row is left out of the list. Three rows at most.
  const rest = b.topNeeds.filter((n) => n.id !== callNeed);
  const top = rest.slice(0, 3);
  // The total, as in the sidebar.
  const count = b.needs;
  const more = count - top.length - (rest.length < b.topNeeds.length ? 1 : 0);
  // Only what a click changes. Home shows the rest.
  const forms = b.forms.filter((f) => f.state === 'ready' || f.state === 'asked' || f.state === 'yours').slice(0, 2);
  const keys = SHORTCUT_KEYS[b.settings.shortcut];
  const mins = c ? minutesUntil(c.start, now) : null;
  const when = c ? countdown(c.start, c.end, now) : '';
  const urgent = when === 'now' || (mins != null && mins > 0 && mins <= 15);
  // One click joins only Meet, Zoom, Teams, Jitsi or Webex. Any other link opens HQ, where its
  // button names the site it goes to.
  const link = c && c.join.kind === 'link' && isCallLink(c.join) ? c.join.url : null;

  return (
    <div className="mb-panel">
      <section className="mb-block" aria-labelledby="mb-next">
        <h2 id="mb-next" className="mb-head">
          Next up
        </h2>
        {c ? (
          <div className="mb-next">
            <span className="mb-when">
              {dayTag(c.start, now) && <span className="time-day">{dayTag(c.start, now)}</span>}
              <span className="mb-clock">{c.start ? hhmm(c.start) : '––:––'}</span>
              <span className={urgent ? 'mb-in is-red' : 'mb-in'}>{when}</span>
            </span>
            <span className="mini-text">
              <span className="mini-title">{c.person}</span>
              <span className="mini-sub">{c.organisation}</span>
            </span>
            {link ? (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => openUrl(link)}>
                Join
              </button>
            ) : (
              <button type="button" className="btn btn-sm" onClick={() => showMain('#/home')}>
                Open
              </button>
            )}
          </div>
        ) : (
          <p className="empty">No call booked.</p>
        )}
      </section>

      {forms.length > 0 && (
        <section className="mb-block" aria-labelledby="mb-after">
          <h2 id="mb-after" className="mb-head">
            After your call
          </h2>
          <ul className="mb-forms">
            {forms.map((f) => (
              <li key={`${f.no} ${f.date} ${f.who}`} className={f.offers.length > 1 ? 'mb-form is-two' : 'mb-form'}>
                <span className="mini-text">
                  <span className="mini-title">{f.person}</span>
                  <span className="mini-sub" id={`row-${rowMark(f)}`}>
                    {f.clicked === 'missed' ? 'Didn’t come' : f.state === 'asked' ? `Asked ${hhmm(f.askedAt)}` : f.state === 'yours' ? 'Read the draft, then press Submit' : f.organisation}
                  </span>
                </span>
                <span className="mb-form-step">
                  <FormStep form={f} primary={f === newestToDo(forms)} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mb-block" aria-labelledby="mb-needs-h">
        <div className="mb-head-row">
          <h2 id="mb-needs-h" className="mb-head">
            Needs you
          </h2>
          {count > 0 && <span className="count-badge">{num(count)}</span>}
          <button type="button" className="text-btn mb-open" onClick={() => showMain('#/home')}>
            Open HQ
          </button>
        </div>
        {top.length === 0 ? (
          <p className="empty">Nothing needs you.</p>
        ) : (
          <ul className="mb-needs">
            {top.map((n) => (
              <li key={n.id}>
                <button type="button" className="mb-need" onClick={() => showMain('#/home')}>
                  <span className="mb-need-time">{n.kind === 'engine' ? 'Now' : n.due ? hhmm(n.due) : ''}</span>
                  <span className="mb-need-title">{n.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {more > 0 && <p className="quiet-line mb-more">{num(more)} more in HQ</p>}
      </section>

      <section className="mb-block mb-ap" aria-label="Autopilot">
        <p className={apRed(st) || ap.notice?.alert ? 'side-line is-red' : 'side-line'}>
          <span aria-hidden="true" className={apDot(st)} />
          Autopilot · {autopilotNote(ap, now)}
        </p>
        {ap.notice && <p className="ap-by">{ap.notice.text}</p>}
        {ap.paused && ap.startFirst && (
          <button type="button" className="btn btn-sm" onClick={() => showMain('#/home')}>
            First steps on Home
          </button>
        )}
        {ap.controllable && ap.enabled && !(ap.paused && ap.startFirst) && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              if (ap.paused) await actions.resume();
              else await actions.pause('hour');
              setBusy(false);
            }}
          >
            {ap.paused ? 'Resume' : 'Pause 1 hour'}
          </button>
        )}
      </section>

      <footer className="mb-foot">
        {b.engine === 'running' ? (
          <span className="side-line">
            <span aria-hidden="true" className="state-dot is-on" />
            Engine running
          </span>
        ) : (
          <button type="button" className="side-line is-red mb-engine" onClick={() => showMain('#/health')}>
            <span aria-hidden="true" className="state-dot is-red" />
            {b.engine === 'late' ? 'Autopilot late' : 'Engine stopped'} · see why
          </button>
        )}
        {/* The panel is too narrow for both, and what is wrong comes first. */}
        {keys && b.engine === 'running' && (
          <span className="quiet-line">
            <kbd className="keycap">{keys}</kbd> opens HQ
          </span>
        )}
      </footer>
    </div>
  );
}
