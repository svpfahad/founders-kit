/**
 * The first-run setup: its state, saving, the checklist and its buttons. Everything it needs from
 * the rest of HQ is passed in (see wire.ts for the real ones), so it can be tried on a made-up
 * home folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { MiddlewareHandler } from 'hono';
import type { KitConfig, KitRules } from '../../../../scripts/kit-config.mjs';
import type { SetupCheck, SetupData, SetupProblem, SetupState, SetupTask } from '../../../shared/setup.ts';
import type { AutopilotNotice, Badge, CalendarStatus, HealthData, Settings } from '../../../shared/types.ts';
import { plainError } from '../auth.ts';
import { SourceError } from '../lib/files.ts';
import { fileDigest, sameFolder } from '../lib/path.ts';
import { riyadhDate } from '../lib/time.ts';
import type { TaskRecord } from '../readers/tasks.ts';
import { buildChecklist } from './checklist.ts';
import { FOLDER_KEY, holdPaused, pauseForMove, pauseOnly, planAtSave, planAtStart, type ControlSeed, type Move, type Plan, type Store } from './control-first.ts';
import {
  fileSignature,
  keepBefore,
  LinkInTheWay,
  prepareSettingsFolder,
  pruneBefore,
  reachFolder,
  readSettings,
  removeQuietly,
  SETTINGS_MAX_BYTES,
  writeTemporary,
  writeWhole,
  type Settings as SettingsFile,
} from './files.ts';
import { folderInUse } from './folder-use.ts';
import { kitSignature, loadKit, runRender, type KitLookup, type LoadedKit, type RenderResult } from './kit.ts';
import * as say from './messages.ts';
import { quietBadge, quietHealth, type QuietInput } from './quiet.ts';
import { namedFolders, NO_TASK_FACTS, readRendered, taskFacts, withInstructions } from './task.ts';
import { emptyValues, shapeLike } from './values.ts';

export interface SetupDeps {
  /** The home folder HQ works with. */
  home: string;
  /** The kit's settings file. */
  settingsFile: string;
  /** Where the installer said the kit is, or null. */
  kitRoot: () => string | null;
  /** HQ's own short check of a settings file ("" when usable), for when the kit's folder is gone. */
  basicProblem: (file: string) => string;
  now: () => Date;
  /** HQ's own database. */
  store: Store;
  renderControl: (stored: ControlSeed, now: Date) => string;
  engine: () => QuietInput['engine'];
  calendar: () => Pick<CalendarStatus, 'state' | 'message'>;
  /** The Claude app's timetable. Throws SourceError with a sentence. */
  tasks: () => TaskRecord[];
  taskId: string;
  /** Writes a task's instructions through HQ's guarded path, keeping a dated backup. */
  saveTaskText: (file: string, text: string) => void;
  /** Whether the autopilot is paused in HQ. */
  paused: () => boolean;
  resume: () => void;
  /** Throws SourceError when this copy of HQ may change nothing. */
  mayChange: () => void;
  settings: () => Settings;
  version: string;
  audit: (action: string, detail?: string) => void;
  /** Tells open screens to fetch again. */
  changed: () => void;
  /** Ends the server, so that the HQ app starts it again with the new settings. */
  restart: () => void;
  /** Brings Chrome to the front, with one of HQ's own pages when it is asked for by name. False when it did not open. */
  openChrome: (page?: string) => Promise<boolean>;
  /** The digest of the settings file as config.ts read it. Without it, as it is now. */
  startedWith?: string;
  /** How often to look for settings changed by something else. */
  watchMs?: number;
  /** The least time from one restart to the next that a changed file causes. */
  restartGapMs?: number;
  /** Asks macOS for the outreach folder off the main thread. */
  reach?: (folder: string) => Promise<'ok' | 'waiting' | 'denied'>;
  restartDelayMs?: number;
  renderTimeoutMs?: number;
}

export type SaveAnswer =
  | { status: 200; body: { saved: true } }
  | { status: 422; body: { problems: SetupProblem[] } }
  | { status: 400 | 409 | 500 | 503; body: ReturnType<typeof plainError> };

