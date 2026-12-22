/* The setup form: five short screens, then "Check and save". On a first start it is all HQ shows. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SetupData, SetupProblem } from '../../../shared/setup.ts';
import { errorMessage } from '../api.ts';
import { IconBack, IconCheck } from '../components/Icons.tsx';
import { nowMs } from '../lib/time.ts';
import { setupApi } from './api.ts';
import { Check } from './Check.tsx';
import { checkField, checkScreen, noteFor, type CheckInput } from './checks.ts';
import { byField, CHECK, firstProblem, screenOf, stepOf, STEPS, type StepId } from './fields.ts';
import { change, changed, dropDraft, keepDraft, leave, limitKeys, readDraft, startForm, studyNeeded, type Form, type Mode } from './form.ts';
import { focusField, ToolsProvider, type FormTools } from './parts.tsx';
import { Saving } from './Saving.tsx';
import { forgetView, useGentlePoll } from './store.ts';
import { raisedNote, StepFields } from './steps.tsx';
import { padLists, toSend } from './values.ts';
import { riyadhToday } from './words.ts';

const WHY = {
  broken: 'HQ could not read your saved settings, so the form starts again. Your old settings file is kept.',
} as const;
const fixLine = (n: number): string =>
  `${n === 1 ? 'One answer has' : `${n} answers have`} to be corrected before HQ can go on. Everything else is as you left it.`;

interface Props {
  data: SetupData;
  mode: Mode;
  onClose?: () => void;
}

/** Without the kit's folder the server has no rules and no example to send, so there is no form to show. */
export function SetupScreens(props: Props) {
  // Once the form is open it stays, whatever happens to the folder: what was typed is in it.
  const [usable, setUsable] = useState(() => hasRules(props.data));
  if (!usable && hasRules(props.data)) setUsable(true);
  return usable ? <SetupForm {...props} /> : <NoKit {...props} />;
}

const hasRules = (data: SetupData): boolean => Array.isArray((data.rules as Partial<SetupData['rules']>).limitPresets);

function NoKit({ data, onClose }: Props) {
  useGentlePoll(true);
  return (
    <main className="set-saving">
      <h1 className="h1">HQ needs the kit’s folder</h1>
      <p role="alert" className="page-sub">
        {data.kitMissing || 'HQ cannot find the kit’s folder, so nothing can be saved here.'}
      </p>
      {data.notice && (
        <p role={data.notice.alert ? 'alert' : 'status'} className="page-sub">
          {data.notice.text}
        </p>
      )}
      <p className="set-no-kit">Your saved settings and your files are not touched. This screen goes on by itself once the folder is found.</p>
      {onClose && (
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      )}
    </main>
  );
}

