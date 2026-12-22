import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { appendCsvRow, csvLine, parseCsv, readCsv, readCsvStrict } from '../src/csv.ts';
import { ROOT } from './env.ts';

test('parses quoted cells, commas, quotes and line breaks inside quotes', () => {
  const rows = parseCsv('\uFEFFa,b,c\r\n1,"x, y","he said ""hi"""\n2,"line one\nline two",z\n');
  assert.deepEqual(rows, [
    ['a', 'b', 'c'],
    ['1', 'x, y', 'he said "hi"'],
    ['2', 'line one\nline two', 'z'],
  ]);
});

test('writes cells that read back the same', () => {
  const cells = ['12', 'a@b.example.com', 'sent', '2026-12-21 10:00:00', 'note, with "quotes"\nand a break'];
  assert.deepEqual(parseCsv(csvLine(cells) + '\n')[0], cells);
});

test('appending adds a line break first when the file has none', () => {
  const file = path.join(ROOT, 'log.csv');
  fs.writeFileSync(file, 'qno,email\n1,a@b.example.com'); // no final line break
  appendCsvRow(file, ['2', 'c@d.example.com']);
  appendCsvRow(file, ['3', 'e@f.example.com']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'qno,email\n1,a@b.example.com\n2,c@d.example.com\n3,e@f.example.com\n');
  assert.equal(readCsv(file).length, 3);
});

test('a missing file is empty for the plain reader and an error for the strict one', () => {
  const file = path.join(ROOT, 'nope.csv');
  assert.deepEqual(readCsv(file), []);
  assert.throws(() => readCsvStrict(file), /Cannot read/);
});
