/**
 * The first start after setup: PAUSED, with the switches of the settings, never running by
 * default. HQ's control state lives in HQ's database (control.ts reads it from there) and the
 * control file in the outreach folder is written from it.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { KitConfig } from '../../../../scripts/kit-config.mjs';
import type { ChannelId, Iso, PauseCause } from '../../../shared/types.ts';
import { said } from '../control.ts';
import { NEW_DATABASE_KEY } from '../db.ts';
import { fileDigest, sameFolder } from '../lib/path.ts';
import { toIso } from '../lib/time.ts';
import { LinkInTheWay, lstatOrNull, writeWhole } from './files.ts';

/** The state control.ts keeps under the key "control". */
export interface ControlSeed {
  paused: null | { until: Iso | null; askedAt: Iso; by?: PauseCause };
  channels: Record<ChannelId, { on: boolean; changedAt: Iso | null }>;
  notes: Array<{ id: string; text: string; sentAt: Iso; need?: { id: string; version: string } }>;
  ticks: Array<{ id: string; label: string; at: Iso }>;
  forms: Array<{
    no: string;
    date: string;
    who: string;
    id: string;
    at: Iso;
    readAt: Iso | null;
    undoneAt: Iso | null;
    refusedAt: Iso | null;
    droppedAt: Iso | null;
  }>;
  /** The clicks on "Didn't come". What an HQ from before that button stored has none. */
  misses?: ControlSeed['forms'];
}

