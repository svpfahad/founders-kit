import { useState, type ReactNode } from 'react';
import type { AppearanceChoice, CalendarStatus, EngineSummary, HealthData, Settings, ShortcutChoice, SourceStatus } from '../../../shared/types.ts';
import { IS_DEMO } from '../api.ts';
import { HomeLink } from '../components/homeLink.tsx';
import { LoadError, Loading, PageHeader, SectionHead, ShowAll, StaleNote, Switch } from '../components/ui.tsx';
import * as actions from '../lib/actions.ts';
import { apRow, apState } from '../lib/autopilot.ts';
import { askCalendarAccess, inMacApp } from '../lib/mac.ts';
import { useHealth } from '../lib/store.ts';
import { hhmm, ms, num, stamp, useNow } from '../lib/time.ts';
import { useSetup } from '../setup/store.ts';
import { SetupHealth } from '../setup/Strips.tsx';
import { needsLook } from '../lib/sources.ts';

export const SHORTCUT_WORDS: Record<ShortcutChoice, string> = {
  'ctrl+alt+space': 'Control Option Space',
  'ctrl+alt+h': 'Control Option H',
  'cmd+shift+h': 'Command Shift H',
  none: 'No shortcut',
};
export const SHORTCUT_KEYS: Record<ShortcutChoice, string> = {
  'ctrl+alt+space': '⌃⌥Space',
  'ctrl+alt+h': '⌃⌥H',
  'cmd+shift+h': '⌘⇧H',
  none: '',
};

const STATE_WORD: Record<SourceStatus['state'], string> = { ok: 'Fine:', warn: 'Warning:', error: 'Error:', none: '' };

/** A reading older than this says nothing about "the last 5 hours". */
const USAGE_OLD_MS = 5 * 3_600_000;

export function Health() {
  const { data, error, reload } = useHealth();
  const now = useNow();
  const [checking, setChecking] = useState(false);
  const problems = data ? data.sources.filter(needsLook).length : 0;
  const sub = data ? `Checked ${hhmm(data.now)} · ${problems === 0 ? 'every source reads fine' : `${num(problems)} ${problems === 1 ? 'source needs' : 'sources need'} a look`}` : '';
  return (
    <div className="page is-narrow">
      <PageHeader title="Health" sub={sub}>
        <button
          type="button"
          className="btn btn-sm"
          disabled={checking}
          onClick={async () => {
            setChecking(true);
            await actions.recheck();
            setChecking(false);
          }}
        >
          {checking ? 'Checking…' : 'Check again'}
        </button>
      </PageHeader>
      {!data && error && <LoadError message={error} onRetry={reload} />}
      {!data && !error && <Loading what="Health" />}
      {data && error && <StaleNote message={error} onRetry={reload} />}
      {data && <HealthBody data={data} now={now} />}
    </div>
  );
}

function HealthBody({ data, now }: { data: HealthData; now: number }) {
  const setup = useSetup().data;
  return (
    <>
      <EngineAlert engine={data.engine} now={now} />
      <Engine engine={data.engine} now={now} />
      <MacCalendar status={data.calendar} now={now} />
      <Sources sources={data.sources} />
      <Usage engine={data.engine} now={now} />
      <SetupHealth data={setup} />
      <SettingsBlock s={data.settings} version={data.version} />
    </>
  );
}

/* ------------------------------------------------------------------ */

/** Only when the engine is in trouble: the one raised surface, with the fix. */
function EngineAlert({ engine, now }: { engine: EngineSummary; now: number }) {
  const [busy, setBusy] = useState(false);
  if (engine.state === 'running') return null;
  const ap = engine.autopilot;
  if (engine.state === 'stopped') {
    return (
      <section role="alert" className="hero alert">
        <div>
          <h2 className="alert-title">The engine is not running</h2>
          <p className="alert-text">
            {engine.claudeApp.detail}
            {ap.missedRuns > 0 ? ` The autopilot missed ${num(ap.missedRuns)} ${ap.missedRuns === 1 ? 'run' : 'runs'}.` : ''}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await actions.startEngine();
            setBusy(false);
          }}
        >
          {busy ? 'Starting…' : 'Start engine'}
        </button>
      </section>
    );
  }
  const text = [
    ap.missedRuns > 0 ? `${num(ap.missedRuns)} ${ap.missedRuns === 1 ? 'run' : 'runs'} missed.` : 'Runs are overdue.',
    ap.lastRunAt ? `Last run ${stamp(ap.lastRunAt, now)}.` : 'No run yet today.',
    'Keep the Mac awake and the Claude app open; the next run catches up.',
  ].join(' ');
  return (
    <section role="alert" className="hero alert">
      <div>
        <h2 className="alert-title">The autopilot is late</h2>
        <p className="alert-text">{text}</p>
      </div>
    </section>
  );
}

