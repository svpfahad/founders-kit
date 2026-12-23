/* Calls: how to join, the brief, and the tags a calendar change adds. */
import type { Call } from '../../../shared/types.ts';
import { isWebLink, joinName, joinSite, openBrief, openUrl } from '../lib/mac.ts';
import { noScriptYet } from '../lib/script.ts';
import { useNow } from '../lib/time.ts';

/** "Google Meet", "Zoom", the site's address for any other link, the place, "In the Calendar app" or "No link yet". */
export function howToJoin(c: Call): string {
  const j = c.join;
  if (j.kind === 'link') return joinName(j) || 'A link';
  if (j.kind === 'place') return j.text;
  if (j.kind === 'calendar') return 'In the Calendar app';
  return 'No link yet';
}

/** The tag beside a call, from what the calendar says about it. `warn`: the founder should look. */
export function calendarTag(c: Call): { text: string; warn: boolean } | null {
  switch (c.calendarFlag) {
    case 'cancelled':
      return { text: 'cancelled', warn: false };
    case 'moved':
      return { text: 'moved', warn: true };
    case 'declined':
      return { text: 'declined', warn: true };
    case 'check':
      return { text: 'check', warn: true };
    case 'missing':
      return { text: 'not on calendar', warn: false };
    case 'extra':
      return { text: 'calendar only', warn: false };
    default:
      return null;
  }
}

/** The tag as it is drawn. The whole sentence is its tooltip. */
export function CalendarTag({ call }: { call: Call }) {
  const tag = calendarTag(call);
  if (!tag) return null;
  return (
    <span className={tag.warn ? 'tag is-warn' : 'tag'} title={call.calendarNote || undefined}>
      {tag.text}
    </span>
  );
}

/** The join button for a call with a web link; nothing otherwise. */
export function JoinButton({ call, className = 'btn btn-primary', disabled = false }: { call: Call; className?: string; disabled?: boolean }) {
  const j = call.join;
  if (j.kind !== 'link' || !isWebLink(j.url)) return null;
  // The button names where the link really goes: "Join on Meet", "Join on example.org".
  return (
    <button type="button" className={className} disabled={disabled} onClick={() => openUrl(j.url)}>
      Join on {joinSite(j)}
    </button>
  );
}

export function BriefButton({ call, className = 'btn', disabled = false }: { call: Call; className?: string; disabled?: boolean }) {
  const now = useNow();
  if (call.briefId) {
    const id = call.briefId;
    return (
      <button type="button" className={className} disabled={disabled} onClick={() => openBrief(id)}>
        Brief
      </button>
    );
  }
  // A script is written from the bookings file. A call that is only on the calendar has no row there.
  if (call.source === 'calendar') return null;
  return <span className="quiet-line">{noScriptYet(call.start, now)}</span>;
}