export interface Store {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

export interface ControlDeps {
  store: Store;
  renderControl: (stored: ControlSeed, now: Date) => string;
}

/** Which outreach folder the stored control state belongs to. */
export const FOLDER_KEY = 'setup.controlFolder';

const digest = (text: string): string => createHash('sha256').update(text).digest('hex');
const controlFile = (folder: string): string => path.join(folder, 'dashboard-control.md');

/** Paused until the founder resumes; a pause that already has no end keeps its time. */
const withoutEnd = (paused: ControlSeed['paused'], now: Date, by?: PauseCause): NonNullable<ControlSeed['paused']> =>
  paused && paused.until === null ? paused : { until: null, askedAt: toIso(now), ...(by ? { by } : {}) };

export function pausedSeed(channels: Partial<KitConfig['channels']> | undefined, now: Date, by?: PauseCause): ControlSeed {
  const sw = (on: unknown) => ({ on: on === true, changedAt: null });
  return {
    paused: withoutEnd(null, now, by),
    channels: { linkedin: sw(channels?.linkedin), email: sw(channels?.email), whatsapp: sw(channels?.whatsapp) },
    notes: [],
    ticks: [],
    forms: [],
    misses: [],
  };
}

const stored = (store: Store): ControlSeed | null => {
  const value = store.get<Partial<ControlSeed> | null>('control', null);
  return value && typeof value === 'object' && value.channels ? (value as ControlSeed) : null;
};

/** With nothing known yet: why HQ starts paused, when it is because of a damaged database. */
const newDatabase = (store: Store): PauseCause | undefined => (store.get(NEW_DATABASE_KEY, false) ? 'database' : undefined);

/** True when a control file stops the autopilot until somebody changes it. One that is missing does. */
function stops(folder: string): boolean {
  const file = controlFile(folder);
  try {
    if (lstatOrNull(file) === null) return true;
    const { running, until } = said(fs.readFileSync(file, 'utf8'));
    return !running && until === null;
  } catch {
    return false;
  }
}

/**
 * Pauses a folder that is not HQ's own, but that the text of the autopilot's task names. Only its
 * "Autopilot:" line changes. True when that file stops the autopilot now.
 */
export function pauseOnly(folder: string): boolean {
  const file = controlFile(folder);
  try {
    if (stops(folder)) return true;
    const mode = fs.lstatSync(file).mode & 0o777;
    const text = fs.readFileSync(file, 'utf8').replace(/^[ \t]*Autopilot[ \t]*:.*$/gim, 'Autopilot: PAUSED until the founder resumes');
    writeWhole(file, text, mode);
  } catch {
    // Judged below, by what the file says.
  }
  return stops(folder);
}

/**
 * While HQ has no settings it can use, nobody can steer the autopilot. So it is paused: in the
 * folder of HQ's own control state, whose notes and clicks stay, and in each folder that the task's
 * text names. "failed" when one of those files may still let it run; the next look tries again.
 */
export function holdPaused(deps: ControlDeps, input: { own: string; named: string[]; now: Date }): 'paused' | 'failed' {
  const have = stored(deps.store);
  const others = input.named.map(pauseOnly);
  if (input.own === '') return others.every(Boolean) ? 'paused' : 'failed';
  if (have === null) return pauseOnly(input.own) && others.every(Boolean) ? 'paused' : 'failed';
  const open = have.paused !== null && have.paused.until === null;
  if (!open || !stops(input.own)) {
    const seed: ControlSeed = { ...have, paused: withoutEnd(have.paused, input.now, 'settings') };
    const text = deps.renderControl(seed, input.now);
    const file = controlFile(input.own);
    let written = false;
    try {
      const old = lstatOrNull(file);
      if (old !== null) writeWhole(file, text, (old.mode & 0o777) | 0o600);
      written = true;
    } catch {
      // Paused in HQ all the same. Without a digest the file counts as not HQ's own, so it is put right as soon as that works.
    }
    deps.store.set('control', seed);
    deps.store.set('controlDigest', written ? digest(text) : '');
  }
  return stops(input.own) && others.every(Boolean) ? 'paused' : 'failed';
}

export interface Move {
  /** Takes the pause back, after a save that failed. Does nothing if Pause was pressed meanwhile. */
  undo(): void;
}

/**
 * Before HQ goes over to another outreach folder: writes PAUSED into every control file that the
 * old or the new instructions read, then records HQ as paused. In that order, and without waiting
 * in between, so that HQ never shows paused beside a file that says RUNNING. Throws, leaving
 * everything as it was, when a file cannot be written.
 */
export function pauseForMove(
  deps: ControlDeps,
  input: { folders: string[]; channels: KitConfig['channels'] | undefined; now: Date },
): Move {
  const previous = stored(deps.store);
  const previousDigest = deps.store.get<string>('controlDigest', '');
  const seed: ControlSeed = previous
    ? { ...previous, paused: withoutEnd(previous.paused, input.now), ticks: [], forms: [], misses: [] }
    : pausedSeed(input.channels, input.now, newDatabase(deps.store));
  const text = deps.renderControl(seed, input.now);
  const written: Array<{ file: string; bytes: Buffer; mode: number }> = [];
  /** Only a file that still holds HQ's own words is put back: one that was changed since may say stop. */
  const putBack = (): void =>
    written.forEach(({ file, bytes, mode }) => {
      if (fileDigest(file) === digest(text)) writeWhole(file, bytes, mode);
    });
  try {
    for (const folder of input.folders) {
      const file = controlFile(folder);
      let old: ReturnType<typeof lstatOrNull>;
      try {
        old = lstatOrNull(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error;
        old = null;
      }
      // No file means paused already.
      if (old === null) continue;
      if (!old.isFile()) throw new LinkInTheWay('file');
      written.push({ file, bytes: fs.readFileSync(file), mode: old.mode & 0o777 });
      writeWhole(file, text, old.mode & 0o777);
    }
  } catch (error) {
    written.pop();
    putBack();
    throw error;
  }
  deps.store.set('control', seed);
  deps.store.set('controlDigest', digest(text));
  return {
    undo(): void {
      // HQ was running, and nobody has pressed Pause since: back to how it was. Else it stays paused.
      if (!previous || (previous.paused && previous.paused.until === null)) return;
      if (JSON.stringify(deps.store.get<unknown>('control', null)) !== JSON.stringify(seed)) return;
      if (written.some(({ file }) => fileDigest(file) !== digest(text))) return;
      deps.store.set('control', previous);
      deps.store.set('controlDigest', previousDigest);
      putBack();
    },
  };
}

export interface Plan {
  /** True when this is a first start: nothing of an earlier setup carries over. */
  fresh: boolean;
  /** Writes the control file in the folder. Throws when it cannot. Does nothing without the folder. */
  write(): void;
  /** Records the state in HQ's database. */
  commit(): void;
}

function planFor(
  deps: ControlDeps,
  folder: string,
  seed: ControlSeed,
  options: { fresh: boolean; write: boolean; store: boolean; now: Date },
): Plan {
  const file = controlFile(folder);
  let text: string | null = null;
  const render = (): string => (text ??= deps.renderControl(seed, options.now));
  return {
    fresh: options.fresh,
    write(): void {
      const there = lstatOrNull(folder);
      if (there === null) return;
      if (!there.isDirectory()) throw new LinkInTheWay('folder');
      // A file that is missing stops the autopilot: an edit of the settings does not bring it back.
      if (!options.write) return;
      const old = lstatOrNull(file);
      writeWhole(file, render(), old === null ? 0o600 : old.mode & 0o777);
      deps.store.set('controlDigest', digest(render()));
    },
    commit(): void {
      if (options.store) deps.store.set('control', seed);
      if (options.fresh) deps.store.set(NEW_DATABASE_KEY, false);
      deps.store.set(FOLDER_KEY, folder);
    },
  };
}

/** The switches as the form has them. One that did not change keeps its time. */
function switched(have: ControlSeed['channels'], wanted: Partial<KitConfig['channels']>, now: Date): ControlSeed['channels'] {
  const sw = (id: ChannelId) => (have[id]?.on === (wanted?.[id] === true) ? have[id] : { on: wanted?.[id] === true, changedAt: toIso(now) });
  return { linkedin: sw('linkedin'), email: sw('email'), whatsapp: sw('whatsapp') };
}

/**
 * For saving on the setup screens. `wasNeeded`: the setup screens were all HQ showed (a first
 * setup, or settings that had to be corrected). Then the autopilot is paused, with the switches of
 * the form. Otherwise it is "Edit setup", which never pauses a running autopilot and never touches
 * the switches.
 */
export function planAtSave(
  deps: ControlDeps,
  input: { folder: string; oldFolder: string | null; wasNeeded: boolean; channels: KitConfig['channels']; now: Date },
): Plan {
  const have = stored(deps.store);
  const tag = deps.store.get<string>(FOLDER_KEY, '') || (input.wasNeeded ? '' : (input.oldFolder ?? ''));
  const moved = tag !== '' && !sameFolder(tag, input.folder);
  if (have === null || (input.wasNeeded && moved)) {
    return planFor(deps, input.folder, pausedSeed(input.channels, input.now, newDatabase(deps.store)), { fresh: true, write: true, store: true, now: input.now });
  }
  if (input.wasNeeded) {
    const seed = { ...have, paused: withoutEnd(have.paused, input.now, 'settings'), channels: switched(have.channels, input.channels, input.now) };
    return planFor(deps, input.folder, seed, { fresh: false, write: true, store: true, now: input.now });
  }
  // Another folder starts paused. Ticked entries and clicked rows name things in the old folder's files.
  const seed = moved ? { ...have, paused: withoutEnd(have.paused, input.now), ticks: [], forms: [], misses: [] } : have;
  return planFor(deps, input.folder, seed, { fresh: false, write: moved, store: moved, now: input.now });
}

/** The switches of the settings, without those that the folder's control file has off: an OFF counts, whoever knows of it. */
function notOff(folder: string, channels: Partial<KitConfig['channels']> | undefined): Partial<KitConfig['channels']> {
  const out: Partial<KitConfig['channels']> = { ...channels };
  try {
    for (const id of said(fs.readFileSync(controlFile(folder), 'utf8')).off) out[id] = false;
  } catch {
    // No file, or none HQ can read: the settings are all there is, and HQ starts paused.
  }
  return out;
}

/**
 * For the start of the server with usable settings: a first start when HQ has no control state
 * yet, or only state that belongs to another outreach folder, as after the settings were changed
 * by something else. Then the other folder's control file is paused first. A folder that was
 * moved as a whole keeps its state and stays paused. null when there is nothing to do.
 */
export function planAtStart(
  deps: ControlDeps,
  input: { folder: string; channels: KitConfig['channels'] | undefined; now: Date },
): Plan | null {
  const have = stored(deps.store);
  const tag = deps.store.get<string>(FOLDER_KEY, '');
  if (have !== null && (tag === '' || sameFolder(tag, input.folder))) {
    // An HQ that was in use before the setup screens: its state stays as it is.
    if (tag !== input.folder) deps.store.set(FOLDER_KEY, input.folder);
    return null;
  }
  // The old folder is gone and the new one holds the very control file HQ wrote last: the same
  // folder in a new place, as after "/setup-kit, move the project folder".
  if (have !== null && !fs.existsSync(tag) && fileDigest(controlFile(input.folder)) === deps.store.get<string>('controlDigest', '')) {
    return {
      fresh: false,
      commit(): void {
        // It should be paused already. If not, it is now, before HQ reads or writes anything.
        if (!have.paused || have.paused.until !== null) pauseForMove(deps, { folders: [input.folder], channels: input.channels, now: input.now });
        deps.store.set(FOLDER_KEY, input.folder);
      },
      write(): void {},
    };
  }
  const planOf = (seed: ControlSeed): Plan => planFor(deps, input.folder, seed, { fresh: true, write: true, store: true, now: input.now });
  const first = (channels: Partial<KitConfig['channels']> | undefined): Plan => planOf(pausedSeed(channels, input.now, newDatabase(deps.store)));
  const plan: Plan = {
    ...first(input.channels),
    // Only now has macOS let HQ into the folder, so only now can the file there be read.
    write(): void {
      const known = stored(deps.store) ?? pausedSeed(input.channels, input.now);
      const wanted = notOff(input.folder, { linkedin: known.channels.linkedin.on, email: known.channels.email.on, whatsapp: known.channels.whatsapp.on });
      const seed = { ...known, channels: switched(known.channels, wanted, input.now) };
      deps.store.set('control', seed);
      planOf(seed).write();
    },
  };
  if (have === null || tag === '') return plan;
  return {
    ...plan,
    commit(): void {
      const moved = first(notOff(input.folder, input.channels));
      try {
        pauseForMove(deps, { folders: [tag, input.folder], channels: input.channels, now: input.now });
        moved.commit();
      } catch {
        // HQ is paused all the same. The old folder stays on record, so the next start tries again.
        console.error('[hq] setup: a control file could not be paused at start');
        moved.commit();
        deps.store.set(FOLDER_KEY, tag);
      }
    },
  };
}