export class SetupRefusal extends Error {
  readonly code: string;
  readonly status: 400 | 409 | 500 | 503;
  constructor(code: string, message: string, status: 400 | 409 | 500 | 503 = 409) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

interface Progress {
  accounts: boolean;
  started: boolean;
  closed: boolean;
  welcome: boolean;
  taskSeenAt: string | null;
  noCalendar?: boolean;
}

/** How long macOS's question about a folder may stay unanswered before saving gives up. */
const FOLDER_WAIT_MS = 45_000;
/** The same for a pause while there are no usable settings: a request waits for it. */
const HOLD_WAIT_MS = 2_000;
const PROGRESS_KEY = 'setup.progress';
const RESTART_KEY = 'setup.lastRestart';
const WATCH_MS = 3_000;
/** The HQ app gives up after five exits in a minute. */
const RESTART_GAP_MS = 16_000;
const NEW_PROGRESS: Progress = { accounts: false, started: false, closed: false, welcome: false, taskSeenAt: null };

/** What the settings file and the kit's checks say right now. */
export interface Evaluation {
  needed: boolean;
  why: SetupData['why'];
  problems: SetupProblem[];
  file: SettingsFile;
  /** The saved settings with what an update added, or null without a readable file. */
  config: KitConfig | null;
  kit: LoadedKit | null;
  kitMissing: string;
  /** The outreach folder as a full path, or "" when there is none to use. */
  folder: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function folderOf(value: unknown, home: string): string {
  if (typeof value !== 'string' || value === '') return '';
  const full = value === '~' || value.startsWith('~/') ? path.join(home, value.slice(1)) : value;
  return path.isAbsolute(full) ? path.resolve(full) : '';
}

export class Setup {
  readonly deps: SetupDeps;
  private lookup: KitLookup = { kit: null, missing: say.KIT_NOT_FOUND };
  private lookupSignature: string | null | undefined;
  private cached: { key: string; value: Evaluation } | null = null;
  /** The settings file this server works with, and a changed one not yet acted on. */
  private readonly startedWith: string;
  private seen: string | null = null;
  private saving = false;
  private restarting = false;
  private lastNeeded = true;
  private booting: Promise<void> = Promise.resolve();
  /** macOS has answered for the folders, so that a read cannot freeze the server. */
  private answered = false;
  /** Whether the autopilot is held paused because there are no usable settings. none: HQ knows of no autopilot. */
  private held: 'none' | 'paused' | 'failed' = 'none';
  /** A save made while setup was needed has paused the autopilot, and the restart is on its way. */
  private savedPaused = false;
  private readonly reached = new Set<string>();
  private watching: NodeJS.Timeout | null = null;

  constructor(deps: SetupDeps) {
    this.deps = deps;
    this.startedWith = deps.startedWith ?? fileDigest(deps.settingsFile);
  }

  /** True when the settings file is no longer the one this server works with. */
  private stale(): boolean {
    return fileDigest(this.deps.settingsFile) !== this.startedWith;
  }

  /* ---------------- state ---------------- */

  async evaluate(): Promise<Evaluation> {
    const root = this.deps.kitRoot();
    const signature = kitSignature(root);
    if (this.lookupSignature === undefined || signature !== this.lookupSignature) {
      this.lookup = await loadKit(root);
      this.lookupSignature = signature;
      this.cached = null;
    }
    const key = `${fileSignature(this.deps.settingsFile)}|${riyadhDate(this.deps.now())}|${signature}`;
    let value = this.cached?.key === key ? this.cached.value : this.judge();
    // A file that just turned unreadable may be half written: what was known holds meanwhile.
    if (value.file.kind === 'broken' && this.cached && this.stale()) value = this.cached.value;
    else this.cached = { key, value };
    this.lastNeeded = value.needed;
    if (value.needed) await this.hold();
    else if (value.file.kind !== 'broken' && !this.stale()) this.held = 'none';
    return value;
  }

  /**
   * Without settings HQ can use there is no screen to steer the autopilot from, so HQ pauses it: the
   * folder it knows from its database, and the folders the task's text names. Done again at every
   * look, so that nothing starts it meanwhile.
   */
  private async hold(): Promise<void> {
    // A save pauses by itself, and after it this server writes nothing more.
    if (!this.answered || this.saving || this.restarting) return;
    const own = this.deps.store.get<string>(FOLDER_KEY, '');
    const { named, unnamed } = this.taskNames(own);
    if (own === '' && named.length === 0) {
      this.held = unnamed ? 'failed' : 'none';
      return;
    }
    try {
      this.deps.mayChange();
      for (const folder of [own, ...named]) if (folder !== '' && !(await this.reach(folder, HOLD_WAIT_MS))) throw new Error('macOS has not answered');
      if (this.saving || this.restarting) return;
      const held = holdPaused(this.deps, { own, named, now: this.deps.now() });
      this.held = unnamed ? 'failed' : held;
    } catch {
      this.held = 'failed';
    }
  }