type Tone = 'ok' | 'warn' | 'error' | 'idle';
const TONE_WORD: Record<Tone, string> = { ok: 'Fine', warn: 'Needs a look', error: 'Problem', idle: 'Off' };

function StatusRow({ tone, name, main, sub }: { tone: Tone; name: string; main: string; sub: ReactNode }) {
  return (
    <li className="status-row">
      <span className="status-name">{name}</span>
      <span className="status-body">
        <span className={`status-main is-${tone}`}>
          <span aria-hidden="true" className={`state-dot ${tone === 'ok' ? 'is-on' : tone === 'error' ? 'is-red' : tone === 'warn' ? 'is-warn' : 'is-off'}`} />
          <span className="sr-only">{TONE_WORD[tone]}: </span>
          {main}
        </span>
        {sub && <span className="status-sub">{sub}</span>}
      </span>
    </li>
  );
}

function Engine({ engine, now }: { engine: EngineSummary; now: number }) {
  const { claudeApp, autopilot: ap, chrome, mac } = engine;
  const row = apRow(ap, now);
  const sub =
    apState(ap) === 'none' ? (
      <>
        Finish the first steps on <HomeLink />.
      </>
    ) : (
      row.sub
    );

  const macMain =
    mac.onPower === true ? 'Awake, on power' : mac.onPower === false ? `Awake, on battery${mac.battery != null ? ` at ${Math.round(mac.battery)}%` : ''}` : 'Power state unknown';
  const macTone: Tone = mac.onPower === false && mac.battery != null && mac.battery < 20 ? 'warn' : 'ok';

  return (
    <section aria-labelledby="eng-h" className="section">
      <SectionHead id="eng-h" title="Engine" />
      <ul className="rows">
        <StatusRow tone={claudeApp.running ? 'ok' : 'error'} name="Claude app" main={claudeApp.running ? 'Running' : 'Not running'} sub={claudeApp.detail} />
        <StatusRow tone={row.tone} main={row.main} sub={sub} name="Autopilot" />
        <StatusRow tone={chrome.connected ? 'ok' : 'warn'} name="Chrome" main={chrome.connected ? 'Connected' : chrome.running ? 'Open, not connected' : 'Not open'} sub={chrome.detail} />
        <StatusRow tone={macTone} name="This Mac" main={macMain} sub={mac.detail} />
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ */

function MacCalendar({ status, now }: { status: CalendarStatus; now: number }) {
  // Saying no, or going on without it, is a choice: nothing is wrong.
  const unused = status.state === 'denied' || status.state === 'off' || status.skipped === true;
  const tone: Tone = status.state === 'ok' ? 'ok' : unused ? 'idle' : 'warn';
  const main =
    status.state === 'ok'
      ? `Read, ${num(status.events)} ${status.events === 1 ? 'event' : 'events'}`
      : status.state === 'denied'
        ? 'Not allowed'
        : status.skipped
          ? 'Not used'
          : status.state === 'waiting'
            ? 'Not read yet'
          : 'Not read by this copy of HQ';
  const sub = status.message || (status.readAt ? `Read ${stamp(status.readAt, now)}. Yesterday to 45 days ahead.` : '');
  const canAsk = (status.state === 'denied' || status.state === 'waiting') && (inMacApp() || IS_DEMO);
  return (
    <section aria-labelledby="cal-h" className="section">
      <SectionHead id="cal-h" title="Mac calendar">
        {canAsk && (
          <button type="button" className="btn btn-sm" onClick={askCalendarAccess}>
            Allow calendar
          </button>
        )}
      </SectionHead>
      <ul className="rows">
        <StatusRow tone={tone} name="Calendar" main={main} sub={sub} />
      </ul>
    </section>
  );
}

function Sources({ sources }: { sources: SourceStatus[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? sources : sources.slice(0, 6);
  return (
    <section aria-labelledby="src-h" className="section">
      <SectionHead id="src-h" title="What HQ reads" count={sources.length ? num(sources.length) : ''} />
      {sources.length === 0 ? (
        <p className="empty">HQ has not read any source yet. Press Check again.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table sources" id="src-table">
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">File</th>
                  <th scope="col">Found</th>
                  <th scope="col">State</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.id}>
                    <th scope="row" className="s-name">
                      {s.label}
                    </th>
                    <td className="s-file">
                      <span className="mono">{s.readFrom}</span>
                    </td>
                    <td className="s-found">{s.found}</td>
                    <td className={`s-state is-${s.state}`}>
                      <span className="sr-only">{STATE_WORD[s.state]} </span>
                      {s.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ShowAll total={sources.length} shown={6} open={all} onToggle={() => setAll(!all)} controls="src-table" />
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */

function pct(v: number | null): string {
  return v == null ? '–' : `${Math.round(v)}%`;
}

function Meter({ label, value, aria }: { label: string; value: number | null; aria: string }) {
  const w = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <span className="meter-value">{pct(value)}</span>
      </div>
      <div role="img" aria-label={value == null ? `${aria}: not known` : `${Math.round(w)} percent of the ${aria} used`} className="meter-track">
        {value != null && <span className={w >= 90 ? 'meter-fill is-red' : 'meter-fill'} style={{ width: `${w}%` }} />}
      </div>
    </div>
  );
}

function Usage({ engine, now }: { engine: EngineSummary; now: number }) {
  const u = engine.usage;
  const at = ms(u.at);
  // A reading older than 5 hours says nothing about "the last 5 hours": that figure is left out.
  const old = at !== null && now - at > USAGE_OLD_MS;
  return (
    <section aria-labelledby="use-h" className="section">
      <SectionHead id="use-h" title="Plan usage" />
      <div className="meters">
        <Meter label="Last 5 hours" value={old ? null : u.fiveHour} aria="5-hour limit" />
        <Meter label="Last 7 days" value={u.sevenDay} aria="7-day limit" />
      </div>
      <p className="quiet-line section-sub">
        {u.at ? (old ? `Read ${stamp(u.at, now)}. Too old for the 5-hour figure.` : `Read ${stamp(u.at, now)}.`) : 'Not read yet.'}
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ */

const LOOKS: Array<{ value: AppearanceChoice; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function SettingsBlock({ s, version }: { s: Settings; version: string }) {
  const row = (label: string, key: 'bannerNeedsYou' | 'bannerBeforeCall' | 'openAtLogin') => (
    <li className="setting-row">
      <span className="setting-label" id={`set-${key}`}>
        {label}
      </span>
      <Switch on={s[key]} label={label} onChange={(on) => void actions.saveSettings({ [key]: on })} />
    </li>
  );
  return (
    <section aria-labelledby="set-h" className="section">
      <SectionHead id="set-h" title="Settings" />
      <ul className="rows">
        <li className="setting-row">
          <span className="setting-label" id="look-label">
            Appearance
            <span className="setting-sub">Auto follows your Mac.</span>
          </span>
          <div className="segmented" role="radiogroup" aria-labelledby="look-label">
            {LOOKS.map((l) => (
              <label key={l.value}>
                <input type="radio" name="appearance" value={l.value} checked={s.appearance === l.value} onChange={() => void actions.setAppearance(l.value)} />
                <span>{l.label}</span>
              </label>
            ))}
          </div>
        </li>
        {row('Banner when something needs you', 'bannerNeedsYou')}
        {row('Banner 10 minutes before a call', 'bannerBeforeCall')}
        {row('Open HQ when I log in', 'openAtLogin')}
        <li className="setting-row">
          <label htmlFor="shortcut" className="setting-label">
            Open HQ from anywhere
          </label>
          <select id="shortcut" className="select shortcut" value={s.shortcut} onChange={(e) => void actions.saveSettings({ shortcut: e.target.value as ShortcutChoice })}>
            {(Object.keys(SHORTCUT_WORDS) as ShortcutChoice[]).map((k) => (
              <option key={k} value={k}>
                {SHORTCUT_WORDS[k]}
              </option>
            ))}
          </select>
        </li>
      </ul>
      <p className="quiet-line section-sub">Banners show on this Mac only. HQ sends nothing to your phone.{version ? ` HQ ${version}.` : ''}</p>
    </section>
  );
}
