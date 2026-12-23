import { useState } from 'react';
import type { CalendarStatus, Call, CallForm, DayEvent, HomeData, InterviewProgress, RunningItem } from '../../../shared/types.ts';
import { AutopilotControl, PausedBy } from '../components/autopilot.tsx';
import { BriefButton, CalendarTag, calendarTag, howToJoin, JoinButton } from '../components/calls.tsx';
import { AfterCall, MissedButton, useRest } from '../components/forms.tsx';
import { IconCaution } from '../components/Icons.tsx';
import { NeedsList } from '../components/needs.tsx';
import { Updates } from '../components/updates.tsx';
import { LoadError, Loading, PageHeader, RunDot, SectionHead, ShowAll, StaleNote, runWord } from '../components/ui.tsx';
import { IS_DEMO } from '../api.ts';
import { askCalendarAccess, inMacApp } from '../lib/mac.ts';
import { href } from '../lib/route.ts';
import { useHome } from '../lib/store.ts';
import { FirstSteps, useFirstSteps } from '../setup/Gate.tsx';
import { useSetup } from '../setup/store.ts';
import { SetupStrips } from '../setup/Strips.tsx';
import { countdown, dayTag, hhmm, longDate, minutesUntil, ms, num, stamp, useNow } from '../lib/time.ts';

export function Home() {
  const { data, error, reload } = useHome();
  const now = useNow(15_000);
  const setup = useSetup().data;
  const first = useFirstSteps();
  if (first) return <FirstSteps data={first} ap={data?.engine.autopilot ?? null} />;
  const iv = data?.interviews;
  const sub = iv ? `${num(iv.submitted)} of ${num(iv.target)} interviews submitted · ${daysLeft(iv.daysLeft)}` : '';

  return (
    <div className="page">
      <PageHeader title={longDate(now)} sub={sub}>
        {data && <AutopilotControl a={data.engine.autopilot} now={now} />}
      </PageHeader>
      {!data && error && <LoadError message={error} onRetry={reload} />}
      {!data && !error && <Loading what="today" />}
      {data && error && <StaleNote message={error} onRetry={reload} />}
      <PausedBy a={data?.engine.autopilot} />
      <SetupStrips data={setup} ap={data?.engine.autopilot ?? null} />
      {data && <HomeBody data={data} now={now} />}
    </div>
  );
}

function daysLeft(n: number): string {
  if (n <= 0) return 'due today';
  return n === 1 ? '1 day left' : `${num(n)} days left`;
}

