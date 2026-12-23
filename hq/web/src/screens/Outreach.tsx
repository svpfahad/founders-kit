import { useState } from 'react';
import type { AutopilotSummary, Call, ChannelRow, DoFirstItem, OutreachData, PauseMode, RawNote, RuleItem, RunEntry } from '../../../shared/types.ts';
import { PausedBy } from '../components/autopilot.tsx';
import { HomeLink } from '../components/homeLink.tsx';
import { BriefButton, CalendarTag, calendarTag, howToJoin } from '../components/calls.tsx';
import { IconCaution, IconCheck, IconChevron } from '../components/Icons.tsx';
import { NeedsList } from '../components/needs.tsx';
import { Updates } from '../components/updates.tsx';
import { LoadError, Loading, PageHeader, SectionHead, ShowAll, StaleNote, Switch } from '../components/ui.tsx';
import * as actions from '../lib/actions.ts';
import { apRed, apSteer, apState, pauseChoices, pauseNote, stateSentence } from '../lib/autopilot.ts';
import { href } from '../lib/route.ts';
import { useOutreach } from '../lib/store.ts';
import { useClaudeMessage } from '../setup/Checklist.tsx';
import { Before } from '../setup/parts.tsx';
import { LINKEDIN_FIRST, WHATSAPP_FIRST } from '../setup/steps.tsx';
import { useSetup } from '../setup/store.ts';
import { dayTag, hhmm, num, stamp, useNow } from '../lib/time.ts';

export function Outreach() {
  const { data, error, reload } = useOutreach();
  const now = useNow();
  const iv = data?.interviews;
  const sub = iv ? `${num(iv.submitted)} of ${num(iv.target)} interviews submitted` : '';
  return (
    <div className="page is-narrow">
      {/* The autopilot block below is the control on this screen, so the header does not repeat it. */}
      <PageHeader title="Outreach" sub={sub} />
      {!data && error && <LoadError message={error} onRetry={reload} />}
      {!data && !error && <Loading what="Outreach" />}
      {data && error && <StaleNote message={error} onRetry={reload} />}
      {data && <OutreachBody data={data} now={now} />}
    </div>
  );
}

function OutreachBody({ data, now }: { data: OutreachData; now: number }) {
  return (
    <>
      <AutopilotBlock a={data.autopilot} now={now} />
      <Channels rows={data.channels} a={data.autopilot} />
      <section aria-labelledby="asks-h" className="section">
        <SectionHead id="asks-h" title="The autopilot needs from you" count={data.asks.length ? num(data.asks.length) : ''} red />
        {data.feed.source === 'notes' && data.feed.problem && <p className="quiet-line">{data.feed.problem}</p>}
        <NeedsList needs={data.asks} now={now} id="asks-list" empty="Nothing. The autopilot has what it needs." />
      </section>
      <NoteBox data={data} now={now} />
      <Updates updates={data.updates} fresh={data.updatesNew} now={now} id="o-updates" />
      <Booked calls={data.calls} now={now} />
      <DoFirst items={data.doFirst} />
      <Runs data={data} now={now} />
      <Rules rules={data.rules} />
      <OwnNotes notes={data.notes} now={now} />
    </>
  );
}

/* ------------------------------------------------------------------ */

