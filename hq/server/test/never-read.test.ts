import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

// A programme folder with a file in it (the real one holds a signed agreement), and a folder
// with a similar name that is fine to read.
const project = path.join(HOME_COPY, 'Desktop', 'FounderProject');
const programme = path.join(project, 'programme');
fs.mkdirSync(path.join(programme, 'nested'), { recursive: true });
fs.writeFileSync(path.join(programme, 'agreement.txt'), 'MADE-UP SECRET');
fs.writeFileSync(path.join(programme, 'nested', 'deep.txt'), 'MADE-UP SECRET TOO');
fs.writeFileSync(path.join(programme, 'data.json'), '{"secret":true}');
fs.mkdirSync(path.join(project, 'programme-notes'), { recursive: true });
fs.writeFileSync(path.join(project, 'programme-notes', 'ok.txt'), 'fine to read');
fs.mkdirSync(path.join(project, 'portal'), { recursive: true });
fs.symlinkSync(path.join(programme, 'agreement.txt'), path.join(project, 'portal', 'link-to-secret.txt'));

const { exists, listDir, mtime, readJson, readText, signature, SourceError } = await import('../src/lib/files.ts');
const { NEVER_READ } = await import('../src/config.ts');

const REFUSED = 'HQ does not read this folder.';
const refused = (error: unknown) => error instanceof SourceError && error.plain === REFUSED;

describe('the programme folder is never read', () => {
  it('is on the list of folders that are never read', () => {
    assert.deepEqual(NEVER_READ, [programme]);
  });

  it('refuses readText for a file in the folder, though the file exists', () => {
    assert.ok(fs.existsSync(path.join(programme, 'agreement.txt')));
    assert.throws(() => readText(path.join(programme, 'agreement.txt')), refused);
  });

  it('refuses a file in a folder below it', () => {
    assert.throws(() => readText(path.join(programme, 'nested', 'deep.txt')), refused);
  });

  it('refuses the folder itself', () => {
    assert.throws(() => readText(programme), refused);
    assert.throws(() => listDir(programme), refused);
  });

  it('refuses a path that reaches it through ".."', () => {
    assert.throws(() => readText(path.join(project, 'portal', '..', 'programme', 'agreement.txt')), refused);
    assert.throws(() => readText(`${project}/portal/../programme/agreement.txt`), refused);
  });

  it('refuses readJson and listDir too', () => {
    assert.throws(() => readJson(path.join(programme, 'data.json')), refused);
    assert.throws(() => listDir(path.join(programme, 'nested')), refused);
  });

  it('says nothing exists, has no change time and no signature for a file in it', () => {
    assert.equal(exists(path.join(programme, 'agreement.txt')), false);
    assert.equal(mtime(path.join(programme, 'agreement.txt')), null);
    assert.equal(signature([path.join(programme, 'agreement.txt')]), '-');
  });

  it('does not refuse a folder whose name only starts the same way', () => {
    assert.equal(readText(path.join(project, 'programme-notes', 'ok.txt')), 'fine to read');
  });

  it('does not put the secret into an error message', () => {
    try {
      readText(path.join(programme, 'agreement.txt'));
      assert.fail('should have thrown');
    } catch (error) {
      assert.ok(!String((error as Error).message).includes('SECRET'));
    }
  });

  it(
    'refuses the same folder written with other capital letters (macOS file names are not case-sensitive)',
    () => {
      assert.throws(() => readText(path.join(project, 'PROGRAMME', 'agreement.txt')));
    },
  );

  it(
    'refuses a link that points into the folder',
    () => {
      assert.throws(() => readText(path.join(project, 'portal', 'link-to-secret.txt')));
    },
  );
});

describe('readText and friends: other errors in plain words', () => {
  it('says a missing file was not found', () => {
    assert.throws(
      () => readText(path.join(project, 'nothing-here.csv')),
      (e: unknown) => e instanceof SourceError && e.plain === 'nothing-here.csv was not found.',
    );
  });

  it('says a folder is not a file', () => {
    assert.throws(
      () => readText(path.join(project, 'portal')),
      (e: unknown) => e instanceof SourceError && e.plain === 'portal is not a file.',
    );
  });

  it('refuses a file that is bigger than the limit', () => {
    const big = path.join(project, 'big.txt');
    fs.writeFileSync(big, 'x'.repeat(2048));
    assert.throws(
      () => readText(big, 1024),
      (e: unknown) => e instanceof SourceError && /^big\.txt is larger than HQ reads/.test(e.plain),
    );
  });

  it('says a file that is not JSON is not valid JSON', () => {
    const bad = path.join(project, 'bad.json');
    fs.writeFileSync(bad, '{ nope');
    assert.throws(
      () => readJson(bad),
      (e: unknown) => e instanceof SourceError && e.plain === 'bad.json is not valid JSON.',
    );
  });

  it('says a missing folder was not found', () => {
    assert.throws(
      () => listDir(path.join(project, 'no-such-folder')),
      (e: unknown) => e instanceof SourceError && e.plain === 'no-such-folder was not found.',
    );
  });

  it('gives a signature that changes when the file changes', () => {
    const file = path.join(project, 'sig.txt');
    fs.writeFileSync(file, 'one');
    const before = signature([file]);
    fs.writeFileSync(file, 'two, longer');
    assert.notEqual(signature([file]), before);
    assert.equal(signature([path.join(project, 'missing.txt')]), '-');
  });
});