  /** Whether macOS lets HQ use a folder. Asked off the main thread, once. */
  private async reach(folder: string, wait: number): Promise<boolean> {
    if (this.reached.has(folder)) return true;
    const ok = (await (this.deps.reach?.(folder) ?? reachFolder(folder, wait))) === 'ok';
    if (ok) this.reached.add(folder);
    return ok;
  }

  /** The other folders whose control file the autopilot's task reads. `unnamed`: the task is on, and its text names none at all. */
  private taskNames(own: string): { named: string[]; unnamed: boolean } {
    try {
      const record = this.deps.tasks().find((task) => task.id === this.deps.taskId);
      if (!record) return { named: [], unnamed: false };
      const folders = namedFolders(record, this.deps.home);
      return { named: (folders ?? []).filter((folder) => own === '' || !sameFolder(folder, own)), unnamed: folders === null && record.enabled };
    } catch {
      return { named: [], unnamed: false };
    }
  }

  /** At setup: a task from before may still read another folder. That one is paused too, as well as it can be. */
  private async pauseNamed(own: string): Promise<void> {
    for (const folder of this.taskNames(own).named) {
      if (!(await this.reach(folder, HOLD_WAIT_MS)) || !pauseOnly(folder)) console.error('[hq] setup: the control file the task reads could not be paused');
    }
  }

  /** The sentence about it, for the setup screens and the menu bar. */
  private notice(why: SetupData['why']): AutopilotNotice | null {
    if (this.held === 'failed') return { text: say.NOT_PAUSED, alert: true };
    if (this.held === 'none') return null;
    // Set up, and never started: nothing was running, and nothing is.
    const control = this.deps.store.get<{ paused?: { by?: string } | null } | null>('control', null);
    if (control !== null && !this.progress().started && control.paused?.by !== 'settings') return null;
    return { text: why === 'fix' ? say.PAUSED_TO_CORRECT : say.PAUSED_UNREADABLE, alert: false };
  }

  private judge(): Evaluation {
    const { kit, missing: kitMissing } = this.lookup;
    const file = readSettings(this.deps.settingsFile);
    const out: Evaluation = { needed: true, why: null, problems: [], file, config: null, kit, kitMissing, folder: '' };
    if (file.kind === 'missing') return { ...out, why: 'first' };
    if (file.kind === 'broken') return { ...out, why: 'broken', problems: [{ key: '', message: say.FILE_BROKEN }] };
    out.config = file.data as unknown as KitConfig;
    out.folder = folderOf(file.data.outreachFolder, this.deps.home);
    if (kit === null) {
      // Normal use needs only the settings file, not the kit's folder.
      const usable = this.deps.basicProblem(this.deps.settingsFile) === '';
      return usable ? { ...out, needed: false } : { ...out, why: 'fix' };
    }
    try {
      const completed = kit.module.completeConfig(file.data, kit.example).config;
      // Judged as of the day it was saved: a due date that passes later does not close HQ.
      const now = this.deps.now();
      const day = riyadhDate(file.modified < now ? file.modified : now);
      const problems = [...this.check(kit, completed, day).problems];
      if (completed.hq === false) problems.push({ key: 'hq', message: say.WITHOUT_HQ });
      return { ...out, config: completed, needed: problems.length > 0, why: problems.length > 0 ? 'fix' : null, problems };
    } catch {
      return { ...out, why: 'fix', problems: [{ key: '', message: say.FILE_BROKEN }] };
    }
  }

  private check(kit: LoadedKit, config: unknown, today: string): SetupCheck {
    return kit.module.validateConfig(config, { kitRoot: kit.root, home: this.deps.home, today, example: kit.example });
  }

  /** True while only the setup screens may be used. */
  async needed(): Promise<boolean> {
    return (await this.evaluate()).needed;
  }

