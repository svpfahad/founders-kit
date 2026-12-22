/* On Home after the setup: three pointers, once, and a word when the autopilot's instructions are old. */
import { useState } from 'react';
import type { SetupData } from '../../../shared/setup.ts';
import type { AutopilotSummary } from '../../../shared/types.ts';
import { apState } from '../lib/autopilot.ts';
import { useClaudeMessage } from './Checklist.tsx';
import { doSetup, openSetup } from './store.ts';

const POINTERS = [
  { name: 'Needs you', text: 'What only you can do or decide. Look here first each day.' },
  { name: 'Coming up', text: 'Your next calls. Each one gets a script to read before it.' },
  { name: 'Pause', text: 'At the top right. It stops all sending until you resume.' },
];

function Welcome({ on }: { on: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <section aria-labelledby="welcome-h" className="strip">
      <div className="strip-head">
        <h2 id="welcome-h" className="h2">
          {on ? 'The autopilot is on' : 'The first steps are done'}
        </h2>
        <button
          type="button"
          className="text-btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await doSetup('Closing this', (api) => api.close('welcome'));
            setBusy(false);
          }}
        >
          Close
        </button>
      </div>
      <p className="strip-text">The autopilot writes, answers and books by itself. Read what it sends in Gmail, under Sent.</p>
      <dl className="strip-points">
        {POINTERS.map((p) => (
          <div key={p.name}>
            <dt>{p.name}</dt>
            <dd>{p.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** True when the task in the Claude app no longer says what the settings say. */
export const isOutdated = (data: SetupData): boolean => data.state === 'ready' && data.task.exists && (!data.task.upToDate || !data.task.sameTimetable);

function Outdated({ data }: { data: SetupData }) {
  const [busy, setBusy] = useState(false);
  const message = useClaudeMessage(data.messages.refresh);
  const { upToDate, sameTimetable } = data.task;
  return (
    <section aria-labelledby="old-h" className="strip">
      <div className="strip-head">
        <div>
          <h2 id="old-h" className="strip-title">
            {upToDate ? 'The autopilot’s timetable or model has changed.' : 'The autopilot’s instructions have changed.'}
          </h2>
          <p className="strip-text">
            {upToDate
              ? 'Only Claude can change those. Until then the autopilot keeps the old ones.'
              : sameTimetable
                ? 'Until you update them, the autopilot works with the old ones.'
                : 'Update them here. The timetable or model has changed too, and only Claude can change those.'}
          </p>
        </div>
        <div className="btn-row">
          {!upToDate && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await doSetup('Updating the instructions', (api) => api.updateTask());
                setBusy(false);
              }}
            >
              Update them
            </button>
          )}
          {!sameTimetable && message.button}
        </div>
      </div>
      {message.steps}
    </section>
  );
}

/** Goes above everything on Home. Draws nothing on a normal day. */
export function SetupStrips({ data, ap }: { data: SetupData | null; ap: AutopilotSummary | null }) {
  if (!data || data.state !== 'ready') return null;
  return (
    <>
      {data.welcome && <Welcome on={ap !== null && ['on', 'late'].includes(apState(ap))} />}
      {isOutdated(data) && <Outdated data={data} />}
    </>
  );
}

/** Health's section "Setup". */
export function SetupHealth({ data }: { data: SetupData | null }) {
  if (!data || data.state === 'needed') return null;
  return (
    <section aria-labelledby="setup-h" className="section">
      <div className="section-head">
        <h2 id="setup-h" className="h2">
          Setup
        </h2>
      </div>
      <ul className="rows">
        <li className="setting-row set-health">
          <span className="setting-label">
            Your answers
            <span className="setting-sub">Who you are, your project, the limits and the timetable.</span>
          </span>
          <span className="btn-row">
            <button type="button" className="btn btn-sm" onClick={() => openSetup('edit')}>
              Edit setup
            </button>
            <button type="button" className="btn btn-sm" onClick={() => openSetup('checklist')}>
              Show the checklist again
            </button>
          </span>
        </li>
      </ul>
    </section>
  );
}
