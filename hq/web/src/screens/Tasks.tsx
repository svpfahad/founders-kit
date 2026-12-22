import { useEffect, useRef, useState } from 'react';
import type { ScheduledTask, TaskInstructions, TasksData } from '../../../shared/types.ts';
import { HomeLink } from '../components/homeLink.tsx';
import { LoadError, Loading, PageHeader, SectionHead, ShowAll, StaleNote, Switch } from '../components/ui.tsx';
import * as actions from '../lib/actions.ts';
import { errorMessage, getTaskInstructions, putTaskInstructions } from '../api.ts';
import { peek, useTasks } from '../lib/store.ts';
import { toast } from '../lib/toast.ts';
import { hhmm, ms, num, stamp, useNow } from '../lib/time.ts';

export function Tasks() {
  const { data, error, reload } = useTasks();
  const now = useNow();
  const [selected, setSelected] = useState<string | null>(null);
  const sel = selected ?? data?.tasks[0]?.id ?? null;
  const sub = data
    ? `${num(data.tasks.length)} scheduled · ${num(data.tasks.filter((t) => t.enabled).length)} on`
    : '';
  return (
    <div className="page is-narrow">
      <PageHeader title="Tasks" sub={sub} />
      {!data && error && <LoadError message={error} onRetry={reload} />}
      {!data && !error && <Loading what="tasks" />}
      {data && error && <StaleNote message={error} onRetry={reload} />}
      {data && (
        <>
          <TaskTable data={data} selected={sel} onSelect={setSelected} now={now} />
          {sel && <Instructions key={sel} task={data.tasks.find((t) => t.id === sel) ?? null} id={sel} now={now} />}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function nextApplies(): string {
  const next = peek('home')?.engine.autopilot.nextRunAt ?? peek('outreach')?.autopilot.nextRunAt ?? null;
  return next ? `applies at ${hhmm(next)}` : 'applies at the next run';
}

/** "paused until 07:00", "paused until Tue 07:00", "paused until you resume". */
function pausedUntil(until: string | null, now: number): string {
  if (ms(until) === null) return 'paused until you resume';
  return `paused until ${stamp(until, now)}`;
}

function TaskTable({ data, selected, onSelect, now }: { data: TasksData; selected: string | null; onSelect: (id: string) => void; now: number }) {
  const [all, setAll] = useState(false);
  const tasks = data.tasks;
  let shown = all ? tasks : tasks.slice(0, 6);
  if (!all && selected && !shown.some((t) => t.id === selected)) {
    const s = tasks.find((t) => t.id === selected);
    if (s) shown = [...shown.slice(0, 5), s];
  }
  return (
    <section aria-labelledby="sched-h" className="section">
      <SectionHead id="sched-h" title="Scheduled tasks" count={tasks.length ? num(tasks.length) : ''}>
        {tasks.length > 0 && (
          <button type="button" className="btn btn-sm" onClick={() => void actions.showClaude()}>
            Open the Claude app
          </button>
        )}
      </SectionHead>
      <p className="quiet-line section-sub">Tasks are switched on or off, and started, in the Claude app. HQ pauses only the outreach autopilot.</p>
      {tasks.length === 0 ? (
        <p className="empty">No scheduled tasks. They appear here when the Claude app has some.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table tasks-table" id="tasks-table">
              <thead>
                <tr>
                  <th scope="col">Task</th>
                  <th scope="col">Runs</th>
                  <th scope="col">Timetable</th>
                  <th scope="col">Last run</th>
                  <th scope="col">Next</th>
                  <th scope="col">
                    <span className="sr-only">Instructions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <TaskRow key={t.id} t={t} selected={t.id === selected} onSelect={onSelect} now={now} />
                ))}
              </tbody>
            </table>
          </div>
          <ShowAll total={tasks.length} shown={6} open={all} onToggle={() => setAll(!all)} controls="tasks-table" />
        </>
      )}
    </section>
  );
}

function TaskRow({ t, selected, onSelect, now }: { t: ScheduledTask; selected: boolean; onSelect: (id: string) => void; now: number }) {
  const next = t.paused ? 'Paused' : t.nextRunAt ? stamp(t.nextRunAt, now) : '–';
  return (
    <tr className={selected ? 'is-selected' : undefined}>
      <th scope="row" className="t-task">
        <span className="t-name">{t.name}</span>
        {t.summary && <span className="t-summary">{t.summary}</span>}
      </th>
      <td className="t-runs">
        {t.pausable && t.startFirst ? (
          <span className="switch-cell">
            <span className="pending">
              Paused. First steps on <HomeLink />
            </span>
          </span>
        ) : t.pausable ? (
          // The one task HQ steers itself: off here pauses the autopilot, on resumes it.
          <span className="switch-cell">
            <Switch on={!t.paused} label={`Run ${t.name}`} onChange={(on) => void (on ? actions.resume() : actions.pause('open'))} />
            {t.paused && <span className="pending">{t.paused.confirmed ? pausedUntil(t.paused.until, now) : nextApplies()}</span>}
          </span>
        ) : (
          <span className={t.enabled ? 't-state is-on' : 't-state'}>{t.enabled ? 'On' : 'Off'}</span>
        )}
      </td>
      <td className="t-time">{t.timetable}</td>
      <td className="t-when">{t.lastRunAt ? stamp(t.lastRunAt, now) : 'Never'}</td>
      <td className={t.nextRunAt && !t.paused ? 't-when' : 't-when is-quiet'}>{next}</td>
      <td className="t-edit">
        {selected ? (
          <span className="quiet-line">Editing</span>
        ) : (
          <button type="button" className="btn btn-sm" aria-label={`Edit the instructions of ${t.name}`} onClick={() => onSelect(t.id)}>
            Edit
          </button>
        )}
      </td>
    </tr>
  );
}

/* ------------------------------------------------------------------ */

/** Unsaved drafts survive switching between tasks. */
const drafts = new Map<string, string>();

function Instructions({ id, task, now }: { id: string; task: ScheduledTask | null; now: number }) {
  const [file, setFile] = useState<TaskInstructions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState<string>(drafts.get(id) ?? '');
  const [busy, setBusy] = useState(false);
  const [savedHere, setSavedHere] = useState(false);
  const loaded = useRef(false);

  const load = async () => {
    setError(null);
    try {
      const f = await getTaskInstructions(id);
      setFile(f);
      if (!loaded.current) {
        loaded.current = true;
        if (!drafts.has(id)) setText(f.text);
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const dirty = file != null && text !== file.text;
  useEffect(() => {
    if (dirty) drafts.set(id, text);
    else drafts.delete(id);
  }, [dirty, id, text]);

  const save = async () => {
    setBusy(true);
    try {
      const f = await putTaskInstructions(id, text);
      setFile(f);
      setText(f.text);
      setSavedHere(true);
      toast('Saved. The task follows the new text from its next run.');
    } catch (e) {
      toast(`Saving did not work. ${errorMessage(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const name = task?.name ?? file?.name ?? 'task';
  let note = '';
  if (file) {
    const when = file.savedAt ? stamp(file.savedAt, now) : 'never';
    note = dirty ? 'Changes not saved yet' : savedHere ? `Saved ${when}.` : `No changes. Last saved ${when}.`;
  }

  return (
    <section aria-labelledby="instr-h" className="section">
      <SectionHead id="instr-h" title={`Instructions: ${name}`} />
      <label htmlFor="instr" className="quiet-line section-sub instr-label">
        The task follows this text from its next run. HQ keeps a copy of every save.
        {file?.path && (
          <>
            {' '}
            <span className="mono">{file.path}</span>
          </>
        )}
      </label>
      {error && !file ? (
        <LoadError message={error} onRetry={() => void load()} />
      ) : (
        <>
          <textarea
            id="instr"
            className="textarea instr-text mono"
            rows={13}
            value={text}
            disabled={!file}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 's' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (dirty && !busy) void save();
              }
            }}
          />
          <div className="instr-foot">
            <button type="button" className="btn btn-primary" disabled={!dirty || busy} onClick={() => void save()}>
              Save
            </button>
            <button type="button" className="btn" disabled={!dirty || busy} onClick={() => file && setText(file.text)}>
              Undo changes
            </button>
            <p className="quiet-line" role="status">
              {file ? note : 'Loading the instructions…'}
            </p>
          </div>
        </>
      )}
    </section>
  );
}
