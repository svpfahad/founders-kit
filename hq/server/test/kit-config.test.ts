import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

// HQ starts with no settings file at all: this is what a Mac shows before the kit's setup has run.
process.env.KIT_CONFIG = path.join(HOME_COPY, 'no-such-config.json');

const { KIT, KIT_MISSING, NEVER_READ, PATHS, readKit } = await import('../src/config.ts');
const { buildHealth, buildHome, buildOutreach, gather } = await import('../src/screens.ts');

const GOOD = JSON.parse(fs.readFileSync(path.join(HOME_COPY, '.founders-kit', 'config.json'), 'utf8'));
const write = (name: string, text: string): string => {
  const file = path.join(HOME_COPY, name);
  fs.writeFileSync(file, text);
  return file;
};

describe("HQ without the kit's settings", () => {
  it('starts, reads no project file, and builds every screen', () => {
    assert.equal(KIT.problem, KIT_MISSING);
    assert.ok(!fs.existsSync(PATHS.stage02));
    assert.deepEqual(NEVER_READ, []);
    const bundle = gather();
    assert.deepEqual(buildHome(bundle).calls, []);
    assert.deepEqual(buildOutreach(bundle).rules, []);
  });

  it('names the problem first on Health, in one plain sentence', () => {
    const [first] = buildHealth(gather()).sources;
    assert.equal(first?.id, 'kit');
    assert.equal(first?.state, 'error');
    assert.equal(first?.message, "Run setup: the kit's settings file is missing");
    // Not one more line for every file of the folder it does not know.
    assert.ok(buildHealth(gather()).sources.every((source) => !/\.(csv|md)$/.test(source.readFrom)));
  });
});

describe('readKit', () => {
  it('reads a whole file, with "~" as the home folder HQ reads', () => {
    const kit = readKit(write('good.json', JSON.stringify(GOOD)));
    assert.equal(kit.problem, '');
    assert.equal(kit.firstName, 'Sara');
    assert.equal(kit.outreachFolder, path.join(HOME_COPY, 'Desktop', 'FounderProject', 'stage-02-customer-discovery'));
    assert.deepEqual(kit.neverRead, [path.join(HOME_COPY, 'Desktop', 'FounderProject', 'programme')]);
    assert.equal(kit.interviewsNeeded, GOOD.programme.interviewsNeeded);
    assert.equal(kit.dueDate, GOOD.programme.dueDate);
    assert.equal(kit.portalUrl, GOOD.programme.portalUrl);
  });

  it('gives the same one sentence for a file that is broken or half filled in, and never throws', () => {
    for (const text of ['', '{ not json', 'null', '[]', '{}', JSON.stringify({ ...GOOD, outreachFolder: 'relative/folder' }), JSON.stringify({ ...GOOD, founder: {} })]) {
      assert.equal(readKit(write('broken.json', text)).problem, KIT_MISSING, text.slice(0, 40));
    }
  });

  it('takes the length of a call from the settings, and 30 minutes when it is not there or no number', () => {
    const minutes = (calls: unknown) => readKit(write('calls.json', JSON.stringify({ ...GOOD, calls }))).callMinutes;
    assert.equal(minutes({ ...GOOD.calls, minutes: 45 }), 45);
    for (const calls of [undefined, {}, { minutes: 0 }, { minutes: 1.5 }, { minutes: '45' }]) {
      assert.equal(minutes(calls), 30, JSON.stringify(calls));
    }
  });

  it('keeps the never-read folders even when something else in the file is wrong', () => {
    const kit = readKit(write('half.json', JSON.stringify({ neverRead: [' ~/Desktop/private '] })));
    assert.equal(kit.problem, KIT_MISSING);
    assert.deepEqual(kit.neverRead, [path.join(HOME_COPY, 'Desktop', 'private')]);
  });
});
