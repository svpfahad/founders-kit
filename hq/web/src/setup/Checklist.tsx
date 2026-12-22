/* The first steps after saving: Home's only content until "Start sending". */
import { useId, useRef, useState, type ReactNode } from 'react';
import type { SetupData, SetupRow, SetupRowId } from '../../../shared/setup.ts';
import { IS_DEMO } from '../api.ts';
import { IconCheck } from '../components/Icons.tsx';
import { copyText } from '../lib/copy.ts';
import { askCalendarAccess, inMacApp } from '../lib/mac.ts';
import { ms, num, until, useNow } from '../lib/time.ts';
import { toast } from '../lib/toast.ts';
import type { ChromePage } from './api.ts';
import { doSetup, openSetup, useGentlePoll } from './store.ts';
import { AFTER_START } from './words.ts';

/* ------------------------------------------------------------------ */

export function openClaude(): void {
  void doSetup('Opening the Claude app', async (api) => {
    if (!(await api.openClaude())) toast('The Claude app did not open. Open it from your Applications folder.');
  });
}

/**
 * "Copy the message for Claude", and what to do with it. `row`: the button for the row's action place,
 * and the steps, which go under it.
 */
export function useClaudeMessage(message: string): { button: ReactNode; steps: ReactNode } {
  const [state, setState] = useState<'' | 'copied' | 'by-hand'>('');
  const text = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const button = (
    <button type="button" className="btn btn-sm" aria-describedby={state ? id : undefined} onClick={async () => setState((await copyText(message)) ? 'copied' : 'by-hand')}>
      {state === 'copied' && <IconCheck />}
      {state === 'copied' ? 'Copied. Copy again' : 'Copy the message for Claude'}
    </button>
  );
  const steps = (
    <div role="status" id={id}>
      {state && (
        <div className="set-steps">
          {state === 'by-hand' && (
            <>
              <p>HQ could not copy it by itself. Click the text and press Command C.</p>
              <textarea ref={text} readOnly rows={3} className="textarea" aria-label="The message for Claude" value={message} onFocus={() => text.current?.select()} />
            </>
          )}
          <ol>
            <li>Open the Claude app and choose the Code tab at the top.</li>
            <li>Start a new session. If it asks for a folder, choose your Founders Kit folder.</li>
            <li>Paste the message with Command V and send it.</li>
          </ol>
          <button type="button" className="text-btn" onClick={openClaude}>
            Open Claude
          </button>
        </div>
      )}
    </div>
  );
  return { button, steps };
}

/* ------------------------------------------------------------------ */

interface Parts {
  action?: ReactNode;
  below?: ReactNode;
}

function Row({ row, current, action, below }: { row: SetupRow; current: boolean } & Parts) {
  return (
    <li className={`first-row${row.done ? ' is-done' : ''}${row.locked ? ' is-locked' : ''}`} tabIndex={-1} aria-current={current ? 'step' : undefined}>
      <span className="first-mark" aria-hidden="true">
        {row.done && <IconCheck />}
      </span>
      <div className="first-text">
        <p className="first-title">
          {row.title}
          <span className="sr-only">{row.done ? ', done' : row.locked ? ', waits for the steps above' : ', to do'}</span>
        </p>
        {row.detail && !(row.id === 'accounts' && row.done) && <p className="first-detail">{row.detail}</p>}
      </div>
      {!row.locked && action && <div className="first-action">{action}</div>}
      {!row.locked && below && <div className="first-below">{below}</div>}
    </li>
  );
}

/** A button that waits for its request. */
function Act({ children, run, look = 'btn btn-sm' }: { children: ReactNode; run: () => Promise<unknown>; look?: 'btn btn-sm' | 'btn btn-primary' | 'text-btn' }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={look}
      disabled={busy}
      onClick={async (e) => {
        const row = e.currentTarget.closest('li');
        setBusy(true);
        await run();
        setBusy(false);
        // The button leaves with the open row: the keyboard stays in the list, and the row's new text is read.
        window.setTimeout(() => {
          if (row?.classList.contains('is-done') && document.activeElement === document.body) row.focus();
        });
      }}
    >
      {children}
    </button>
  );
}

/** In Chrome itself: a sign-in in another browser does not help the autopilot. */
const openChrome = (page?: ChromePage) =>
  doSetup('Opening Chrome', async (api) => {
    if (!(await api.openChrome(page))) toast('Chrome did not open. Open it from your Applications folder.');
  });

function Accounts({ row, data }: { row: SetupRow; data: SetupData }) {
  const [busy, setBusy] = useState(false);
  const links = [
    { label: 'Claude in Chrome', page: 'extension' },
    { label: 'Gmail', page: 'gmail' },
    { label: 'The portal', page: 'portal' },
    ...(data.values.channels.linkedin ? [{ label: 'LinkedIn', page: 'linkedin' } as const] : []),
  ] as const;
  return (
    <>
      {!row.done && (
        <p className="first-links">
          Open:
          {links.map((l) => (
            <Act key={l.page} run={() => openChrome(l.page)}>
              {l.label}
            </Act>
          ))}
        </p>
      )}
      <label className="q-option first-tick">
        <input
          type="checkbox"
          checked={row.done}
          disabled={busy}
          onChange={async (e) => {
            // Read now: React puts the box back to its last saved state before the request goes out.
            const ticked = e.target.checked;
            setBusy(true);
            await doSetup('Saving your tick', (api) => api.accounts(ticked));
            setBusy(false);
          }}
        />
        <span>I am signed in, in Chrome</span>
      </label>
    </>
  );
}

