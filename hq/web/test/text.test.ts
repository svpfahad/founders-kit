import assert from 'node:assert/strict';
import { test } from 'node:test';
import { restAfter, visible } from '../src/lib/text.ts';

test('characters that hide or turn text are written out', () => {
  assert.equal(visible('rm \u202Etxt.exe\u202C'), 'rm ⟨U+202E⟩txt.exe⟨U+202C⟩');
  assert.equal(visible('a\u200Bb\u0000\uFEFF\u{E0041}'), 'a⟨U+200B⟩b⟨U+0000⟩⟨U+FEFF⟩⟨U+E0041⟩');
  assert.equal(visible('a\rb'), 'a⟨U+000D⟩b');
});

test('plain text, Arabic and emoji stay as they are', () => {
  for (const s of ['one\n\ttwo', 'نص عربي', '👩‍🚀 ok']) assert.equal(visible(s), s);
  assert.equal(visible('a\r\nb'), 'a\nb');
});

test('a sent message leaves the box, what was typed meanwhile stays', () => {
  assert.equal(restAfter('hello', 'hello'), '');
  assert.equal(restAfter('hello\nand more', 'hello'), 'and more');
  assert.equal(restAfter('something else', 'hello'), 'something else');
});
