/**
 * Helpers for tests that need a dashboard-feed.json or a calendar.json. Everything in them is made up.
 */
import fs from 'node:fs';
import path from 'node:path';
import { STAGE02_REL } from './paths.ts';

export function feedFileIn(home: string): string {
  return path.join(home, STAGE02_REL, 'dashboard-feed.json');
}

/** "2026-12-20 18:00", the form the autopilot writes, in Riyadh time. */
export function stamp(date: Date): string {
  const shifted = new Date(date.getTime() + 3 * 3600_000);
  return `${shifted.toISOString().slice(0, 10)} ${shifted.toISOString().slice(11, 16)}`;
}

/** A stamp this many hours before `from`. */
export function hoursAgo(hours: number, from = new Date()): string {
  return stamp(new Date(from.getTime() - hours * 3600_000));
}

/** Two needs and two updates, with times that stay recent whenever the test runs. */
export function sampleFeed(from = new Date()): Record<string, unknown> {
  return {
    version: 1,
    updated: hoursAgo(0.2, from),
    portal: { submitted: 1, checked: hoursAgo(2, from) },
    needs: [
      {
        id: 'sign-in-gmail',
        type: 'do',
        title: 'Sign in to Gmail again',
        detail: 'The inbox was signed out. Sending stops until you sign in.',
        since: hoursAgo(5, from),
        link: 'https://mail.example.org/login',
      },
      {
        id: 'okafor-new-time',
        type: 'decide',
        title: "Accept Dr. Okafor's new call time?",
        detail: 'He asked for Sun 27 Dec 15:30 instead.',
        since: hoursAgo(8, from),
      },
    ],
    updates: [
      { id: 'whitfield-booked', type: 'booked', title: 'Booked Prof. Whitfield for Tue 22 Dec 11:30', detail: 'On Meet.', person: 'Prof. Dana Whitfield', at: hoursAgo(1, from), link: 'https://meet.google.com/abc-defg-hij', brief: '2026-12-22-whitfield-brief' },
      { id: 'ek-replied', type: 'reply', title: 'Prof. Ek replied', detail: 'One question about the topic.', person: 'Prof. Jonas Ek', at: hoursAgo(30, from) },
    ],
  };
}

export function writeFeed(home: string, feed: unknown = sampleFeed()): void {
  fs.writeFileSync(feedFileIn(home), typeof feed === 'string' ? feed : JSON.stringify(feed));
}
