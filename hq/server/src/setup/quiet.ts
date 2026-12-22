/**
 * Health and the menu bar's poll while setup is needed: the same shapes, with nothing read from
 * the outreach folder, the Claude app's folders or the calendar.
 */
import type { AutopilotNotice, Badge, EngineSummary, HealthData, NeedItem, Settings } from '../../../shared/types.ts';
import { toIso } from '../lib/time.ts';
import { CALENDAR_LATER, NOT_PAUSED, SETUP_NEEDED } from './messages.ts';

export interface QuietInput {
  now: Date;
  engine: { claudeApp: boolean; chrome: boolean; chromeLinked: boolean; onPower: boolean | null; battery: number | null };
  settings: Settings;
  version: string;
  /** What HQ did about an autopilot that was in use. null when there was none. */
  notice: AutopilotNotice | null;
}

function quietEngine({ engine, notice }: QuietInput): EngineSummary {
  return {
    state: engine.claudeApp ? 'running' : 'stopped',
    claudeApp: { running: engine.claudeApp, detail: engine.claudeApp ? 'Open' : 'Closed' },
    autopilot: {
      task: 'none',
      enabled: false,
      paused: null,
      timetable: 'No timetable',
      lastRunAt: null,
      nextRunAt: null,
      lastRunText: '',
      late: false,
      missedRuns: 0,
      controllable: false,
      today: null,
      ...(notice ? { notice } : {}),
    },
    chrome: { running: engine.chrome, connected: engine.chrome && engine.chromeLinked, detail: engine.chrome ? 'Open' : 'Closed' },
    mac: {
      onPower: engine.onPower,
      battery: engine.battery,
      detail: engine.onPower === null ? 'Power state unknown' : engine.onPower ? 'Plugged in' : 'Not plugged in',
    },
    usage: { fiveHour: null, sevenDay: null, at: null },
  };
}

export function quietHealth(input: QuietInput): HealthData {
  return {
    now: toIso(input.now),
    engine: quietEngine(input),
    sources: [
      { id: 'setup', label: 'Setup', readFrom: 'Founders Kit settings', state: 'warn', found: 'Nothing', message: SETUP_NEEDED, readAt: toIso(input.now) },
    ],
    calendar: { state: 'waiting', message: CALENDAR_LATER, events: 0, readAt: null },
    settings: input.settings,
    version: input.version,
  };
}

export function quietBadge(input: QuietInput): Badge {
  const engine = quietEngine(input);
  const [title = '', detail = ''] = NOT_PAUSED.split(/(?<=\.) /);
  const needs: NeedItem[] = input.notice?.alert
    ? [{ id: 'pause-failed', kind: 'engine', title, detail, source: 'Engine', at: null, due: null, attention: true, action: null, second: null, answers: [], version: '', canTick: false, cautions: [] }]
    : [];
  return {
    now: toIso(input.now),
    needs: needs.length,
    topNeeds: needs,
    alerts: needs.map(({ id, title }) => ({ id, title })),
    nextCall: null,
    forms: [],
    autopilot: engine.autopilot,
    engine: engine.state,
    settings: input.settings,
  };
}