const PARTS: Array<{ title: string; ids: SetupRowId[] }> = [
  { title: 'On this Mac', ids: ['claude', 'chrome', 'accounts', 'calendar'] },
  { title: 'The autopilot', ids: ['task', 'people', 'first-run', 'start'] },
];

/** `again`: opened from Health, over the normal Home. `unsafe`: HQ cannot promise that the autopilot is paused. */
export function Checklist({ data, again = false, unsafe = false }: { data: SetupData; again?: boolean; unsafe?: boolean }) {
  useGentlePoll(true);
  const now = useNow(15_000);
  const { task } = data;
  const message = useClaudeMessage(task.exists ? data.messages.refresh : data.messages.finish);
  const rows = data.checklist;
  const done = rows.filter((r) => r.done).length;
  const current = rows.find((r) => !r.done && !r.locked)?.id;

  const openClaudeButton = (
    <button type="button" className="btn btn-sm" onClick={openClaude}>
      Open Claude
    </button>
  );
  const start = async () => {
    // Home shows itself next, also when the list was opened again from Health.
    if (await doSetup('Starting', (api) => api.start())) openSetup(null);
  };

  const parts = (row: SetupRow): Parts => {
    if (row.id === 'accounts') return { below: <Accounts row={row} data={data} /> };
    // The task can be ready and still ask before each step, or keep an older timetable. Both are put right in Claude.
    if (row.id === 'task' && row.done) {
      if (!task.sameTimetable) return { action: message.button, below: message.steps };
      return task.automatic === false ? { action: openClaudeButton } : {};
    }
    if (row.done) return {};
    switch (row.id) {
      case 'claude':
        return { action: openClaudeButton };
      case 'chrome':
        return {
          action: (
            <Act
              run={() => openChrome()}
            >
              Open Chrome
            </Act>
          ),
        };
      case 'calendar':
        return {
          action: (
            <>
              <Act look="text-btn" run={() => doSetup('Going on without the calendar', (api) => api.skipCalendar())}>
                Go on without it
              </Act>
              {(inMacApp() || IS_DEMO) && (
                <button type="button" className="btn btn-sm" onClick={askCalendarAccess}>
                  Allow calendar
                </button>
              )}
            </>
          ),
        };
      case 'task':
        if (!task.exists) return { action: message.button, below: message.steps };
        if (!task.upToDate) return { action: <Act run={() => doSetup('Updating the instructions', (api) => api.updateTask())}>Update the instructions</Act> };
        return { action: openClaudeButton };
      case 'first-run': {
        const next = ms(task.nextRunAt);
        if (next === null) return {};
        return { action: <span className="first-when">{next > now ? until(task.nextRunAt, now) : 'any moment now'}</span> };
      }
      case 'start':
        return { action: <Act look="btn btn-primary" run={start}>Start sending</Act>, below: <p>From then on {AFTER_START}</p> };
      default:
        return {};
    }
  };

  return (
    <div className="first">
      {PARTS.map((p) => {
        const mine = p.ids.map((id) => rows.find((r) => r.id === id)).filter((r): r is SetupRow => Boolean(r));
        if (!mine.length) return null;
        const id = `first-${p.ids[0]}`;
        return (
          <section key={p.title} className="section" aria-labelledby={id}>
            <div className="section-head">
              <h2 id={id} className="h2">
                {p.title}
              </h2>
            </div>
            <ol className="rows">
              {mine.map((r) => (
                <Row key={r.id} row={r} current={r.id === current} {...parts(r)} />
              ))}
            </ol>
          </section>
        );
      })}
      <p className="sr-only" role="status">
        {num(done)} of {num(rows.length)} steps done
      </p>
      <div className="first-foot">
        <button type="button" className="text-btn" onClick={() => openSetup('edit')}>
          Change your answers
        </button>
        {again ? (
          <button type="button" className="text-btn" onClick={() => openSetup(null)}>
            Close this list
          </button>
        ) : (
          <button type="button" className="text-btn" onClick={() => void doSetup('Hiding the list', (api) => api.close('checklist'))}>
            Hide this list
          </button>
        )}
        {!again && <p className="quiet-line">{unsafe ? '' : 'The autopilot stays paused if you hide it. '}You find the list again in Health.</p>}
      </div>
    </div>
  );
}

/** For Home's page header while the checklist shows. */
export function checklistSub(data: SetupData, unsafe = false): string {
  const left = data.checklist.filter((r) => !r.done).length;
  if (left === 0) return 'Everything is done.';
  const done = data.checklist.length - left;
  return `${num(done)} of ${num(data.checklist.length)} done. The list ticks itself.${unsafe ? '' : ' The autopilot sends nothing until you press “Start sending”.'}`;
}
export const CHECKLIST_TITLE = 'First steps';
