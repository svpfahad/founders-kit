/*
 * The setup screens on their own, with made-up data. Never part of a build of HQ. From hq/web:
 *   VITE_HQ_DEMO=1 npx vite --host 127.0.0.1 --port 5321 --strictPort
 * then http://127.0.0.1:5321/src/setup/demo/index.html ("&theme=dark" for the dark look).
 */
import { type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../tokens.css';
import '../../base.css';
import '../../screens.css';
import '../setup.css';
import type { KitConfig } from '../../../../../scripts/kit-config.mjs';
import type { SetupData, SetupProblem } from '../../../../shared/setup.ts';
import { Sidebar } from '../../components/Sidebar.tsx';
import { PageHeader } from '../../components/ui.tsx';
import type { RouteName } from '../../lib/route.ts';
import { applyThemeParam } from '../../lib/theme.ts';
import { dismissToast, useToast } from '../../lib/toast.ts';
import { answerSetupWith } from '../api.ts';
import type { StepId } from '../fields.ts';
import { dropDraft, keepDraft, startForm, type Mode } from '../form.ts';
import { FirstSteps, SetupGate, useFirstSteps } from '../Gate.tsx';
import { Saving } from '../Saving.tsx';
import { openSetup, useSetup } from '../store.ts';
import { SetupHealth, SetupStrips } from '../Strips.tsx';
import { setIn } from '../values.ts';
import { checklistData, dataWith, FILLED, readyData, rowsWith, task, WORST } from './data.ts';
import { createWorld } from './world.ts';

interface Scene {
  data: SetupData;
  /** The form as if this had been typed. */
  typed?: { values: KitConfig; step: StepId; mode?: Mode; ownLimits?: boolean };
  view?: 'edit' | 'checklist';
  refuse?: SetupProblem[];
  screen?: RouteName;
  only?: ReactNode;
}

const FORM: StepId[] = ['you', 'project', 'people', 'programme', 'running', 'check', 'more'];
const REFUSED: SetupProblem[] = [
  { key: 'venture.segments.1.examples', message: 'Remove <!-- and -->. They cannot be used here.' },
  { key: 'outreachFolder', message: "Choose a folder outside the kit's own folder, so updates never touch your files." },
  { key: 'models.autopilot', message: 'Type a model name, for example claude-sonnet-5-6 or opus.' },
];
const BAD: SetupProblem[] = [
  { key: 'founder.fullName', message: 'This is still the made-up example. Type your own.' },
  { key: 'email.university', message: 'Your Gmail and university addresses must be two different addresses.' },
  { key: 'founder.signature', message: 'Start with a letter or a number, not with a symbol or a list number.' },
  { key: 'venture.segments.0.label', message: 'Fill this in.' },
  { key: 'programme.dueDate', message: 'This date has passed. Type the date your interviews are due.' },
  { key: 'calls.end', message: 'The end of the call hours must be later than the start.' },
  { key: 'neverWriteTo.1', message: 'Type an email address, like name@example.com, or @ and a domain, like @example.com.' },
  { key: 'limits.emailsPer24h', message: 'Type a whole number from 1 to 200.' },
  { key: 'neverRead.0', message: 'Write the folder in full, starting with ~/ or /Users/.' },
];
const worstRows = rowsWith(4).map((r) => ({ ...r, detail: `${r.detail} ${'The task works, but it asks before each step, so its runs would stop and wait for you. '.repeat(2)}` }));

const SCENES: Record<string, Scene> = {
  first: { data: dataWith({}) },
  ...Object.fromEntries(FORM.map((step) => [`empty-${step}`, { data: dataWith({}), typed: { values: dataWith({}).values, step } }])),
  ...Object.fromEntries(FORM.map((step) => [`filled-${step}`, { data: dataWith({}), typed: { values: FILLED, step } }])),
  ...Object.fromEntries(FORM.map((step) => [`worst-${step}`, { data: dataWith({}), typed: { values: WORST, step } }])),
  problems: { data: dataWith({ why: 'fix', values: FILLED, problems: BAD }) },
  'problems-people': { data: dataWith({ why: 'fix', values: FILLED, problems: BAD.slice(3) }) },
  refused: { data: dataWith({}), typed: { values: FILLED, step: 'check' }, refuse: REFUSED },
  broken: { data: dataWith({ why: 'broken', notice: { text: 'HQ cannot read your settings, so it paused the autopilot.', alert: false } }) },
  'not-paused': { data: dataWith({ why: 'broken', notice: { text: 'HQ could not pause the autopilot. Switch its task off in the Claude app.', alert: true } }) },
  'no-kit': { data: dataWith({ kitMissing: 'HQ cannot find the kit’s folder. Run “bash setup.sh” in it once more, then open HQ again.' }), typed: { values: FILLED, step: 'check' } },
  'no-rules': { data: dataWith({ kitMissing: 'HQ cannot find the kit\'s folder, so nothing can be saved here. Run "bash setup.sh" again from where the kit is now.', values: {} as KitConfig, example: {} as KitConfig, rules: {} as SetupData['rules'] }) },
  'own-limits': { data: dataWith({}), typed: { values: setIn(setIn(FILLED, 'limits.emailsPer24h', 180), 'limits.linkedinNewPerDay', 20), step: 'running', ownLimits: true } },
  saving: { data: dataWith({}), only: <Saving /> },
  'saving-late': { data: dataWith({}), only: <Saving waitMs={300} /> },
  'checklist-0': { data: checklistData(0) },
  'checklist-calendar': { data: checklistData(3) },
  'checklist-4': { data: checklistData(4) },
  'checklist-7': { data: checklistData(7) },
  'checklist-worst': { data: { ...checklistData(4, setIn(WORST, 'channels.linkedin', true)), checklist: worstRows } },
  'checklist-again': { data: readyData(), view: 'checklist' },
  ready: { data: readyData({ welcome: true }) },
  outdated: { data: readyData({ task: task({ upToDate: false }) }) },
  'outdated-both': { data: readyData({ welcome: true, task: task({ upToDate: false, sameTimetable: false }) }) },
  'outdated-timetable': { data: readyData({ task: task({ sameTimetable: false }) }) },
  health: { data: readyData(), screen: 'health' },
  edit: { data: readyData(), view: 'edit', screen: 'health' },
  'edit-moved': { data: readyData(), view: 'edit', screen: 'health', typed: { values: setIn(FILLED, 'outreachFolder', '~/Documents/second-try'), step: 'running', mode: 'edit' } },
};

function Toast() {
  const t = useToast();
  return t ? (
    <div className={t.tone === 'error' ? 'toast is-error' : 'toast'} role="status">
      <span className="toast-text">{t.text}</span>
      <button type="button" className="text-btn" onClick={dismissToast}>
        Close
      </button>
    </div>
  ) : null;
}

function Shell({ scene }: { scene: Scene }) {
  const first = useFirstSteps();
  const { data } = useSetup();
  const health = scene.screen === 'health' && window.location.hash !== '#/home';
  return (
    <div className="app">
      <Sidebar current={health ? 'health' : 'home'} />
      <main className="main">
        {health ? (
          <div className="page is-narrow">
            <PageHeader title="Health" />
            <SetupHealth data={data} />
          </div>
        ) : first ? (
          <FirstSteps data={first} ap={null} />
        ) : (
          <div className="page">
            <PageHeader title="Monday 1 March" sub="0 of 15 interviews submitted" />
            <SetupStrips data={data} ap={null} />
            <section className="hero is-empty">
              <p className="hero-empty-title">No call booked</p>
              <p className="hero-empty-line">The rest of Home comes here.</p>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

function List() {
  return (
    <div className="page">
      <h1 className="h1">Setup, every state</h1>
      <ul className="rows">
        {Object.keys(SCENES).map((name) => (
          <li key={name} className="btn-row">
            <a href={`?state=${name}`}>{name}</a>
            <a href={`?state=${name}&theme=dark`}>dark</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

applyThemeParam();
const params = new URLSearchParams(window.location.search);
const name = params.get('state') ?? '';
const scene = SCENES[name];
if (scene) {
  answerSetupWith(createWorld(scene.data, scene.refuse));
  // "&keep=1": as after a reload of the window, with what was typed in it.
  if (!params.has('keep')) {
    dropDraft();
    openSetup(scene.view ?? null);
    if (scene.typed) {
      const { values, step, mode = 'first', ownLimits } = scene.typed;
      const form = startForm({ ...scene.data, values }, 'first');
      keepDraft({ ...form, step, ownLimits: ownLimits ?? form.ownLimits, done: name.startsWith('empty') ? Math.max(0, FORM.indexOf(step)) : 5 }, scene.data, mode);
    }
  }
}
createRoot(document.getElementById('root')!).render(
  scene ? (
    <>
      {scene.only ?? (
        <SetupGate>
          <Shell scene={scene} />
        </SetupGate>
      )}
      <Toast />
    </>
  ) : (
    <List />
  ),
);
