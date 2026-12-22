import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { SourceError } from '../src/lib/files.ts';
import { copyAllowed, mayWrite, removeBackup, writeAllowed } from '../src/lib/writes.ts';
import { CONTROL_FILE, LEDGER, STAGE02_DIR, tempFilesIn, TASKS_DIR } from './helpers/control.ts';

const AUTO = path.join(TASKS_DIR, 'stage02-autopilot');
const MORNING = path.join(TASKS_DIR, 'morning-list');
const OUTSIDE = path.join(HOME_COPY, 'outside');
fs.mkdirSync(path.join(OUTSIDE, 'real-task'), { recursive: true });
fs.writeFileSync(path.join(OUTSIDE, 'real-task', 'SKILL.md'), 'OUTSIDE SKILL\n');
fs.writeFileSync(path.join(OUTSIDE, 'target.txt'), 'OUTSIDE TARGET\n');
fs.symlinkSync(path.join(OUTSIDE, 'real-task'), path.join(TASKS_DIR, 'linked-task'));
fs.mkdirSync(path.join(TASKS_DIR, 'stage02-autopilot', 'deeper'), { recursive: true });
fs.writeFileSync(path.join(TASKS_DIR, 'SKILL.md'), 'directly in the tasks folder\n');

const NOT_ALLOWED = { plain: 'HQ is not allowed to write that file.' };

describe('mayWrite: what is allowed', () => {
  const allowed: Array<[string, string]> = [
    ['the control file', CONTROL_FILE],
    ['SKILL.md of the autopilot', path.join(AUTO, 'SKILL.md')],
    ['SKILL.md of another task', path.join(MORNING, 'SKILL.md')],
    ['the first backup name', path.join(MORNING, 'SKILL.md.before-hq')],
    ['a dated backup', path.join(AUTO, 'SKILL.md.hq-backup-20261220-194500')],
    ['a file that does not exist yet, in a real task folder', path.join(MORNING, 'SKILL.md.hq-backup-20991231-235959')],
  ];
  for (const [name, file] of allowed) {
    it(`allows ${name}`, () => assert.equal(mayWrite(file), true, file));
  }

  it('allows the same path written with extra dots and slashes that resolve to it', () => {
    assert.equal(mayWrite(path.join(AUTO, '.', 'SKILL.md')), true);
    assert.equal(mayWrite(`${AUTO}/../stage02-autopilot/SKILL.md`), true);
    assert.equal(mayWrite(`${STAGE02_DIR}/./dashboard-control.md`), true);
  });
});

describe('mayWrite: what is refused', () => {
  const refused: Array<[string, string]> = [
    ['another file in the outreach folder', path.join(STAGE02_DIR, 'bookings.csv')],
    ['the autopilot state', path.join(STAGE02_DIR, 'autopilot-state.md')],
    ['the autopilot confirmations file, which only the autopilot writes', path.join(STAGE02_DIR, 'dashboard-ack.md')],
    ['a new file in the outreach folder', path.join(STAGE02_DIR, 'notes.md')],
    ['a file in a folder below the outreach folder', path.join(STAGE02_DIR, 'queue', 'dashboard-control.md')],
    ['the to-do list of another tool, which HQ no longer writes', LEDGER],
    ['another file next to it', path.join(path.dirname(LEDGER), 'other.md')],
    ['the ledger with a suffix', `${LEDGER}.bak`],
    ['a file directly in the tasks folder', path.join(TASKS_DIR, 'SKILL.md')],
    ['a deeper path in a task folder', path.join(AUTO, 'deeper', 'SKILL.md')],
    ['a deeper path two levels down', path.join(AUTO, 'deeper', 'more', 'SKILL.md')],
    ['SKILL.md reached through ".." from a task folder', path.join(AUTO, '..', 'SKILL.md')],
    ['a file in the parent of the tasks folder', path.join(TASKS_DIR, '..', 'SKILL.md')],
    ['a task folder named ".."', `${TASKS_DIR}/../SKILL.md`],
    ['a task folder that does not exist', path.join(TASKS_DIR, 'no-such-task', 'SKILL.md')],
    ['a task folder that is a link', path.join(TASKS_DIR, 'linked-task', 'SKILL.md')],
    ['SKILL.md with another case', path.join(AUTO, 'skill.md')],
    ['a plain backup name', path.join(AUTO, 'SKILL.md.bak')],
    ['a dated backup name with the wrong digits', path.join(AUTO, 'SKILL.md.hq-backup-2026')],
    ['a dated backup name with an extension', path.join(AUTO, 'SKILL.md.hq-backup-20261220-194500.txt')],
    ['a dated backup name with a prefix', path.join(AUTO, 'x.SKILL.md.hq-backup-20261220-194500')],
    ['a temporary file name', path.join(AUTO, 'SKILL.md.hq-tmp-123')],
    ['SKILL.md with a space at the end', path.join(AUTO, 'SKILL.md ')],
    ['any other file name', path.join(AUTO, 'notes.md')],
    ['a file outside the home folder', path.join(os.tmpdir(), 'SKILL.md')],
    ['the system password file', '/etc/passwd'],
    ['a folder name made of dots with a file below', '/SKILL.md'],
    ['an empty path', ''],
  ];
  for (const [name, file] of refused) {
    it(`refuses ${name}`, () => assert.equal(mayWrite(file), false, file));
  }
});

