/**
 * config.ts must not load in a test unless the home folder and HQ's data folder are made-up ones.
 * Each case is a process of its own, because config.ts reads the variables once.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

const CONFIG = pathToFileURL(path.resolve(import.meta.dirname, '..', 'src', 'config.ts')).href;
const SCRIPT = `const c = await import(${JSON.stringify(CONFIG)}); console.log(JSON.stringify({ home: c.HOME, data: c.DATA_DIR }));`;
const REFUSAL = /HQ does not load in a test unless HQ_HOME and HQ_DATA_DIR point at made-up folders/;

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-guard-'));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const realHome = os.userInfo().homedir;

/** A new Node process with only these variables: "$HOME" is a made-up folder unless the case says otherwise. */
function load(env: Record<string, string>, args: string[] = ['--input-type=module', '-e', SCRIPT]) {
  const kept: Record<string, string> = process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {};
  return spawnSync(process.execPath, args, { env: { HOME: scratch, PATH: '/usr/bin:/bin', ...kept, ...env }, encoding: 'utf8', timeout: 20_000 });
}
const inTest = { NODE_TEST_CONTEXT: 'child-v8' };
const madeUp = { HQ_HOME: path.join(scratch, 'home'), HQ_DATA_DIR: path.join(scratch, 'data') };

function refused(env: Record<string, string>): void {
  const run = load({ ...inTest, ...env });
  assert.notEqual(run.status, 0, `it loaded with ${JSON.stringify(env)}`);
  assert.match(run.stderr, REFUSAL);
}

describe('the guard against real files in tests', () => {
  it('refuses a test without HQ_HOME', () => {
    refused({});
    refused({ HQ_DATA_DIR: madeUp.HQ_DATA_DIR });
  });

  it('refuses a test file run by itself, without "node --test"', () => {
    const file = path.join(scratch, 'alone.test.ts');
    fs.writeFileSync(file, `await import(${JSON.stringify(CONFIG)});\n`);
    const run = load({}, [file]);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, REFUSAL);
  });

  it('refuses the real home, however it is written', () => {
    refused({ HQ_HOME: realHome });
    refused({ HQ_HOME: `${realHome}/` });
    refused({ HQ_HOME: path.join(realHome, 'Desktop', '..') });
    refused({ HQ_HOME: realHome.toUpperCase() });
    const link = path.join(scratch, 'link-to-home');
    fs.symlinkSync(realHome, link);
    try {
      refused({ HQ_HOME: link });
    } finally {
      fs.unlinkSync(link);
    }
  });

  it('refuses the real data folder and the real settings file', () => {
    const data = path.join(realHome, 'Library', 'Application Support', 'HQ');
    refused({ ...madeUp, HQ_DATA_DIR: data });
    refused({ ...madeUp, HQ_DATA_DIR: path.join(data, 'inside') });
    refused({ ...madeUp, KIT_CONFIG: path.join(realHome, '.founders-kit', 'config.json') });
  });

  it('loads with made-up folders, and keeps HQ\'s data under the made-up home when none is named', () => {
    const run = load({ ...inTest, HQ_HOME: madeUp.HQ_HOME });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), {
      home: madeUp.HQ_HOME,
      data: path.join(madeUp.HQ_HOME, 'Library', 'Application Support', 'HQ'),
    });
    assert.equal(load({ ...inTest, ...madeUp }).status, 0);
  });

  it('does nothing outside tests', () => {
    // $HOME stands for the real home here, so nothing of this Mac is read.
    const run = load({});
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).data, path.join(scratch, 'Library', 'Application Support', 'HQ'));
  });
});