  /** The last answer of `needed`, for timers that cannot wait. */
  get quiet(): boolean {
    return this.lastNeeded;
  }

  private progress(): Progress {
    return { ...NEW_PROGRESS, ...this.deps.store.get<Partial<Progress>>(PROGRESS_KEY, {}) };
  }

  private note(change: Partial<Progress>): void {
    this.deps.store.set(PROGRESS_KEY, { ...this.progress(), ...change });
  }

  private state(evaluation: Evaluation): SetupState {
    if (evaluation.needed) return 'needed';
    return this.progress().closed ? 'ready' : 'checklist';
  }

  async data(): Promise<SetupData> {
    await this.booting;
    const evaluation = await this.evaluate();
    const { kit } = evaluation;
    let values = (evaluation.config ?? {}) as KitConfig;
    if (kit) {
      const empty = emptyValues(kit.example);
      values = evaluation.config ? (shapeLike(empty, evaluation.config) as KitConfig) : empty;
    }
    const base = {
      why: evaluation.why,
      values,
      example: (kit?.example ?? {}) as KitConfig,
      rules: (kit?.module.RULES ?? {}) as KitRules,
      problems: evaluation.problems,
      kitMissing: evaluation.kitMissing,
      messages: kit
        ? { finish: say.finishMessage(kit.root), refresh: say.refreshMessage(kit.root) }
        : { finish: '', refresh: '' },
      welcome: this.progress().welcome,
    };
    if (evaluation.needed) return { ...base, state: 'needed', notice: this.notice(evaluation.why), checklist: [], task: NO_TASK_FACTS, welcome: false };
    const { checklist, task } = this.checklist(evaluation);
    return { ...base, state: this.state(evaluation), notice: null, checklist, task };
  }

  private checklist(evaluation: Evaluation): { checklist: SetupData['checklist']; task: SetupTask } {
    const config = evaluation.config as KitConfig;
    const { folder } = evaluation;
    const now = this.deps.now();
    let record: TaskRecord | undefined;
    let taskProblem = '';
    try {
      record = this.deps.tasks().find((task) => task.id === this.deps.taskId);
    } catch (error) {
      taskProblem = error instanceof SourceError ? error.plain : '';
    }
    const task = taskFacts(record, folder, config, now);
    let progress = this.progress();
    if (record && !record.createdAt && progress.taskSeenAt === null) {
      this.note({ taskSeenAt: now.toISOString() });
      progress = this.progress();
    }
    const since = !record ? null : (record.createdAt ?? (progress.taskSeenAt ? new Date(progress.taskSeenAt) : null));
    const checklist = buildChecklist({
      folder,
      config,
      engine: this.deps.engine(),
      calendar: this.deps.calendar(),
      noCalendar: progress.noCalendar === true,
      taskInFolder: this.taskInFolder(evaluation, record),
      task,
      taskEnabled: record?.enabled === true,
      taskProblem,
      rendered: readRendered(folder) !== null,
      taskSince: since,
      accounts: progress.accounts,
      sending: progress.started || !this.deps.paused(),
      paused: this.deps.paused(),
    });
    return { checklist, task };
  }

  /** false only when HQ can read the task's folder and it is another one than the outreach folder. */
  private taskInFolder(evaluation: Evaluation, record: TaskRecord | undefined): boolean {
    const named = record?.cwd ? (evaluation.kit?.module.expandFolder(record.cwd, this.deps.home) ?? null) : null;
    return named === null || sameFolder(named, evaluation.folder);
  }

  quietHealth(): HealthData {
    return quietHealth(this.quietInput());
  }

  quietBadge(): Badge {
    return quietBadge(this.quietInput());
  }

  private quietInput(): QuietInput {
    return { now: this.deps.now(), engine: this.deps.engine(), settings: this.deps.settings(), version: this.deps.version, notice: this.notice(this.cached?.value.why ?? null) };
  }