describe('writeAllowed', () => {
  it('writes the whole text, replaces an existing file, and leaves no temporary file', () => {
    writeAllowed(CONTROL_FILE, 'first\n');
    assert.equal(fs.readFileSync(CONTROL_FILE, 'utf8'), 'first\n');
    writeAllowed(CONTROL_FILE, 'second, longer\n');
    assert.equal(fs.readFileSync(CONTROL_FILE, 'utf8'), 'second, longer\n');
    assert.deepEqual(tempFilesIn(STAGE02_DIR), []);
  });

  it('writes a task file', () => {
    writeAllowed(path.join(MORNING, 'SKILL.md.hq-backup-20261220-194500'), 'backup text\n');
    assert.equal(fs.readFileSync(path.join(MORNING, 'SKILL.md.hq-backup-20261220-194500'), 'utf8'), 'backup text\n');
    assert.deepEqual(tempFilesIn(MORNING), []);
  });

  it('keeps the permissions of a file that exists: 0600 stays 0600, 0640 stays 0640', () => {
    for (const bits of [0o600, 0o640, 0o664]) {
      fs.rmSync(CONTROL_FILE, { force: true });
      fs.writeFileSync(CONTROL_FILE, 'before\n');
      fs.chmodSync(CONTROL_FILE, bits);
      writeAllowed(CONTROL_FILE, `after ${bits.toString(8)}\n`);
      assert.equal(fs.statSync(CONTROL_FILE).mode & 0o777, bits, bits.toString(8));
      assert.equal(fs.readFileSync(CONTROL_FILE, 'utf8'), `after ${bits.toString(8)}\n`);
    }
    assert.deepEqual(tempFilesIn(STAGE02_DIR), []);
  });

  it('gives a new file to this account only (0600), whatever the umask', () => {
    const before = process.umask(0o002);
    try {
      fs.rmSync(CONTROL_FILE, { force: true });
      writeAllowed(CONTROL_FILE, 'new file\n');
      assert.equal(fs.statSync(CONTROL_FILE).mode & 0o777, 0o600);
    } finally {
      process.umask(before);
    }
  });

  it('keeps the permissions of a task file too', () => {
    for (const file of [path.join(MORNING, 'SKILL.md')]) {
      const was = fs.statSync(file).mode & 0o777;
      fs.chmodSync(file, 0o600);
      writeAllowed(file, fs.readFileSync(file, 'utf8'));
      assert.equal(fs.statSync(file).mode & 0o777, 0o600, file);
      fs.chmodSync(file, was);
    }
  });

  it('refuses a file that is not on the list, with a plain message, and creates nothing', () => {
    const target = path.join(STAGE02_DIR, 'bookings-new.csv');
    assert.throws(() => writeAllowed(target, 'x'), NOT_ALLOWED);
    assert.equal(fs.existsSync(target), false);
    const bookings = fs.readFileSync(path.join(STAGE02_DIR, 'bookings.csv'), 'utf8');
    assert.throws(() => writeAllowed(path.join(STAGE02_DIR, 'bookings.csv'), 'overwritten'), NOT_ALLOWED);
    assert.equal(fs.readFileSync(path.join(STAGE02_DIR, 'bookings.csv'), 'utf8'), bookings);
    assert.throws(() => writeAllowed(path.join(TASKS_DIR, 'linked-task', 'SKILL.md'), 'x'), NOT_ALLOWED);
    assert.equal(fs.readFileSync(path.join(OUTSIDE, 'real-task', 'SKILL.md'), 'utf8'), 'OUTSIDE SKILL\n');
    assert.throws(() => writeAllowed(path.join(TASKS_DIR, 'SKILL.md'), 'x'), NOT_ALLOWED);
    assert.equal(fs.readFileSync(path.join(TASKS_DIR, 'SKILL.md'), 'utf8'), 'directly in the tasks folder\n');
    assert.deepEqual(tempFilesIn(STAGE02_DIR), []);
  });

  it('refuses a link in place of the target file and leaves what the link points at alone', () => {
    const link = path.join(MORNING, 'SKILL.md.before-hq');
    fs.symlinkSync(path.join(OUTSIDE, 'target.txt'), link);
    assert.equal(mayWrite(link), true);
    assert.throws(() => writeAllowed(link, 'changed'), { plain: 'HQ does not write through links.' });
    assert.equal(fs.readFileSync(path.join(OUTSIDE, 'target.txt'), 'utf8'), 'OUTSIDE TARGET\n');
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
    assert.deepEqual(tempFilesIn(MORNING), []);
    fs.rmSync(link);
  });

  it('refuses a link in place of the control file', () => {
    fs.rmSync(CONTROL_FILE, { force: true });
    fs.symlinkSync(path.join(OUTSIDE, 'target.txt'), CONTROL_FILE);
    assert.throws(() => writeAllowed(CONTROL_FILE, 'changed'), { plain: 'HQ does not write through links.' });
    assert.equal(fs.readFileSync(path.join(OUTSIDE, 'target.txt'), 'utf8'), 'OUTSIDE TARGET\n');
    fs.rmSync(CONTROL_FILE);
  });

  it('refuses a link to a missing file too', () => {
    fs.symlinkSync(path.join(OUTSIDE, 'does-not-exist.txt'), CONTROL_FILE);
    assert.throws(() => writeAllowed(CONTROL_FILE, 'changed'), { plain: 'HQ does not write through links.' });
    assert.equal(fs.existsSync(path.join(OUTSIDE, 'does-not-exist.txt')), false);
    fs.rmSync(CONTROL_FILE);
  });

  it('says in plain words when the folder is missing, and leaves no temporary file', () => {
    writeAllowed(CONTROL_FILE, 'as before\n');
    const aside = `${STAGE02_DIR}.aside`;
    fs.renameSync(STAGE02_DIR, aside);
    assert.throws(() => writeAllowed(CONTROL_FILE, 'x'), { plain: 'The folder for dashboard-control.md was not found.' });
    fs.renameSync(aside, STAGE02_DIR);
    assert.equal(fs.readFileSync(CONTROL_FILE, 'utf8'), 'as before\n');
    assert.deepEqual(tempFilesIn(STAGE02_DIR), []);
  });

  it('keeps the old file whole when the new one cannot be written', () => {
    writeAllowed(CONTROL_FILE, 'old whole text\n');
    // A leftover temporary file with the same name makes the exclusive create fail.
    const temp = `${CONTROL_FILE}.hq-tmp-${process.pid}`;
    fs.writeFileSync(temp, 'leftover');
    assert.throws(() => writeAllowed(CONTROL_FILE, 'new text\n'), SourceError);
    assert.equal(fs.readFileSync(CONTROL_FILE, 'utf8'), 'old whole text\n');
    fs.rmSync(temp, { force: true });
  });
});

