/** First-run setup: what the server and the setup screens say to each other. */
import type { KitConfig, KitRules } from '../../scripts/kit-config.mjs';
import type { AutopilotNotice, Iso } from './types.ts';

/**
 * needed: no settings yet, or settings that must be corrected: only the setup screens show.
 * checklist: the settings are saved and the first steps are not all done. ready: HQ as usual.
 */
export type SetupState = 'needed' | 'checklist' | 'ready';

/** One thing to correct. `key`: the setting's dotted name ("venture.segments.1.label"), "" for the whole file. */
export interface SetupProblem {
  key: string;
  message: string;
}

export type SetupRowId = 'claude' | 'chrome' | 'accounts' | 'calendar' | 'task' | 'people' | 'first-run' | 'start';

export interface SetupRow {
  id: SetupRowId;
  title: string;
  /** What is so now, or what to do. HQ's own words. */
  detail: string;
  done: boolean;
  /** Waits for the rows above it. */
  locked: boolean;
}

/** The scheduled task that runs the outreach. */
export interface SetupTask {
  exists: boolean;
  /** Its text is what the settings say. False also when the instructions were not made yet. */
  upToDate: boolean;
  /** Its timetable and model are what the settings say. */
  sameTimetable: boolean;
  /** It works without asking before each step. null: HQ cannot tell. */
  automatic: boolean | null;
  nextRunAt: Iso | null;
}

export interface SetupData {
  state: SetupState;
  /** Why the setup screens show. first: no settings yet. broken: the file cannot be read. fix: something in it must be corrected. */
  why: 'first' | 'broken' | 'fix' | null;
  /** What the form starts from: the saved settings, or the kit's defaults with every personal field empty. */
  values: KitConfig;
  /** The made-up example: for placeholders only, never a value. */
  example: KitConfig;
  /** Lengths, caps and presets, so that the form shows what the checks enforce. */
  rules: KitRules;
  problems: SetupProblem[];
  /** "" or one sentence: HQ cannot find the kit's folder, so nothing can be saved. */
  kitMissing: string;
  /** While `state` is "needed": what HQ did about an autopilot that was in use, or null when there was none. */
  notice: AutopilotNotice | null;
  /** Empty while `state` is "needed". */
  checklist: SetupRow[];
  task: SetupTask;
  /** The two fixed messages for Claude. */
  messages: { finish: string; refresh: string };
  /** After "Start sending", until closed: the strip with three pointers on Home. */
  welcome: boolean;
}

export interface SetupCheck {
  problems: SetupProblem[];
  warnings: SetupProblem[];
}