  /** While setup is needed, every other request of the screens is refused. */
  gate(): MiddlewareHandler {
    const open = /^\/api\/(setup|health|events|meta|badge|hello)(\/|$)/;
    // Pausing is always safe, and opening an app changes no file.
    const safe = /^\/api\/(autopilot\/pause$|engine\/)/;
    return async (c, next) => {
      if (c.req.path.startsWith('/api/') && !open.test(c.req.path)) {
        await this.booting;
        const changes = c.req.method !== 'GET' && c.req.method !== 'HEAD' && !safe.test(c.req.path);
        // Saved, and about to end: the rest of HQ still holds the old folder.
        if (this.restarting && !safe.test(c.req.path)) return c.json(plainError('restarting', say.RESTARTING), 503);
        const needed = await this.needed();
        // Pause goes through wherever HQ knows a folder. Nothing else does, Resume least of all.
        if (c.req.path === '/api/autopilot/pause' && (needed || this.savedPaused)) {
          if (this.savedPaused || this.held === 'paused') return c.json({ paused: true });
          if (this.held === 'failed') return c.json(plainError('not_paused', say.NOT_PAUSED), 500);
        }
        if (needed) return c.json(plainError('setup_needed', say.SETUP_NEEDED), 409);
        const refusal = changes ? this.changeRefusal() : null;
        if (refusal) return c.json(plainError(refusal.code, refusal.message), 503);
      }
      await next();
      if (c.req.path === '/api/autopilot/pause' && c.res.ok) await this.pauseElsewhere();
    };
  }

  /** Health and the menu bar's poll answer without reading any folder while setup is needed. */
  quietAnswers(): MiddlewareHandler {
    return async (c, next) => {
      const badge = c.req.path === '/api/badge';
      if (badge || c.req.path === '/api/health' || c.req.path === '/api/health/recheck') {
        await this.booting;
        if (this.restarting || (await this.needed())) return c.json(badge ? this.quietBadge() : this.quietHealth());
      }
      await next();
    };
  }

  /**
   * After a Pause: when the settings file already names another folder than the one this server
   * writes to, the control file there is paused too.
   */
  async pauseElsewhere(): Promise<void> {
    if (!this.stale()) return;
    const file = readSettings(this.deps.settingsFile);
    const { kit } = await this.evaluate();
    if (file.kind !== 'read' || !kit) return;
    const named = (file.data as { outreachFolder?: unknown } | null)?.outreachFolder;
    const folder = typeof named === 'string' ? kit.module.expandFolder(named, this.deps.home) : null;
    const current = this.deps.store.get<string>(FOLDER_KEY, '');
    if (folder === null || current === '' || sameFolder(folder, current)) return;
    try {
      pauseForMove(this.deps, { folders: [folder], channels: undefined, now: this.deps.now() });
    } catch {
      console.error('[hq] setup: the control file in the other folder could not be paused');
    }
  }

  /** Why nothing may be changed just now, or null. */
  private changeRefusal(): { code: string; message: string } | null {
    if (this.restarting) return { code: 'restarting', message: say.RESTARTING };
    if (this.saving) return { code: 'busy', message: say.BUSY };
    if (!this.stale()) return null;
    return readSettings(this.deps.settingsFile).kind === 'broken'
      ? { code: 'settings_unreadable', message: say.SETTINGS_UNREADABLE }
      : { code: 'restarting', message: say.RESTARTING };
  }

  private refuseWhileChanging(): void {
    const refusal = this.changeRefusal();
    if (refusal) throw new SetupRefusal(refusal.code, refusal.message, 503);
  }

  /* ---------------- the start of the server ---------------- */

  /**
   * Once macOS has answered: records a first start as paused, before anything else reads or
   * writes, and from then on watches the settings file. Resolves to whether setup is needed.
   * Never rejects.
   */
  boot(macAnswers: () => Promise<void>): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      await macAnswers();
      this.answered = true;
      (await this.firstStart()).write();
      return this.needed();
    };
    const result = run().catch((error: unknown) => {
      console.error('[hq] setup: the start failed:', error instanceof Error ? error.name : 'unknown error');
      return true;
    });
    this.booting = result.then(() => {
      this.watching = setInterval(() => this.look(), this.deps.watchMs ?? WATCH_MS);
      this.watching.unref();
    });
    return result;
  }