describe('copyAllowed', () => {
  const source = path.join(AUTO, 'SKILL.md');
  const copy = path.join(AUTO, 'SKILL.md.hq-backup-20261220-194500');

  it('copies a file to a backup name and says it did', () => {
    assert.equal(copyAllowed(source, copy), true);
    assert.equal(fs.readFileSync(copy, 'utf8'), fs.readFileSync(source, 'utf8'));
  });

  it('never overwrites: a second copy to the same name returns false and leaves the first as it was', () => {
    const first = fs.readFileSync(copy, 'utf8');
    fs.appendFileSync(source, '\nchanged after the first backup\n');
    assert.equal(copyAllowed(source, copy), false);
    assert.equal(fs.readFileSync(copy, 'utf8'), first);
  });

  it('refuses a target that is not on the list, and creates nothing', () => {
    const target = path.join(AUTO, 'notes.md');
    assert.throws(() => copyAllowed(source, target), NOT_ALLOWED);
    assert.equal(fs.existsSync(target), false);
    assert.throws(() => copyAllowed(source, path.join(STAGE02_DIR, 'copy.md')), NOT_ALLOWED);
  });

  it('refuses a source in a folder HQ never reads, even to an allowed target', () => {
    const programme = path.join(HOME_COPY, 'Desktop', 'FounderProject', 'programme');
    fs.mkdirSync(programme, { recursive: true });
    fs.writeFileSync(path.join(programme, 'agreement.txt'), 'MADE-UP SECRET');
    const target = path.join(MORNING, 'SKILL.md.before-hq');
    assert.throws(() => copyAllowed(path.join(programme, 'agreement.txt'), target), { plain: 'HQ does not read this folder.' });
    assert.equal(fs.existsSync(target), false);
  });

  it('refuses a source that is a link, even a link to a harmless file', () => {
    const link = path.join(MORNING, 'link-source.md');
    fs.symlinkSync(path.join(OUTSIDE, 'target.txt'), link);
    const target = path.join(MORNING, 'SKILL.md.before-hq');
    assert.throws(() => copyAllowed(link, target), { plain: 'HQ does not copy through links.' });
    assert.equal(fs.existsSync(target), false);
    fs.rmSync(link);
  });

  it('refuses a source that is a link to a file in the programme folder', () => {
    const link = path.join(MORNING, 'link-programme.md');
    fs.symlinkSync(path.join(HOME_COPY, 'Desktop', 'FounderProject', 'programme', 'agreement.txt'), link);
    const target = path.join(MORNING, 'SKILL.md.hq-backup-20261220-194501');
    assert.throws(() => copyAllowed(link, target), { plain: 'HQ does not read this folder.' });
    assert.equal(fs.existsSync(target), false);
    fs.rmSync(link);
  });

  it('copies to a name it created before, in another task folder', () => {
    assert.equal(copyAllowed(path.join(MORNING, 'SKILL.md'), path.join(MORNING, 'SKILL.md.before-hq')), true);
    assert.equal(copyAllowed(path.join(MORNING, 'SKILL.md'), path.join(MORNING, 'SKILL.md.before-hq')), false);
  });
});

