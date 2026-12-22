import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The made-up home folder every reader and app test reads from. Never edited by a test. */
export const FIXTURE_HOME = path.resolve(here, '..', 'fixtures', 'home');
export const STAGE02_REL = path.join('Desktop', 'FounderProject', 'stage-02-customer-discovery');
export const APP_ACCOUNT_REL = path.join(
  'Library',
  'Application Support',
  'Claude',
  'claude-code-sessions',
  'org-1',
  'acct-1',
);

/** Text of a file in the fixture home, by path relative to the outreach folder. */
export function stage02Text(rel: string): string {
  return fs.readFileSync(path.join(FIXTURE_HOME, STAGE02_REL, rel), 'utf8');
}

/** Text of a file in the fixture home, by path relative to the home folder. */
export function homeText(rel: string): string {
  return fs.readFileSync(path.join(FIXTURE_HOME, rel), 'utf8');
}