  /**
   * One look at the settings file. HQ never goes on with other settings than the file's: once a
   * changed file has held still for one look and can be read, the server starts again.
   */
  look(): void {
    if (this.saving || this.restarting) return;
    const now = fileDigest(this.deps.settingsFile);
    if (now === this.startedWith) {
      this.seen = null;
      return;
    }
    if (now !== this.seen) {
      this.seen = now;
      return;
    }
    // Broken, also after one more look: HQ goes on with what it knows, and nothing is sent meanwhile.
    if (readSettings(this.deps.settingsFile).kind === 'broken') {
      const before = this.held;
      void this.hold().then(() => this.held !== before && this.deps.changed());
      return;
    }
    const since = this.deps.now().getTime() - this.deps.store.get<number>(RESTART_KEY, 0);
    if (since >= 0 && since < (this.deps.restartGapMs ?? RESTART_GAP_MS)) return;
    this.restartSoon();
  }

  /** HQ's database was damaged while the server ran: a new server starts with a new one, paused. */
  databaseLost(): void {
    this.restartSoon();
  }

  async openChrome(page?: unknown): Promise<{ shown: boolean }> {
    this.deps.audit('setup.chrome');
    return { shown: await this.deps.openChrome(typeof page === 'string' ? page : undefined) };
  }

  /* ---------------- first start ---------------- */

  /**
   * For the start of the server. Records at once, in HQ's database, that a first start is paused;
   * `write` then puts the control file into the outreach folder (call it once macOS has answered).
   * Does nothing while setup is needed.
   */
  async firstStart(): Promise<{ write(): void }> {
    const evaluation = await this.evaluate();
    const nothing = { write: (): void => undefined };
    if (evaluation.needed || evaluation.folder === '') return nothing;
    try {
      this.deps.mayChange();
    } catch {
      return nothing;
    }
    const plan = planAtStart(this.deps, { folder: evaluation.folder, channels: evaluation.config?.channels, now: this.deps.now() });
    if (plan === null) return nothing;
    plan.commit();
    if (plan.fresh) this.note({ ...NEW_PROGRESS });
    await this.pauseNamed(evaluation.folder);
    this.deps.audit(plan.fresh ? 'setup.first_start' : 'setup.moved');
    return {
      write: (): void => {
        try {
          plan.write();
        } catch {
          // HQ's state says paused, and control.ts writes the file again when it can.
          console.error('[hq] setup: the control file could not be written at start');
        }
      },
    };
  }

  /* ---------------- checking and saving ---------------- */

  /** The settings as they would be saved. HQ is what runs, so "hq" is always on. */
  private candidate(kit: LoadedKit, values: unknown): KitConfig {
    if (!isObject(values)) throw new SetupRefusal('bad_request', say.BAD_REQUEST, 400);
    return kit.module.completeConfig({ ...values, hq: true }, kit.example).config;
  }

  async checkValues(values: unknown): Promise<SetupCheck> {
    const evaluation = await this.evaluate();
    const { kit, kitMissing } = evaluation;
    if (!kit) throw new SetupRefusal('kit_missing', kitMissing);
    return this.checkNew(kit, this.candidate(kit, values), evaluation);
  }

  /** The kit's checks, and HQ's own: a folder in use is not exchanged for another here. */
  private checkNew(kit: LoadedKit, config: KitConfig, evaluation: Evaluation): SetupCheck {
    const { problems, warnings } = this.check(kit, config, riyadhDate(this.deps.now()));
    const next = kit.module.expandFolder(config.outreachFolder, this.deps.home);
    const old = evaluation.folder || this.deps.store.get<string>(FOLDER_KEY, '');
    if (next === null || old === '' || problems.some((p) => p.key === 'outreachFolder') || sameFolder(old, next) || !folderInUse(old)) {
      return { problems, warnings };
    }
    return { problems: [...problems, { key: 'outreachFolder', message: say.FOLDER_IN_USE }], warnings };
  }

  async save(values: unknown): Promise<SaveAnswer> {
    const refuse = (status: 400 | 409 | 500 | 503, code: string, message: string): SaveAnswer => ({ status, body: plainError(code, message) });
    // Before anything that waits: of two saves at once, the second finds the first one here.
    if (this.saving || this.restarting) return refuse(409, 'busy', say.BUSY);
    const changing = this.changeRefusal();
    if (changing) return refuse(503, changing.code, changing.message);
    this.saving = true;
    let answer: SaveAnswer;
    try {
      answer = await this.saveNow(values);
    } catch (error) {
      if (error instanceof SetupRefusal) answer = refuse(error.status, error.code, error.message);
      else if (error instanceof SourceError) answer = refuse(409, 'not_saved', error.plain);
      else if (error instanceof LinkInTheWay) {
        answer = refuse(409, 'link', error.what === 'folder' ? say.SETTINGS_FOLDER_LINK : say.SETTINGS_FILE_LINK);
      } else {
        // Only the kind of failure: its message could hold a path or a value that was typed.
        console.error('[hq] setup save failed:', (error as NodeJS.ErrnoException).code ?? (error as Error).name);
        answer = refuse(500, 'not_saved', say.SETTINGS_NOT_WRITTEN);
      }
    } finally {
      this.saving = false;
    }
    if (answer.status === 200) this.restartSoon();
    return answer;
  }