describe('removeBackup', () => {
  it('removes a dated backup', () => {
    const file = path.join(AUTO, 'SKILL.md.hq-backup-20200101-000001');
    fs.writeFileSync(file, 'old');
    removeBackup(file);
    assert.equal(fs.existsSync(file), false);
  });

  it('refuses SKILL.md and SKILL.md.before-hq and leaves them in place', () => {
    for (const name of ['SKILL.md', 'SKILL.md.before-hq']) {
      const file = path.join(MORNING, name);
      assert.ok(fs.existsSync(file));
      assert.throws(() => removeBackup(file), { plain: 'HQ is not allowed to remove that file.' });
      assert.ok(fs.existsSync(file), name);
    }
  });

  it('refuses the control file, the ledger and every other file', () => {
    for (const file of [CONTROL_FILE, LEDGER, path.join(STAGE02_DIR, 'bookings.csv'), path.join(AUTO, 'notes.md'), path.join(AUTO, 'SKILL.md.hq-backup-1')]) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (!fs.existsSync(file)) fs.writeFileSync(file, 'x');
      assert.throws(() => removeBackup(file), { plain: 'HQ is not allowed to remove that file.' }, file);
      assert.ok(fs.existsSync(file), file);
    }
  });

  it('refuses a dated backup name outside a real task folder', () => {
    const inLinked = path.join(OUTSIDE, 'real-task', 'SKILL.md.hq-backup-20200101-000001');
    fs.writeFileSync(inLinked, 'old');
    assert.throws(() => removeBackup(path.join(TASKS_DIR, 'linked-task', 'SKILL.md.hq-backup-20200101-000001')), { plain: 'HQ is not allowed to remove that file.' });
    assert.ok(fs.existsSync(inLinked));
    const loose = path.join(TASKS_DIR, 'SKILL.md.hq-backup-20200101-000001');
    fs.writeFileSync(loose, 'old');
    assert.throws(() => removeBackup(loose), { plain: 'HQ is not allowed to remove that file.' });
    assert.ok(fs.existsSync(loose));
    const home = path.join(HOME_COPY, 'SKILL.md.hq-backup-20200101-000001');
    fs.writeFileSync(home, 'old');
    assert.throws(() => removeBackup(home), { plain: 'HQ is not allowed to remove that file.' });
    assert.ok(fs.existsSync(home));
  });
});
