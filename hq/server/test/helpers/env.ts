/**
 * Import this FIRST in a test file that reads files or calls the app: src/config.ts
 * reads these variables once, when it is first imported.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FIXTURE_HOME } from './paths.ts';

export const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-test-data-'));

process.on('exit', () => fs.rmSync(DATA_DIR, { recursive: true, force: true }));

process.env.HQ_HOME = FIXTURE_HOME;
process.env.HQ_DATA_DIR = DATA_DIR;
process.env.HQ_FAKE_ENGINE = 'running';
delete process.env.HQ_PORT;
delete process.env.HQ_DEV;

export { FIXTURE_HOME };