function HomeBody({ data, now }: { data: HomeData; now: number }) {
  const nextId = data.nextUp ? `call-${data.nextUp.id}` : null;
  const needs = data.needs.filter((n) => n.id !== nextId);
  const later = data.nextUp ? data.calls.filter((c) => c.id !== data.nextUp?.id) : data.calls;
  // Once the call at the top has started, the founder can say there that nobody came.
  const started = data.forms.find((f) => f.callId === data.nextUp?.id && f.offers.includes('missed')) ?? null;
  return (
    <>
      <NextUp call={data.nextUp} started={started} today={data.today} now={now} />
      <div className="home-cols">
        <div className="col-main">
          <AfterCall forms={data.forms} top={started} now={now} />
          <section aria-labelledby="needs-h" className="section">
            {/* No count here: the sidebar and the menu bar carry the total, which also counts the call shown above. */}
            <SectionHead id="needs-h" title="Needs you" />
            {data.feed.source === 'notes' && data.feed.problem && <p className="quiet-line">{data.feed.problem}</p>}
            <NeedsList needs={needs} now={now} id="needs-list" empty="Nothing needs you." />
          </section>
          <Updates updates={data.updates} fresh={data.updatesNew} now={now} id="updates" />
        </div>
        <aside className="col-side" aria-label="Interviews and calendar">
          <Interviews iv={data.interviews} now={now} />
          <ComingUp calls={later.slice(0, 5)} now={now} />
          <Calendar events={data.today} status={data.calendar} now={now} />
          <Running items={data.running} now={now} />
        </aside>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Next up: the one raised surface                                     */
/* ------------------------------------------------------------------ */

function NextUp({ call, started, today, now }: { call: Call | null; started: CallForm | null; today: DayEvent[]; now: number }) {
  // After "Didn't come" the next call stands here at once. That button itself comes in some minutes after the start:
  // it is drawn on the left (.hero-missed), so that the other two keep their places.
  const resting = useRest(`${call?.id ?? ''} ${started ? 'missed' : ''}`);
  if (!call) {
    const next = today.find((e) => (ms(e.end ?? e.start) ?? 0) > now);
    return (
      <section aria-label="Next up" className="hero is-empty">
        <p className="hero-empty-title">No call booked</p>
        <p className="hero-empty-line">
          {next
            ? `Next on your calendar: ${next.title}, ${next.allDay ? dayTag(next.start, now) || 'today' : stamp(next.start, now)}.`
            : 'Nothing else on your calendar today or tomorrow.'}
        </p>
      </section>
    );
  }
  const mins = minutesUntil(call.start, now);
  const when = countdown(call.start, call.end, now);
  const urgent = when === 'now' || (mins != null && mins <= 15 && mins > 0);
  const tag = dayTag(call.start, now);
  const cautions = [call.recordingNote, call.checkJoin, call.calendarNote].filter((x): x is string => Boolean(x));
  const place = call.join.kind === 'place';

  return (
    <section aria-labelledby="next-h" className="hero">
      <div className="hero-time">
        {tag && <span className="hero-day">{tag}</span>}
        <span className="hero-clock">{call.start ? hhmm(call.start) : '––:––'}</span>
        <span className={urgent ? 'hero-in is-red' : 'hero-in'}>{when}</span>
      </div>
      <div className="hero-body">
        <h2 id="next-h" className="hero-name">
          Call with {call.person}
        </h2>
        <p className="hero-line">{[call.organisation, howToJoin(call)].filter(Boolean).join(' · ')}</p>
        {(cautions.length > 0 || call.tentative) && (
          <div className="hero-cautions">
            {call.tentative && <span className="tag is-warn">Not confirmed</span>}
            {cautions.map((c, i) => (
              <p key={i} className="caution">
                <IconCaution />
                <span>{c}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      <div className="hero-actions">
        {!place && <JoinButton call={call} disabled={resting} />}
        <BriefButton call={call} disabled={resting} />
        {started && <MissedButton form={started} className="btn hero-missed" disabled={resting} />}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Side column                                                         */
/* ------------------------------------------------------------------ */

function Interviews({ iv, now }: { iv: InterviewProgress; now: number }) {
  const target = Math.max(1, iv.target);
  const cap = (n: number, room: number) => Math.max(0, Math.min(n, room));
  const sub = cap(iv.submitted, target);
  const seen = cap(iv.witnessed, target - sub);
  const held = cap(iv.held, target - sub - seen);
  const booked = cap(iv.booked, target - sub - seen - held);
  const ends = [sub, sub + seen, sub + seen + held, sub + seen + held + booked];
  const kinds = ['submitted', 'witnessed', 'held', 'booked'] as const;
  const steps = Array.from({ length: target }, (_, i) => kinds[ends.findIndex((end) => i < end)] ?? 'empty');
  const witnessed = iv.witnessed > 0 ? `${num(iv.witnessed)} held with a programme witness, ` : '';
  const label = `${num(iv.submitted)} of ${num(iv.target)} submitted, ${witnessed}${num(iv.held)} held and not submitted, ${num(iv.booked)} booked`;
  const perDay = iv.perDay.toLocaleString('en-US', { maximumFractionDigits: 1 });
  const checked = iv.portal?.checkedAt ? stamp(iv.portal.checkedAt, now) : '';
  // A legend line with 0 says nothing; the bar keeps its fills.
  const legend = [
    { key: 'submitted', n: iv.submitted, word: 'submitted' },
    { key: 'witnessed', n: iv.witnessed, word: 'held with a programme witness' },
    { key: 'held', n: iv.held, word: 'held, not submitted' },
    { key: 'booked', n: iv.booked, word: 'booked' },
  ].filter((l) => l.n > 0);

  return (
    <section aria-labelledby="iv-h" className="side-section">
      <h2 id="iv-h" className="h2">
        Interviews
      </h2>
      <p className="iv-count">
        <span className="iv-number">{num(iv.submitted)}</span>
        <span className="iv-of">of {num(iv.target)} submitted</span>
      </p>
      <div className="iv-bar" role="img" aria-label={label}>
        {steps.map((s, i) => (
          <span key={i} className={`iv-step is-${s}`} />
        ))}
      </div>
      {legend.length > 0 && (
        <ul className="iv-legend">
          {legend.map((l) => (
            <li key={l.key}>
              <span aria-hidden="true" className={`iv-key is-${l.key}`} />
              <span className="iv-legend-n">{num(l.n)}</span> {l.word}
            </li>
          ))}
        </ul>
      )}
      <p className="side-note">
        {daysLeft(iv.daysLeft)} · needs {perDay} a day
      </p>
      {checked && <p className="side-note">Portal checked {checked}</p>}
    </section>
  );
}

function ComingUp({ calls, now }: { calls: Call[]; now: number }) {
  return (
    <section aria-labelledby="up-h" className="side-section">
      <h2 id="up-h" className="h2">
        Coming up
      </h2>
      {calls.length === 0 ? (
        <p className="empty">No other calls booked.</p>
      ) : (
        <ul className="rows">
          {calls.map((c) => {
            const tag = calendarTag(c);
            return (
              <li key={c.id} className={c.calendarFlag === 'cancelled' ? 'mini is-cancelled' : 'mini'}>
                <span className="time-col">
                  <span className="time-day">{dayTag(c.start, now) || 'Today'}</span>
                  <span className="time">{hhmm(c.start)}</span>
                </span>
                <span className="mini-text">
                  <span className="mini-title">{c.person}</span>
                  <span className="mini-sub">{c.organisation}</span>
                </span>
                <CalendarTag call={c} />
                {!tag && c.tentative && <span className="tag is-warn">not confirmed</span>}
                {!tag && !c.tentative && c.recordingNote && (
                  <span className={c.recordingFlag === 'ask' ? 'tag is-warn' : 'tag'} title={c.recordingNote}>
                    {c.recordingFlag === 'ask' ? 'check recording' : 'no recording'}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Calendar({ events, status, now }: { events: DayEvent[]; status: CalendarStatus; now: number }) {
  const [all, setAll] = useState(false);
  const blocked = status.state === 'denied' || status.state === 'waiting';
  if (!blocked && events.length === 0) return null;
  const shown = all ? events : events.slice(0, 4);
  return (
    <section aria-labelledby="cal-h" className="side-section">
      <h2 id="cal-h" className="h2">
        Also on your calendar
      </h2>
      {blocked && (
        <div className="cal-access">
          <p className="quiet-line">{status.message || 'HQ cannot read your calendar yet.'}</p>
          {(inMacApp() || IS_DEMO) && (
            <button type="button" className="btn btn-sm" onClick={askCalendarAccess}>
              Allow calendar
            </button>
          )}
        </div>
      )}
      {events.length > 0 && (
        <>
          <ul className="rows" id="cal-list">
            {shown.map((e) => (
              <li key={e.id} className="mini is-quiet">
                <span className="time-col">
                  {dayTag(e.start, now) && <span className="time-day">{dayTag(e.start, now)}</span>}
                  <span className="time">{e.allDay ? 'All day' : hhmm(e.start)}</span>
                </span>
                <span className="mini-text">
                  <span className="mini-title">{e.title}</span>
                  {e.location && <span className="mini-sub">{e.location}</span>}
                </span>
              </li>
            ))}
          </ul>
          <ShowAll total={events.length} shown={4} open={all} onToggle={() => setAll(!all)} controls="cal-list" />
        </>
      )}
    </section>
  );
}

function Running({ items, now }: { items: RunningItem[]; now: number }) {
  return (
    <section aria-labelledby="run-h" className="side-section">
      <h2 id="run-h" className="h2">
        Running now
      </h2>
      {items.length === 0 ? (
        <p className="empty">Nothing is running.</p>
      ) : (
        <ul className="rows">
          {items.slice(0, 6).map((r) => {
            const link = r.chatId ? href('chats', r.chatId) : r.id === 'autopilot' ? href('outreach') : null;
            return (
              <li key={r.id} className="run">
                <RunDot state={r.state} />
                <span className="sr-only">{runWord(r.state)}:</span>
                <span className="mini-text">
                  {link ? (
                    <a className="mini-title run-link" href={link}>
                      {r.title}
                    </a>
                  ) : (
                    <span className="mini-title">{r.title}</span>
                  )}
                  <span className="mini-sub">{r.detail}</span>
                </span>
                {r.since && <span className="run-age">since {stamp(r.since, now)}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