  private restartSoon(): void {
    if (this.restarting) return;
    this.restarting = true;
    if (this.watching) clearInterval(this.watching);
    this.deps.store.set(RESTART_KEY, this.deps.now().getTime());
    // After the answer is out.
    setTimeout(() => this.deps.restart(), this.deps.restartDelayMs ?? 200);
  }

  private async saveNow(values: unknown): Promise<SaveAnswer> {
    const { deps } = this;
    deps.mayChange();
    const before = await this.evaluate();
    const { kit } = before;
    if (!kit) throw new SetupRefusal('kit_missing', before.kitMissing);
    const config = this.candidate(kit, values);
    const now = deps.now();
    const { problems } = this.checkNew(kit, config, before);
    if (problems.length > 0) return this.refused(problems);
    const folder = kit.module.expandFolder(config.outreachFolder, deps.home) ?? '';
    const file = deps.settingsFile;

    prepareSettingsFolder(file);
    const previous = before.file.kind === 'missing' ? null : fs.readFileSync(file);
    const text = `${JSON.stringify(config, null, 2)}\n`;
    // A file HQ could not read back would look damaged at the next start.
    if (Buffer.byteLength(text) > SETTINGS_MAX_BYTES) throw new SetupRefusal('too_large', say.TOO_LARGE);
    const temp = writeTemporary(file, text);
    try {
      const reach = await (deps.reach?.(folder) ?? reachFolder(folder, FOLDER_WAIT_MS));
      if (reach !== 'ok') {
        throw new SetupRefusal(`folder_${reach}`, reach === 'waiting' ? say.FOLDER_WAITING : say.FOLDER_DENIED);
      }
      const timeoutMs = deps.renderTimeoutMs ?? 60_000;
      const trial = await runRender(kit.root, temp, { home: deps.home, timeoutMs, check: true });
      if (trial.kind !== 'ok') return this.renderTrouble(trial);

      const backup = previous === null ? null : keepBefore(file, previous, now);
      // Another folder: everything that reads either one is paused before the settings name the new one.
      const left = [before.folder, deps.store.get<string>(FOLDER_KEY, '')].filter((old) => old !== '' && !sameFolder(old, folder));
      let move: Move | null = null;
      if (left.length > 0) {
        try {
          move = pauseForMove(deps, { folders: [...new Set(left), folder], channels: config.channels, now });
        } catch {
          if (backup) removeQuietly(backup);
          throw new SetupRefusal('not_saved', say.PAUSE_NOT_WRITTEN, 500);
        }
      }
      try {
        fs.renameSync(temp, file);
      } catch (error) {
        move?.undo();
        throw error;
      }
      /** Puts the earlier state of the settings file back, after something failed. */
      const undo = async (): Promise<void> => {
        try {
          if (previous === null) fs.unlinkSync(file);
          else writeWhole(file, previous, 0o600);
        } catch {
          throw new SetupRefusal('not_put_back', say.notPutBack(backup ? path.basename(backup) : ''), 500);
        }
        if (backup) removeQuietly(backup);
        move?.undo();
        // The rendered files follow the earlier settings again, as far as they can.
        if (previous !== null) await runRender(kit.root, file, { home: deps.home, timeoutMs, check: false });
      };

      const done = await runRender(kit.root, file, { home: deps.home, timeoutMs, check: false });
      if (done.kind !== 'ok') {
        await undo();
        return this.renderTrouble(done);
      }

      let plan: Plan;
      try {
        plan = planAtSave(deps, {
          folder,
          oldFolder: before.folder || null,
          wasNeeded: before.needed,
          channels: config.channels,
          now,
        });
        plan.write();
      } catch {
        await undo();
        throw new SetupRefusal('not_saved', say.PAUSE_NOT_WRITTEN, 500);
      }
      plan.commit();
      if (plan.fresh) this.note({ ...NEW_PROGRESS });
      // Paused, and "Start sending" is the one way to go on.
      else if (move || before.needed) this.note({ started: false, closed: false, welcome: false });
      this.savedPaused = before.needed;
      await this.pauseNamed(folder);
      pruneBefore(file);
      this.cached = null;
      deps.audit('setup.save', plan.fresh || move || before.needed ? 'paused' : 'kept');
      return { status: 200, body: { saved: true } };
    } finally {
      removeQuietly(temp);
    }
  }

