/** The in-memory world the demo answers from. Every screen is derived from it. */
import type {
  AutopilotSummary,
  Call,
  CallForm,
  CalendarStatus,
  ChannelRow,
  ChatDetail,
  ChatSummary,
  DayEvent,
  DoFirstItem,
  EngineSummary,
  FeedStatus,
  FolderChoice,
  InterviewProgress,
  Iso,
  NeedItem,
  RawNote,
  RuleItem,
  RunEntry,
  RunningItem,
  ScheduledTask,
  Settings,
  SourceStatus,
  TaskInstructions,
  UpdateItem,
} from '../../../shared/types.ts';

export interface DemoState {
  version: string;
  /** The made-up "now" the demo starts at. */
  baseNow: Iso;
  autopilot: AutopilotSummary;
  engine: Omit<EngineSummary, 'autopilot'>;
  /** Needs other than today's calls: the demo adds those from `calls`. */
  needs: NeedItem[];
  updates: UpdateItem[];
  feed: FeedStatus;
  notes: RawNote[];
  calls: Call[];
  forms: CallForm[];
  today: DayEvent[];
  calendar: CalendarStatus;
  interviews: InterviewProgress;
  running: RunningItem[];
  channels: ChannelRow[];
  doFirst: DoFirstItem[];
  runs: RunEntry[];
  runCount: number;
  rules: RuleItem[];
  pendingNotes: Array<{ id: string; text: string; sentAt: Iso }>;
  tasks: ScheduledTask[];
  instructions: Record<string, TaskInstructions>;
  sources: SourceStatus[];
  settings: Settings;
  chats: ChatSummary[];
  details: Record<string, ChatDetail>;
  folders: FolderChoice[];
  can: { run: boolean; reason: string };
  /** The reply the demo gives to the next message, per chat. */
  replies: Record<string, number>;
  /** Ids of call needs marked done. */
  ticked: Set<string>;
}

/** Offset of the demo's time zone: Saudi Arabia, UTC+3. */
const TZ_MS = 3 * 3_600_000;

/** ISO with +03:00 for a moment in ms. */
export function isoAt(msValue: number): Iso {
  return `${new Date(msValue + TZ_MS).toISOString().slice(0, 19)}+03:00`;
}

/** A clock for building data: minutes from the base. */
export function clockFrom(baseIso: Iso) {
  const base = Date.parse(baseIso);
  return {
    base,
    at: (minutes: number): Iso => isoAt(base + minutes * 60_000),
    /** A fixed local time on a day relative to the base day: day(1, '10:30'). */
    day: (dayOffset: number, hm: string): Iso => {
      const [h, m] = hm.split(':').map(Number);
      const d = new Date(base + TZ_MS);
      d.setUTCDate(d.getUTCDate() + dayOffset);
      d.setUTCHours(h ?? 0, m ?? 0, 0, 0);
      return isoAt(d.getTime() - TZ_MS);
    },
  };
}
