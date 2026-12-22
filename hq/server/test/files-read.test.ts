import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const { readBytes, readJson, readText, singleName, SourceError } = await import('../src/lib/files.ts');
const { copyAllowed } = await import('../src/lib/writes.ts');

const PROJECT = path.join(HOME_COPY, 'Desktop', 'FounderProject');
const WORK = path.join(PROJECT, 'portal', 'read-checks');
const PROGRAMME = path.join(PROJECT, 'programme');
fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(PROGRAMME, { recursive: true });

const SECOND_NAME = /also exists under a second name/;
const isSourceError = (pattern: RegExp) => (error: unknown) => error instanceof SourceError && pattern.test(error.plain);

describe('reading a normal file', () => {
  it('reads text, bytes and JSON as before', () => {
    const file = path.join(WORK, 'normal.json');
    fs.writeFileSync(file, '{"a":1}');
    assert.equal(readText(file), '{"a":1}');
    assert.deepEqual([...readBytes(file)], [...Buffer.from('{"a":1}')]);
    assert.deepEqual(readJson(file), { a: 1 });
  });

  it('reads an empty file and a file with a non-ASCII name', () => {
    fs.writeFileSync(path.join(WORK, 'empty.txt'), '');
    fs.writeFileSync(path.join(WORK, 'café.txt'), 'ok');
    assert.equal(readText(path.join(WORK, 'empty.txt')), '');
    assert.equal(readText(path.join(WORK, 'café.txt')), 'ok');
  });

  it('keeps the size limit and the plain messages', () => {
    const file = path.join(WORK, 'big.txt');
    fs.writeFileSync(file, 'x'.repeat(2048));
    assert.throws(() => readText(file, 1024), isSourceError(/^big\.txt is larger than HQ reads/));
    assert.throws(() => readBytes(file, 1024), isSourceError(/^big\.txt is larger than HQ reads/));
    assert.throws(() => readText(path.join(WORK, 'missing.txt')), isSourceError(/^missing\.txt was not found\.$/));
    assert.throws(() => readText(WORK), isSourceError(/^read-checks is not a file\.$/));
  });
});

describe('a file with a second name (hard link)', () => {
  const a = path.join(WORK, 'original.txt');
  const b = path.join(WORK, 'second-name.txt');

  it('is refused by readText, readBytes and readJson, under either name', () => {
    fs.writeFileSync(a, '{"private":true}');
    fs.linkSync(a, b);
    for (const file of [a, b]) {
      assert.throws(() => readText(file), isSourceError(SECOND_NAME), file);
      assert.throws(() => readBytes(file), isSourceError(SECOND_NAME), file);
      assert.throws(() => readJson(file), isSourceError(SECOND_NAME), file);
    }
  });

  it('names the file in the message and says HQ does not read it', () => {
    assert.throws(() => readText(b), { plain: 'second-name.txt also exists under a second name on this Mac, so HQ does not read it.' });
  });

  it('can be read again once the second name is gone', () => {
    fs.rmSync(b);
    assert.equal(readText(a), '{"private":true}');
  });

  it('is refused when the second name is a link to a file in the private programme folder, and nothing leaks', () => {
    const secret = path.join(PROGRAMME, 'agreement.txt');
    fs.writeFileSync(secret, 'MADE-UP SECRET');
    const alias = path.join(WORK, 'alias-of-agreement.txt');
    fs.linkSync(secret, alias);
    try {
      readText(alias);
      assert.fail('should have thrown');
    } catch (error) {
      assert.ok(error instanceof SourceError);
      assert.match(error.plain, SECOND_NAME);
      assert.ok(!error.plain.includes('SECRET'));
    }
    assert.throws(() => readText(secret), { plain: 'HQ does not read this folder.' });
  });

  it('is exposed through singleName', () => {
    const one = fs.statSync(a);
    assert.doesNotThrow(() => singleName(one, a));
    fs.linkSync(a, b);
    assert.throws(() => singleName(fs.statSync(a), a), isSourceError(SECOND_NAME));
    fs.rmSync(b);
  });

  it('is not copied by copyAllowed, to an allowed target', () => {
    const tasks = path.join(HOME_COPY, '.claude', 'scheduled-tasks');
    const source = path.join(tasks, 'morning-list', 'SKILL.md');
    const alias = path.join(WORK, 'skill-alias.md');
    fs.linkSync(source, alias);
    const target = path.join(tasks, 'morning-list', 'SKILL.md.before-hq');
    assert.throws(() => copyAllowed(alias, target), isSourceError(SECOND_NAME));
    assert.equal(fs.existsSync(target), false);
    assert.throws(() => copyAllowed(source, target), isSourceError(SECOND_NAME));
    fs.rmSync(alias);
    assert.equal(copyAllowed(source, target), true);
  });
});

describe('a pipe or another thing that is not a file', () => {
  const fifo = path.join(WORK, 'pipe.txt');

  it('is made for the test', () => {
    execFileSync('mkfifo', [fifo]);
    assert.equal(fs.statSync(fifo).isFIFO(), true);
  });

  it('is refused at once, without waiting for a writer', () => {
    for (const read of [() => readText(fifo), () => readBytes(fifo), () => readJson(fifo)]) {
      const started = Date.now();
      assert.throws(read, isSourceError(/^pipe\.txt is not a file\.$/));
      assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
    }
  });

  it('is refused through a link too', () => {
    const link = path.join(WORK, 'link-to-pipe.txt');
    fs.symlinkSync(fifo, link);
    const started = Date.now();
    assert.throws(() => readText(link), isSourceError(/is not a file\.$/));
    assert.ok(Date.now() - started < 1000);
  });

  it('is refused when it sits where a record or a transcript would be, and a writer is waiting', async () => {
    // Open the pipe for writing without blocking, so a blocking read would have found a writer: still refused.
    const fd = fs.openSync(fifo, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
    try {
      fs.writeSync(fd, 'data');
      const started = Date.now();
      assert.throws(() => readText(fifo), isSourceError(/is not a file\.$/));
      assert.ok(Date.now() - started < 1000);
    } finally {
      fs.closeSync(fd);
    }
  });

  it('is refused for a device file as well', () => {
    assert.throws(() => readText('/dev/null'), isSourceError(/^null is not a file\.$/));
  });
});