function AutopilotBlock({ a, now }: { a: AutopilotSummary; now: number }) {
  const [busy, setBusy] = useState(false);
  const st = apState(a);
  const steer = apSteer(a);
  const known = st !== 'none' && st !== 'unread';
  const run = async (fn: () => Promise<boolean>) => {
    setBusy(true);
    await fn();
    setBusy(false);
  };
  const missed = a.today ? Math.max(0, a.today.due - a.today.ran) : 0;
  const asked = pauseNote(a);

  return (
    <section aria-labelledby="ap-h" className="hero ap-block">
      <div className="ap-text">
        <h2 id="ap-h" className={apRed(st) ? 'ap-sentence is-red' : 'ap-sentence'}>
          {stateSentence(a, now)}
        </h2>
        <PausedBy a={a} />
        {asked && <p className="ap-line">{asked}</p>}
        {steer === 'first-steps' && (
          <p className="ap-line">
            Finish the first steps on <HomeLink />.
          </p>
        )}
        {steer === 'why' && (
          <p className="ap-line">
            <a href={href('health')}>Health</a> says why.
          </p>
        )}
        {known && a.lastRunText && (
          <p className="ap-line ap-last">
            Last run{a.lastRunAt ? ` ${stamp(a.lastRunAt, now)}` : ''}: {a.lastRunText}
          </p>
        )}
        {known && (
          <p className="ap-line is-quiet">
            {[a.timetable, a.today && a.today.due > 0 ? `${num(a.today.ran)} of ${num(a.today.due)} runs started today` : ''].filter(Boolean).join(' · ')}
            {missed > 0 && ' (a run does not start while the Mac sleeps or the Claude app is closed)'}
          </p>
        )}
      </div>
      <div className="ap-actions">
        {steer === 'first-steps' || steer === 'why' || steer === 'nothing' || steer === 'instructions-unread' ? null : steer === 'step-missing' ? (
          <StepMissing />
        ) : steer === 'resume' ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(actions.resume)}>
            Resume now
          </button>
        ) : (
          <div role="group" aria-labelledby="pause-label" className="pause-group">
            <span id="pause-label" className="label">
              Pause
            </span>
            <div className="btn-row">
              {pauseChoices(now).map((c) => (
                <button key={c.mode} type="button" className="btn btn-sm" disabled={busy} onClick={() => run(() => actions.pause(c.mode as PauseMode))}>
                  {c.label.replace('For 1 hour', '1 hour')}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/** The task works without HQ's step. The "Refresh" message is how Claude adds it. */
function StepMissing() {
  const refresh = useSetup().data?.messages.refresh ?? '';
  const message = useClaudeMessage(refresh);
  return (
    <>
      {refresh && (
        <>
          <p className="ap-line is-quiet">To update its instructions, send Claude this message.</p>
          {message.button}
          {message.steps}
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */

/** Switches whose service forbids automation: said before they are turned on. */
const ASK_FIRST = {
  linkedin: { text: LINKEDIN_FIRST, yes: 'Turn LinkedIn on' },
  whatsapp: { text: WHATSAPP_FIRST, yes: 'Turn WhatsApp on' },
} as const;

function Channels({ rows, a }: { rows: ChannelRow[]; a: AutopilotSummary }) {
  const [asking, setAsking] = useState<keyof typeof ASK_FIRST | null>(null);
  return (
    <section aria-labelledby="ch-h" className="section">
      <SectionHead id="ch-h" title="Channels">
        {!a.task && <span className="quiet-line">A switch applies at the next run{a.nextRunAt ? `, ${hhmm(a.nextRunAt)}` : ''}</span>}
      </SectionHead>
      {rows.length === 0 ? (
        <p className="empty">No channels are set up.</p>
      ) : (
        <div className="table-wrap">
          <table className="table channels">
            <thead>
              <tr>
                <th scope="col">Channel</th>
                <th scope="col">Sending</th>
                <th scope="col" className="num">
                  Sent
                </th>
                <th scope="col" className="num">
                  Answered
                </th>
                <th scope="col" className="num">
                  Bounced
                </th>
                <th scope="col" className="num">
                  In queue
                </th>
                <th scope="col">Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row" className="ch-name">
                    {r.label}
                  </th>
                  <td className="ch-switch">
                    <span className="switch-cell">
                      <Switch on={r.sending.on} label={`${r.label} sending`} disabled={!a.controllable} onChange={(on) => (on && (r.id === 'linkedin' || r.id === 'whatsapp') ? setAsking(r.id) : void actions.setChannel(r.id, on))} />
                      {r.sending.pending && <span className="pending">at next run</span>}
                    </span>
                  </td>
                  <td className="num">{num(r.sent)}</td>
                  <td className="num">{num(r.answered)}</td>
                  <td className={r.bounced > 0 ? 'num' : 'num is-zero'}>{num(r.bounced)}</td>
                  <td className="num">{num(r.queued)}</td>
                  <td className="ch-note">
                    {r.note ? (
                      r.warn ? (
                        <span className="caution">
                          <IconCaution />
                          <span>{r.note}</span>
                        </span>
                      ) : (
                        <span className="ch-note-text">{r.note}</span>
                      )
                    ) : (
                      <span className="ch-note-text">–</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {asking && (
        <Before
          key={asking}
          text={ASK_FIRST[asking].text}
          no="Leave it off"
          yes={ASK_FIRST[asking].yes}
          onNo={() => setAsking(null)}
          onYes={() => {
            setAsking(null);
            void actions.setChannel(asking, true);
          }}
        />
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */

function NoteBox({ data, now }: { data: OutreachData; now: number }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const next = data.autopilot.nextRunAt;
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    const ok = await actions.sendNote(text.trim());
    setBusy(false);
    if (ok) setText('');
  };
  return (
    <section aria-labelledby="note-h" className="section">
      <SectionHead id="note-h" title="Tell the autopilot" />
      <label htmlFor="note" className="label">
        It reads your note at its next run{next ? `, ${hhmm(next)}` : ''}.
      </label>
      <div className="note-box">
        <textarea
          id="note"
          className="textarea"
          rows={3}
          value={text}
          placeholder="For example: skip Northshore Greenhouses, Luis already said yes"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="note-foot">
          <span className="quiet-line">⌘↵ sends</span>
          <button type="button" className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => void send()}>
            Send note
          </button>
        </div>
      </div>
      {data.pendingNotes.length > 0 && (
        <ul className="rows pending-notes">
          {data.pendingNotes.map((n) => (
            <li key={n.id} className="pending-note">
              <p className="pending-text">{n.text}</p>
              <p className="quiet-line">Sent {stamp(n.sentAt, now)}, waiting for the next run</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */

function Booked({ calls, now }: { calls: Call[]; now: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? calls : calls.slice(0, 6);
  return (
    <section aria-labelledby="book-h" className="section">
      <SectionHead id="book-h" title="Booked calls" count={calls.length ? num(calls.length) : ''} />
      {calls.length === 0 ? (
        <p className="empty">No calls are booked yet.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table booked" id="booked-table">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Who</th>
                  <th scope="col">How</th>
                  <th scope="col">Brief</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => {
                  const tag = calendarTag(c);
                  return (
                    <tr key={c.id} className={c.status === 'past' ? 'is-past' : undefined}>
                      <td className="b-when">
                        {c.start ? `${dayTag(c.start, now) || 'Today'} ${hhmm(c.start)}` : 'No time yet'}
                        {c.status === 'past' && <span className="b-held">{c.missed ? ' · didn’t come' : ' · held'}</span>}
                      </td>
                      <th scope="row" className="b-who">
                        <span className="b-person">{c.person}</span>
                        <span className="b-org">{c.organisation}</span>
                        {(tag || c.tentative || c.recordingNote) && (
                          <span className="b-tags">
                            <CalendarTag call={c} />
                            {c.tentative && <span className="tag is-warn">not confirmed</span>}
                            {c.recordingNote && (
                              <span className={c.recordingFlag === 'ask' ? 'tag is-warn' : 'tag'} title={c.recordingNote}>
                                {c.recordingFlag === 'ask' ? 'check recording' : 'no recording'}
                              </span>
                            )}
                          </span>
                        )}
                      </th>
                      <td className="b-how">{howToJoin(c)}</td>
                      <td className="b-brief">
                        {(c.status === 'past' || c.source === 'calendar') && !c.briefId ? <span className="quiet-line">–</span> : <BriefButton call={c} className="btn btn-sm" />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ShowAll total={calls.length} shown={6} open={all} onToggle={() => setAll(!all)} controls="booked-table" />
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */

function DoFirst({ items }: { items: DoFirstItem[] }) {
  // What is still to do comes first. What is done stays out of the way until the founder asks for it.
  const [showDone, setShowDone] = useState(false);
  const open = items.filter((d) => !d.done);
  const done = items.filter((d) => d.done);
  const shown = showDone ? [...open, ...done] : open;
  return (
    <section aria-labelledby="df-h" className="section">
      <SectionHead id="df-h" title="Do first" />
      <p className="quiet-line section-sub">What the autopilot does before anything else at its next run.</p>
      {items.length === 0 ? (
        <p className="empty">Nothing on its list.</p>
      ) : (
        <>
          {open.length === 0 && <p className="empty">Everything on its list is done.</p>}
          {shown.length > 0 && (
            <ul className="checklist" id="do-first-list">
              {shown.map((d) => (
                <li key={d.id} className={d.done ? 'is-done' : undefined}>
                  <span aria-hidden="true" className="check-box">
                    {d.done && <IconCheck />}
                  </span>
                  <span className="sr-only">{d.done ? 'Done:' : 'To do:'}</span>
                  <span>{d.text}</span>
                </li>
              ))}
            </ul>
          )}
          {done.length > 0 && (
            <button
              type="button"
              className="show-all"
              aria-expanded={showDone}
              aria-controls={shown.length > 0 ? 'do-first-list' : undefined}
              onClick={() => setShowDone(!showDone)}
            >
              {showDone ? 'Hide done' : `Show ${done.length.toLocaleString('en-US')} done`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */

const FLAG_WORD = { booked: 'Booked a call', 'needs-you': 'Needs you', none: '' } as const;

function Runs({ data, now }: { data: OutreachData; now: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? data.runs.slice(0, 40) : data.runs.slice(0, 5);
  return (
    <section aria-labelledby="runs-h" className="section">
      <SectionHead id="runs-h" title="Run log" count={data.runCount ? `${num(data.runCount)} runs in all` : ''} />
      {data.runs.length === 0 ? (
        <p className="empty">No runs yet.</p>
      ) : (
        <>
          <ul className="rows" id="runs-list">
            {shown.map((r) => (
              <RunRow key={r.id} run={r} now={now} />
            ))}
          </ul>
          <ShowAll total={data.runs.length} shown={5} open={all} onToggle={() => setAll(!all)} controls="runs-list" />
        </>
      )}
    </section>
  );
}

function RunRow({ run, now }: { run: RunEntry; now: number }) {
  const [open, setOpen] = useState(false);
  const can = run.details.length > 0;
  const body = (
    <>
      <span className="time-col">
        {dayTag(run.at, now) && <span className="time-day">{dayTag(run.at, now)}</span>}
        <span className="time">{hhmm(run.at)}</span>
      </span>
      <span className="run-text">
        {run.text}
        {FLAG_WORD[run.flag] && <span className={run.flag === 'needs-you' ? 'run-flag is-red' : 'run-flag'}> · {FLAG_WORD[run.flag]}</span>}
      </span>
      {can && <IconChevron className={open ? 'chev is-open' : 'chev'} />}
    </>
  );
  return (
    <li>
      {can ? (
        <button type="button" className="run-entry" aria-expanded={open} onClick={() => setOpen(!open)}>
          {body}
        </button>
      ) : (
        <div className="run-entry">{body}</div>
      )}
      {open && (
        <ul className="run-details">
          {run.details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ */

function Rules({ rules }: { rules: RuleItem[] }) {
  return (
    <section aria-labelledby="rules-h" className="section">
      <details className="disclosure">
        <summary>
          <h2 id="rules-h" className="h2">
            Rules it follows
          </h2>
          <span className="count">{rules.length ? num(rules.length) : ''}</span>
          <IconChevron className="chev" />
        </summary>
        {rules.length === 0 ? (
          <p className="empty">No standing rules yet.</p>
        ) : (
          <ul className="rows rules">
            {rules.map((r) => (
              <li key={r.id} className="rule">
                <p className="rule-title">{r.title}</p>
                {r.text && <p className="rule-text">{r.text}</p>}
                {r.when && <p className="quiet-line">Since {r.when}</p>}
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
  );
}

function OwnNotes({ notes, now }: { notes: RawNote[]; now: number }) {
  return (
    <section aria-labelledby="own-h" className="section">
      <details className="disclosure">
        <summary>
          <h2 id="own-h" className="h2">
            The autopilot’s own notes
          </h2>
          <span className="count">{notes.length ? num(notes.length) : ''}</span>
          <IconChevron className="chev" />
        </summary>
        <p className="quiet-line section-sub">Its “Waiting on the founder” list, as written. Needs you and Updates come from this when its short list is missing.</p>
        {notes.length === 0 ? (
          <p className="empty">No notes.</p>
        ) : (
          <ul className="raw-notes">
            {notes.map((n) => (
              <li key={n.id}>
                {n.at && <span className="quiet-line">{stamp(n.at, now)}</span>}
                <p className="raw-text">{n.text}</p>
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
  );
}
