/**
 * Like env.ts, but HQ_HOME is a temporary copy of the fixture home, so a test file can
 * delete, break or add files before it imports anything from src/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FIXTURE_HOME } from './paths.ts';

export const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-test-data-'));
export const HOME_COPY = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-test-home-'));
fs.cpSync(FIXTURE_HOME, HOME_COPY, { recursive: true });

// Both temporary folders go away when this test process ends.
process.on('exit', () => {
  fs.rmSync(HOME_COPY, { recursive: true, force: true });
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

process.env.HQ_HOME = HOME_COPY;
process.env.HQ_DATA_DIR = DATA_DIR;
process.env.HQ_FAKE_ENGINE = 'running';
delete process.env.HQ_PORT;
delete process.env.HQ_DEV;
