/**
 * The two files other programs write for HQ. The server only reads them.
 *
 * 1. dashboard-feed.json, in the outreach folder. Writer: the Outreach autopilot
 *    (a Claude run), at the end of a run when something changed.
 * 2. calendar.json, in HQ's data folder (~/Library/Application Support/HQ).
 *    Writer: the HQ Mac app, from the Mac's own calendar (EventKit).
 *
 * Both hold text that began outside HQ (emails, invitations). The server shows it
 * as plain text and never acts on it.
 */

/* ------------------------------------------------------------------ */
/* dashboard-feed.json                                                 */
/* ------------------------------------------------------------------ */

/** Riyadh local time, "YYYY-MM-DD HH:MM" (the same form as dashboard-ack.md). */
export type FeedStamp = string;

export interface FeedFile {
  version: 1;
  /** When the autopilot last rewrote this file. */
  updated: FeedStamp;
  /** What the portal showed the last time a run opened it. Left out until a run has. */
  portal?: {
    /** The N of "N / 15 interviews submitted". */
    submitted: number;
    checked: FeedStamp;
  };
  /** Only what the founder has to do personally. Never calls (HQ adds those), never news. 12 at most. */
  needs: FeedNeed[];
  /** News of the last 48 hours, newest first. 30 at most. */
  updates: FeedUpdate[];
}

export interface FeedNeed {
  /** Stable while the need stays open: lower-case letters, digits and "-", 3 to 48 characters. */
  id: string;
  /** decide: the founder answers yes or no in HQ. do: only the founder can do it (sign in, read a message, send a form). */
  type: 'decide' | 'do';
  /** 80 characters at most. Starts with what to do. No email addresses or phone numbers. */
  title: string;
  /** One or two short sentences, 220 characters at most: what it is, and what happens next. May be "". */
  detail: string;
  /** When it was raised. */
  since: FeedStamp;
  /** For 'do': an https link to open, or "". */
  link?: string;
  /** For 'decide': button words, 24 characters at most each. Defaults "Yes" and "No". */
  yes?: string;
  no?: string;
}

export interface FeedUpdate {
  /** As FeedNeed.id. */
  id: string;
  type: 'reply' | 'booked' | 'changed' | 'brief' | 'sent' | 'problem' | 'info';
  /** 90 characters at most. No email addresses or phone numbers. */
  title: string;
  /** 220 characters at most. May be "". */
  detail: string;
  /** Who it is about, or "". */
  person: string;
  at: FeedStamp;
  /** An https link, or "". */
  link?: string;
  /** A brief's file name without its ending ("2031-03-04-example-brief"), or "". */
  brief?: string;
}

/* ------------------------------------------------------------------ */
/* calendar.json                                                       */
/* ------------------------------------------------------------------ */

export interface CalendarFile {
  version: 1;
  /** ISO 8601 with offset. Rewritten at launch, on every calendar change, and every 5 minutes. */
  writtenAt: string;
  /**
   * full: events are in `events`.
   * not-asked: macOS has not been asked yet (the question may be on screen).
   * denied | restricted | write-only: macOS does not let HQ read events; `events` is [].
   */
  access: 'full' | 'not-asked' | 'denied' | 'restricted' | 'write-only';
  calendars: Array<{
    id: string;
    title: string;
    /** The account's name as macOS shows it: "iCloud", "Google", "On My Mac". */
    account: string;
  }>;
  /** From the start of yesterday to 45 days ahead, soonest first. Cancelled events are left in. */
  events: CalendarEvent[];
}

export interface CalendarEvent {
  /** Stable for this event; for a repeating event, unique per occurrence. */
  id: string;
  calendarId: string;
  title: string;
  /** ISO 8601 with offset. */
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  /** The event's own URL field, or "". */
  url: string;
  /** The notes, cut to 2000 characters. Meeting links often sit here. */
  notes: string;
  status: 'confirmed' | 'tentative' | 'cancelled' | 'none';
  /** The organiser's name, or "". */
  organizer: string;
  /** The organiser's address, or "". */
  organizerEmail: string;
  /**
   * True when the Mac's own user made this event: the founder is its organiser, or it has no organiser and
   * no guests and sits in a calendar the founder can write to. False for every invitation from someone else.
   */
  mine: boolean;
  attendees: Array<{
    name: string;
    /** "" when macOS gives none. */
    email: string;
    status: 'accepted' | 'declined' | 'tentative' | 'pending' | 'unknown';
    /** True for the Mac's own user. */
    me: boolean;
  }>;
}
