/** Types for kit-config.mjs, the one place that knows what a valid setting is. */

export interface KitSegment {
  code: string;
  label: string;
  examples: string;
}

export type KitDay = 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
export type KitEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type KitPortalSubmit = 'founder' | 'autopilot';
export type KitTranscripts = 'manual' | 'wispr-flow';

export interface KitLimits {
  emailsPer24h: number;
  emailsPerRun: number;
  linkedinNewPerDay: number;
  linkedinNewPerRun: number;
  bookingsPer24h: number;
}

/** A complete settings file: the shape of kit.config.example.json. */
export interface KitConfig {
  founder: { fullName: string; firstName: string; signature: string; background: string; studentLine: string };
  email: { gmail: string; university: string; subjectMarker: string; sendFromUniversity: boolean };
  venture: {
    name: string;
    oneLiner: string;
    researchTopic: string;
    shortTopic: string;
    doNotPitchBeforeCall: string;
    whoCounts: string;
    segments: KitSegment[];
    declineAsk: string;
    assumptions: string[];
  };
  outreachFolder: string;
  neverRead: string[];
  /**
   * Email addresses ("name@example.com") and whole domains ("@example.com") of people who are never
   * written to. A settings file from before this setting has no list: read it as `neverWriteTo ?? []`.
   */
  neverWriteTo?: string[];
  programme: {
    name: string;
    stageName: string;
    portalUrl: string;
    interviewsNeeded: number;
    dueDate: string;
    confirmationEmail: string;
    /** Questions in writing for people who can't do a call. */
    writtenAnswers: boolean;
  };
  witness: { name: string; org: string; email: string };
  calls: {
    days: KitDay[];
    start: string;
    end: string;
    minutes: number;
    gapMinutes: number;
    minLeadHours: number;
    windowDays: number;
  };
  channels: { linkedin: boolean; email: boolean; whatsapp: boolean; apollo: boolean };
  limits: KitLimits;
  schedule: { cron: string; fullRunEveryHours: number };
  models: { autopilot: string; briefs: string; briefsEffort: KitEffort };
  afterCall: { portalSubmit: KitPortalSubmit; transcripts: KitTranscripts };
  hq: boolean;
  calendar: { ignoreCalendars: string[]; freeBusyOnlyCalendars: string[] };
}

export interface KitRange {
  readonly min: number;
  readonly max: number;
}

export interface KitRules {
  /** The most characters per setting. "*" stands for the place in a list. */
  readonly maxLength: Readonly<Record<string, number>>;
  readonly numbers: Readonly<Record<string, KitRange>>;
  readonly items: Readonly<Record<string, KitRange>>;
  readonly caps: Readonly<KitLimits>;
  readonly limitPresets: ReadonlyArray<{ readonly id: 'careful' | 'normal'; readonly label: string; readonly detail: string; readonly limits: Readonly<KitLimits> }>;
  readonly timetablePresets: ReadonlyArray<{ readonly id: 'half-hour' | 'hour' | 'two-hours'; readonly label: string; readonly cron: string }>;
  readonly minMinutesBetweenRuns: number;
  readonly days: ReadonlyArray<KitDay>;
  readonly efforts: ReadonlyArray<KitEffort>;
  readonly portalSubmit: ReadonlyArray<KitPortalSubmit>;
  readonly transcripts: ReadonlyArray<KitTranscripts>;
  readonly labels: Readonly<Record<string, string>>;
}

export interface KitMessage {
  /** The setting's dotted name ("venture.segments.1.label"), "" for the whole file. */
  key: string;
  message: string;
}

export interface KitChecks {
  problems: KitMessage[];
  warnings: KitMessage[];
}

export interface ValidateOptions {
  /** The kit's folder. Default: the one these scripts are in. */
  kitRoot?: string;
  /** Default: this user's home folder. */
  home?: string;
  /** "YYYY-MM-DD" or a Date. Default: today in Riyadh. */
  today?: string | Date;
  /** Default: kit.config.example.json in `kitRoot`. */
  example?: unknown;
  lstat?: (file: string) => { isSymbolicLink(): boolean; isDirectory(): boolean } | null;
  realpath?: (file: string) => string | null;
  /** The names in a folder, or null when there is none. For the warning about a folder that holds other files. */
  readdir?: (folder: string) => string[] | null;
}

export const RULES: KitRules;
export const MESSAGES: Readonly<Record<string, string | ((...numbers: number[]) => string)>>;
export function fieldLabel(key: string): string;
export function configPath(env?: Record<string, string | undefined>): string;
export function loadExample(kitRoot?: string): KitConfig;
export function completeConfig(config: unknown, example: unknown): { config: KitConfig; filled: string[] };
export function riyadhToday(now?: Date): string;
export function expandFolder(value: unknown, home: string): string | null;
export function describeTimetable(cron: unknown): string | null;
export function minutesBetweenRuns(cron: unknown): number | null;
export function validateConfig(config: unknown, options?: ValidateOptions): KitChecks;
