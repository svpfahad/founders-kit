// What the founder's HQ dashboard allows right now. HQ writes dashboard-control.md; Relay only reads it.
// Relay also has its own mode: "watch" (send nothing, keep drafts) or "live".
import fs from 'node:fs';
import { FILES, ensureHome, settingsChanged, stage02 } from './config.ts';

export type Channel = 'email' | 'linkedin' | 'whatsapp';

export interface Controls {
  /** False when the control file is missing or unreadable. Sending is then held: see sendBlock. */
  found: boolean;
  /** True when the "Autopilot:" line was read. */
  sawAutopilot: boolean;
  /** The channels whose ON/OFF line was read. */
  sawChannel: Record<Channel, boolean>;
  paused: boolean;
  pausedUntil: string | null;
  channels: Record<Channel, boolean>;
}

/** "2026-12-20 21:04" Riyadh time (UTC+3, no daylight saving) as a Date. */
function riyadhToDate(stamp: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(stamp.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  return new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h) - 3, Number(mi)));
}

// The same words as HQ's STOP_ABOVE. Before the word only signs may stand, no letters and no digits, apart from a
// list number: "!!! STOP !!!", "(Paused)", "🛑 STOP".
const BARE_STOP = /^[^\p{L}\p{N}]*(?:\d{1,2}[.)])?[^\p{L}\p{N}]*(?:please\b[^\p{L}\p{N}]*)?(?:(?:paused?|stop(?:ped)?|halt)\b|(?:توقف|أوقف|اوقف|إيقاف|ايقاف|قف)(?![\p{L}\p{M}]))/iu;

export function parseControls(text: string, now = new Date()): Controls {
  const out: Controls = {
    found: true,
    sawAutopilot: false,
    sawChannel: { email: false, linkedin: false, whatsapp: false },
    paused: false,
    pausedUntil: null,
    channels: { email: true, linkedin: true, whatsapp: true },
  };
  // A stop typed as a line of its own, above the founder's notes, is meant, whatever the "Autopilot:" line says.
  let stop = false;
  let notes = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (/^#+\s*Notes from the founder/i.test(line)) notes = true;
    // HQ's own lines never start with one of these words.
    else if (!notes && BARE_STOP.test(line)) stop = true;
    const auto = /^Autopilot:\s*(RUNNING|PAUSED)\b(.*)$/.exec(line);
    if (auto) {
      out.sawAutopilot = true;
      if (auto[1] === 'PAUSED') {
        const until = /until\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})/.exec(auto[2] ?? '');
        if (until) {
          const end = riyadhToDate(until[1] as string);
          // A pause with a time that has passed is over; an unreadable time keeps the pause (the safe side).
          out.paused = end ? end.getTime() > now.getTime() : true;
          out.pausedUntil = until[1] as string;
        } else out.paused = true;
      }
      continue;
    }
    const ch = /^-\s*(LinkedIn|Email|WhatsApp):\s*(ON|OFF)\s*$/.exec(line);
    if (ch) {
      const name = (ch[1] as string).toLowerCase() as Channel;
      out.channels[name] = ch[2] === 'ON';
      out.sawChannel[name] = true;
    }
  }
  if (stop) {
    out.paused = true;
    out.pausedUntil = null;
  }
  return out;
}

export function readControls(now = new Date()): Controls {
  try {
    return parseControls(fs.readFileSync(stage02('dashboard-control.md'), 'utf8'), now);
  } catch {
    return {
      found: false,
      sawAutopilot: false,
      sawChannel: { email: false, linkedin: false, whatsapp: false },
      paused: false,
      pausedUntil: null,
      channels: { email: true, linkedin: true, whatsapp: true },
    };
  }
}

export type Mode = 'watch' | 'live';

/** Relay's own switch. "watch" is the default: nothing is sent, replies are kept as drafts. */
export function readMode(): Mode {
  try {
    const raw = JSON.parse(fs.readFileSync(FILES.mode, 'utf8')) as { mode?: string };
    return raw.mode === 'live' ? 'live' : 'watch';
  } catch {
    return 'watch';
  }
}

export function writeMode(mode: Mode): void {
  ensureHome();
  fs.writeFileSync(FILES.mode, JSON.stringify({ mode, changedAt: new Date().toISOString() }) + '\n');
}

/** Why a send on this channel is not allowed right now, or null when it is. */
export function sendBlock(channel: Channel, now = new Date()): string | null {
  // First: with changed settings the file below may be the one of the old outreach folder.
  const changed = settingsChanged();
  if (changed) return changed.why;
  const c = readControls(now);
  // When the dashboard's file cannot be read or understood, hold: sending against a "paused" nobody could read is worse.
  if (!c.found) return 'the dashboard control file cannot be read, so sending is held';
  if (!c.sawAutopilot) return 'the dashboard control file has no readable "Autopilot:" line, so sending is held';
  if (c.paused) return `paused from the dashboard${c.pausedUntil ? ` until ${c.pausedUntil} Riyadh` : ''}`;
  if (!c.sawChannel[channel]) return `the dashboard control file has no readable line for the ${channel} channel, so sending is held`;
  if (!c.channels[channel]) return `the ${channel} channel is switched off in the dashboard`;
  return null;
}