function SetupForm({ data, mode, onClose }: Props) {
  // The settings the form began from. New data from the server never replaces what is being typed.
  const [from] = useState(data);
  const [start] = useState(() => startForm(from, mode));
  const [form, setForm] = useState<Form>(() => readDraft(from, mode) ?? start);
  const [errors, setErrors] = useState<Record<string, string>>(() => (from.why === 'fix' ? byField(from.problems) : {}));
  const [seen, setSeen] = useState<Record<string, true>>({});
  /** "Change" was pressed, or one thing has to be corrected: the main button leads back to the check. */
  const [back, setBack] = useState(from.why === 'fix');
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  const [saved, setSaved] = useState(false);
  /** What the server says about the folder that is not wrong, only worth knowing: another service copies it, or it holds other files. */
  const [folderNote, setFolderNote] = useState<{ folder: string; said: string } | null>(null);
  const [leaving, setLeaving] = useState(false);
  /** Where the keyboard goes once the screen is drawn: a field, or the title. */
  const [jump, setJump] = useState<{ field: string | null; n: number }>(() => ({ field: from.why === 'fix' ? (firstProblem(byField(from.problems))?.field ?? null) : null, n: 0 }));
  const title = useRef<HTMLHeadingElement>(null);
  const today = riyadhToday(nowMs());

  const dirty = useMemo(() => changed(form, start), [form, start]);
  useEffect(() => {
    if (saved) return;
    if (mode === 'edit' && !dirty) dropDraft();
    else keepDraft(form, from, mode);
  }, [form, from, mode, saved, dirty]);

  const input = useCallback((f: Form): CheckInput => ({ values: f.values, study: f.study, studyNeeded: studyNeeded(f), rules: from.rules, today }), [from.rules, today]);

  useEffect(() => {
    if (jump.field && focusField(jump.field)) return;
    if (jump.n === 0) return;
    title.current?.closest('.main')?.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, [jump]);

  const goTo = useCallback((step: StepId, field: string | null = null) => {
    setTrouble('');
    setForm((f) => ({ ...f, step, ownLimits: f.ownLimits || Boolean(field?.startsWith('limits.')), values: f.step === step ? f.values : padLists(f.values) }));
    setJump((j) => ({ field, n: j.n + 1 }));
  }, []);

  const show = useCallback(
    (found: Record<string, string>) => {
      setErrors(found);
      const at = firstProblem(found);
      if (at) goTo(at.screen, at.field);
    },
    [goTo],
  );

  const again = (old: Record<string, string>, field: string, f: Form): Record<string, string> => {
    if (!(field in old)) return old;
    const next = { ...old };
    const message = checkField(field, input(f));
    if (message) next[field] = message;
    else delete next[field];
    return next;
  };

  const set: FormTools['set'] = (field, value) => {
    const next = change(form, field, value);
    setForm(next);
    // Only what is already called wrong is looked at while typing. A list that lost a row moves all its messages.
    setErrors((old) => {
      let now = again(old, field, next);
      if (field === 'venture.segments' || field === 'calls.days') now = Object.fromEntries(Object.entries(now).filter(([k]) => !k.startsWith(`${field}.`)));
      if (/^calls\.(start|minutes)$/.test(field)) now = again(now, 'calls.end', next);
      if (/^founder\.(fullName|study)$/.test(field)) for (const k of ['founder.firstName', 'founder.signature', 'founder.studentLine', 'founder.background']) now = again(now, k, next);
      if (field.startsWith('witness.')) for (const k of ['witness.name', 'witness.email', 'witness.org']) now = again(now, k, next);
      return now;
    });
  };

  const left: FormTools['left'] = (field) => {
    const next = leave(form, field);
    if (next !== form) setForm(next);
    setSeen((old) => (old[field] ? old : { ...old, [field]: true }));
    // An empty field that was only walked through is not a mistake yet: "Continue" says so if it still is.
    const message = checkField(field, input(next));
    const empty = message !== null && message === checkField(field, input(start));
    setErrors((old) => {
      const now = { ...old };
      if (message && !(empty && !(field in old))) now[field] = message;
      else if (!message) delete now[field];
      return now;
    });
  };

  const notes: Record<string, string> = folderNote && folderNote.folder === form.values.outreachFolder ? { outreachFolder: folderNote.said } : {};
  for (const field of ['email.gmail', 'email.university']) {
    const note = seen[field] || form.step === 'check' ? noteFor(field, form.values) : null;
    if (note) notes[field] = note;
  }
  const normal = from.rules.limitPresets.find((p) => p.id === 'normal')?.limits;
  if (normal) {
    for (const k of limitKeys) {
      const note = raisedNote(k, form.values.limits[k], normal[k]);
      if (note) notes[`limits.${k}`] = note;
    }
  }

  const noteFolder = (folder: string, warnings: SetupProblem[]): void => {
    const said = warnings.filter((w) => w.key === 'outreachFolder').map((w) => w.message).join(' ');
    setFolderNote(said ? { folder, said } : null);
  };

  const next = async () => {
    if (busy) return;
    setTrouble('');
    const ready: Form = { ...form, values: padLists(form.values) };
    setForm(ready);
    const here = checkScreen(form.step, input(ready));
    if (Object.keys(here).length) {
      show({ ...errors, ...here });
      return;
    }
    setBusy(true);
    // The server knows more, such as whether the folder can be used. When it cannot be asked now, saving asks again.
    let found: Record<string, string> = {};
    try {
      const answer = await (await setupApi()).check(toSend(ready.values));
      const all = byField(answer.problems);
      noteFolder(ready.values.outreachFolder, answer.warnings);
      found = Object.fromEntries(Object.entries(all).filter(([f]) => screenOf(f) === form.step));
    } catch {
      found = {};
    }
    setBusy(false);
    if (Object.keys(found).length) {
      show({ ...errors, ...found });
      return;
    }
    setErrors((old) => Object.fromEntries(Object.entries(old).filter(([f]) => screenOf(f) !== form.step)));
    const at = STEPS.findIndex((s) => s.id === form.step);
    const after: StepId = back || at < 0 || at === STEPS.length - 1 ? 'check' : STEPS[at + 1]!.id;
    setBack(false);
    setForm((f) => ({ ...f, done: Math.max(f.done, at + 1) }));
    goTo(after);
  };

  const save = async () => {
    if (busy) return;
    setTrouble('');
    const all: Record<string, string> = {};
    for (const s of [...STEPS.map((x) => x.id), 'more' as const]) Object.assign(all, checkScreen(s, input(form)));
    if (Object.keys(all).length) {
      setBack(true);
      show(all);
      return;
    }
    setBusy(true);
    try {
      const problems = await (await setupApi()).save(toSend(form.values));
      if (problems === null) {
        dropDraft();
        forgetView();
        setSaved(true);
        return;
      }
      setBack(true);
      show(byField(problems));
    } catch (e) {
      setTrouble(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // Only the server sees whether the old folder is in use: asked on arriving at "Check and save",
  // so that the row says it before "Save" is pressed.
  const atCheck = form.step === 'check';
  useEffect(() => {
    if (!atCheck) return;
    let gone = false;
    void setupApi()
      .then((api) => api.check(toSend(form.values)))
      .then(({ problems, warnings }) => {
        if (!gone) noteFolder(form.values.outreachFolder, warnings);
        const said = byField(problems).outreachFolder;
        if (said && !gone) setErrors((old) => ({ ...old, outreachFolder: said }));
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
    // Once per arrival: the values cannot change while this screen shows.
  }, [atCheck]);

  const goBack = () => {
    if (form.step === 'check') {
      goTo('running');
      return;
    }
    if (back || form.step === 'more') {
      setBack(false);
      goTo('check');
      return;
    }
    const at = STEPS.findIndex((s) => s.id === form.step);
    if (at > 0) goTo(STEPS[at - 1]!.id);
  };

  const cancel = () => {
    dropDraft();
    onClose?.();
  };

  if (saved) return <Saving />;

  const step = stepOf(form.step);
  const at = STEPS.findIndex((s) => s.id === form.step);
  const onCheck = form.step === 'check';
  const wrong = Object.keys(errors).length;
  const tools: FormTools = { form, mode, rules: from.rules, example: from.example, saved: from.values, today, errors, notes, set, left, patch: (part) => setForm((f) => ({ ...f, ...part })), jump: (field) => setJump((j) => ({ field, n: j.n + 1 })) };
  const mainWord = onCheck ? (mode === 'edit' ? 'Save' : 'Save and set up') : back || at < 0 || at === STEPS.length - 1 ? 'Check and save' : 'Continue';
  const railStep = (id: StepId, label: string, index: number) => {
    const isDone = index < STEPS.length && index < form.done && !Object.keys(errors).some((f) => screenOf(f) === id);
    const open = index <= form.done;
    const current = id === form.step || (id === 'check' && form.step === 'more');
    return (
      <li key={id}>
        <button
          type="button"
          className={current ? 'nav-item set-step is-active' : 'nav-item set-step'}
          aria-current={current ? 'step' : undefined}
          disabled={!open && !current}
          onClick={() => {
            setBack(false);
            goTo(id);
          }}
        >
          <span className="set-step-mark" aria-hidden="true">
            {isDone ? <IconCheck /> : index < STEPS.length ? index + 1 : ''}
          </span>
          <span className="nav-label">
            {label}
            {isDone && <span className="sr-only">, done</span>}
          </span>
        </button>
      </li>
    );
  };

  return (
    <ToolsProvider value={tools}>
      <div className="app is-setup">
        <nav aria-label="Setup" className="sidebar">
          <div className="brand">HQ</div>
          <ol className="nav">{STEPS.map((s, i) => railStep(s.id, s.title, i))}</ol>
          <ol className="nav set-last">{railStep('check', CHECK.title, STEPS.length)}</ol>
          <p className="side-foot set-foot-note">{mode === 'edit' ? 'Nothing changes until you press Save.' : data.notice ? '' : 'Nothing is sent to anyone until you press “Start sending” at the very end.'}</p>
        </nav>
        <main className="main">
          <form
            className="set-page"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void (onCheck ? save() : next());
            }}
          >
            <header className="set-head">
              <div>
                <h1 ref={title} tabIndex={-1} className="h1">
                  {step.title}
                </h1>
                <p className="page-sub">
                  {at >= 0 && `Step ${at + 1} of ${STEPS.length}. `}
                  {step.sub}
                </p>
              </div>
              {mode === 'edit' &&
                (leaving ? (
                  <div className="set-cancel" role="group" aria-label="Discard your changes?">
                    <span>Discard your changes?</span>
                    <button type="button" className="btn btn-sm" autoFocus onClick={() => setLeaving(false)}>
                      Keep editing
                    </button>
                    <button type="button" className="btn btn-sm" onClick={cancel}>
                      Discard
                    </button>
                  </div>
                ) : (
                  <button type="button" className="btn btn-sm" onClick={() => (dirty ? setLeaving(true) : cancel())}>
                    Cancel
                  </button>
                ))}
            </header>
            {mode === 'first' && data.notice && (
              <p role={data.notice.alert ? 'alert' : 'status'} className={data.notice.alert ? 'set-alert' : 'set-alert is-quiet'}>
                {data.notice.text}
              </p>
            )}
            {from.kitMissing && (
              <p role="alert" className="set-alert">
                {from.kitMissing}
              </p>
            )}
            {mode === 'first' && from.why === 'broken' && <p className="set-alert is-quiet">{WHY.broken}</p>}
            {mode === 'first' && from.why === 'fix' && wrong > 0 && <p className="set-alert is-quiet">{fixLine(wrong)}</p>}
            {mode === 'first' && form.step === 'you' && from.why === 'first' && (
              <p className="set-intro">Five short screens, 10 to 15 minutes. You can change every answer later.</p>
            )}
            {onCheck ? (
              <Check
                onChange={(field) => {
                  setBack(true);
                  goTo(screenOf(field), field);
                }}
              />
            ) : (
              <StepFields step={form.step} />
            )}
            <footer className="set-foot">
              {(back ? !onCheck : at !== 0 && !(onCheck && mode === 'edit')) && (
                <button type="button" className="btn btn-quiet" onClick={goBack}>
                  <IconBack />
                  Back
                </button>
              )}
              <p className="set-foot-say" role="status">
                {trouble ? <span className="set-error">{trouble}</span> : busy && onCheck ? 'HQ writes the autopilot’s instructions. If macOS asks about a folder, click Allow.' : wrong > 0 ? `${wrong === 1 ? 'One answer needs' : `${wrong} answers need`} a correction.` : ''}
              </p>
              <button type="submit" className="btn btn-primary" aria-disabled={busy || undefined} disabled={onCheck && Boolean(from.kitMissing)}>
                {busy && onCheck ? 'Saving…' : mainWord}
              </button>
            </footer>
          </form>
        </main>
      </div>
    </ToolsProvider>
  );
}