  private refused(problems: SetupProblem[]): SaveAnswer {
    // The names of the settings only, never their values.
    console.error('[hq] setup: settings refused:', problems.map((problem) => problem.key || '(file)').join(', '));
    return { status: 422, body: { problems } };
  }

  private renderTrouble(result: RenderResult): SaveAnswer {
    if (result.kind === 'refused') return this.refused(result.problems);
    if (result.kind === 'slow') {
      console.error('[hq] setup: render.mjs took too long');
      return { status: 500, body: plainError('render_slow', say.RENDER_SLOW) };
    }
    console.error('[hq] setup: render.mjs failed:', result.kind === 'failed' ? result.why : result.kind);
    return { status: 500, body: plainError('render_failed', say.RENDER_FAILED) };
  }

  /* ---------------- the checklist's buttons ---------------- */

  private async usable(): Promise<Evaluation> {
    const evaluation = await this.evaluate();
    if (evaluation.needed) throw new SetupRefusal('setup_needed', say.SETUP_NEEDED);
    return evaluation;
  }

  async accounts(done: unknown): Promise<SetupData> {
    if (typeof done !== 'boolean') throw new SetupRefusal('bad_request', say.BAD_REQUEST, 400);
    await this.usable();
    this.refuseWhileChanging();
    this.note({ accounts: done });
    this.deps.changed();
    return this.data();
  }

  /** "Go on without it", and back again. */
  async calendar(skip: unknown): Promise<SetupData> {
    if (typeof skip !== 'boolean') throw new SetupRefusal('bad_request', say.BAD_REQUEST, 400);
    await this.usable();
    this.refuseWhileChanging();
    this.note({ noCalendar: skip });
    this.deps.changed();
    return this.data();
  }

  /** Puts the rendered instructions into the task that exists. Never makes a task. */
  async updateTask(): Promise<SetupData> {
    const { folder } = await this.usable();
    this.refuseWhileChanging();
    this.deps.mayChange();
    const record = this.deps.tasks().find((task) => task.id === this.deps.taskId);
    if (!record) throw new SetupRefusal('no_task', say.NO_TASK);
    const rendered = readRendered(folder);
    if (rendered === null) throw new SetupRefusal('no_instructions', say.NO_INSTRUCTIONS);
    this.deps.saveTaskText(record.file, withInstructions(record.file, rendered));
    this.deps.audit('setup.task');
    this.deps.changed();
    return this.data();
  }

  /** "Start sending": resumes the autopilot and finishes the checklist. */
  async start(): Promise<SetupData> {
    await this.usable();
    this.refuseWhileChanging();
    this.deps.mayChange();
    const before = await this.data();
    if (this.progress().started) return before;
    const open = before.checklist.find((row) => row.id !== 'start' && !row.done);
    if (open) throw new SetupRefusal('not_ready', say.notReady(open.title));
    // Noted first: the resume itself is refused while "Start sending" has never been pressed.
    const earlier = this.progress();
    this.note({ started: true, closed: true, welcome: true });
    try {
      this.deps.resume();
    } catch (error) {
      this.note(earlier);
      throw error;
    }
    this.deps.audit('setup.start');
    this.deps.changed();
    return this.data();
  }

  async close(what: unknown): Promise<SetupData> {
    if (what !== 'checklist' && what !== 'welcome') throw new SetupRefusal('bad_request', say.BAD_REQUEST, 400);
    await this.usable();
    this.refuseWhileChanging();
    this.note(what === 'checklist' ? { closed: true } : { welcome: false });
    this.deps.changed();
    return this.data();
  }
}

export function createSetup(deps: SetupDeps): Setup {
  return new Setup(deps);
}
