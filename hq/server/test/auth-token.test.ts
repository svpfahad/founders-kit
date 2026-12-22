import { DATA_DIR } from './helpers/env.ts';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HELLO_PATH, helloProof, newToken, prepareDataDir, saveToken } from '../src/auth.ts';
import { PATHS } from '../src/config.ts';

const mode = (file: string) => fs.statSync(file).mode & 0o777;

describe('newToken', () => {
  it('is 64 lower-case hex characters', () => {
    assert.match(newToken(), /^[a-f0-9]{64}$/);
  });

  it('is different every time', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => newToken()));
    assert.equal(tokens.size, 50);
  });
});

describe('prepareDataDir', () => {
  it('uses the temporary data folder of this test, not the real one', () => {
    assert.equal(path.resolve(DATA_DIR), PATHS.token.slice(0, -'/token'.length));
    assert.ok(DATA_DIR.startsWith(os.tmpdir()) || DATA_DIR.startsWith(fs.realpathSync(os.tmpdir())));
  });

  it('makes the folder readable by this user only, also when it was wider before', () => {
    fs.chmodSync(DATA_DIR, 0o755);
    prepareDataDir();
    assert.equal(mode(DATA_DIR), 0o700);
  });
});

describe('saveToken', () => {
  it('writes the token and a line break, readable by this user only, inside a private folder', () => {
    fs.chmodSync(DATA_DIR, 0o755);
    const token = newToken();
    saveToken(token);
    assert.equal(fs.readFileSync(PATHS.token, 'utf8'), `${token}\n`);
    assert.equal(mode(PATHS.token), 0o600);
    assert.equal(mode(DATA_DIR), 0o700);
  });

  it('replaces an older token', () => {
    const first = newToken();
    const second = newToken();
    saveToken(first);
    saveToken(second);
    assert.equal(fs.readFileSync(PATHS.token, 'utf8'), `${second}\n`);
    assert.equal(mode(PATHS.token), 0o600);
  });

  it('leaves no temporary file behind', () => {
    saveToken(newToken());
    assert.deepEqual(fs.readdirSync(DATA_DIR).filter((n) => n.endsWith('.tmp')), []);
  });

  it('gives the new file 0600 even when the old token file was wider', () => {
    fs.chmodSync(PATHS.token, 0o644);
    saveToken(newToken());
    assert.equal(mode(PATHS.token), 0o600);
  });

  it('does not write through a link or a leftover that someone put where the temporary file goes', () => {
    const elsewhere = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hq-test-elsewhere-')), 'target.txt');
    fs.writeFileSync(elsewhere, 'UNTOUCHED');
    const temp = `${PATHS.token}.${process.pid}.tmp`;
    fs.symlinkSync(elsewhere, temp);
    const token = newToken();
    saveToken(token);
    assert.equal(fs.readFileSync(elsewhere, 'utf8'), 'UNTOUCHED');
    assert.equal(fs.readFileSync(PATHS.token, 'utf8'), `${token}\n`);
    assert.equal(fs.lstatSync(PATHS.token).isSymbolicLink(), false);
    fs.rmSync(path.dirname(elsewhere), { recursive: true, force: true });
  });

  it('writes nothing outside the data folder', () => {
    saveToken(newToken());
    assert.ok(PATHS.token.startsWith(`${DATA_DIR}${path.sep}`));
  });
});

describe('helloProof', () => {
  const token = 'c'.repeat(64);
  const nonce = '0123456789abcdef'.repeat(2);

  it('is the HMAC-SHA256 of "hq-hello-v1:" and the nonce, keyed with the token, as hex', () => {
    assert.equal(helloProof(token, nonce), createHmac('sha256', token).update(`hq-hello-v1:${nonce}`).digest('hex'));
    assert.equal(HELLO_PATH, '/api/hello');
  });

  it('is null unless the nonce is 32 to 128 lower-case hex characters', () => {
    for (const bad of ['', 'abc', 'a'.repeat(31), 'a'.repeat(129), 'A'.repeat(32), 'g'.repeat(32), `${'a'.repeat(32)}\n`, ` ${'a'.repeat(32)}`, `${'a'.repeat(31)}é`, 'a'.repeat(16) + ' ' + 'a'.repeat(16)]) {
      assert.equal(helloProof(token, bad), null, JSON.stringify(bad));
    }
    for (const good of ['a'.repeat(32), 'a'.repeat(64), 'a'.repeat(128), '0'.repeat(32)]) {
      assert.match(helloProof(token, good) ?? '', /^[a-f0-9]{64}$/);
    }
  });

  it('depends on both the token and the nonce', () => {
    assert.notEqual(helloProof(token, nonce), helloProof('d'.repeat(64), nonce));
    assert.notEqual(helloProof(token, nonce), helloProof(token, 'f'.repeat(32)));
  });

  it('does not contain the token and is not the plain hash of the nonce', () => {
    const proof = helloProof(token, nonce) ?? '';
    assert.ok(!proof.includes(token));
    assert.notEqual(proof, createHmac('sha256', 'hq-hello-v1:').update(nonce).digest('hex'));
  });

  it('no longer has loadOrCreateToken', async () => {
    const auth = (await import('../src/auth.ts')) as Record<string, unknown>;
    assert.equal(auth.loadOrCreateToken, undefined);
  });
});
