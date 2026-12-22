import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { missingColumns, parseCsv, parseCsvRecords } from '../src/lib/csv.ts';
import { must } from './helpers/util.ts';

describe('parseCsv', () => {
  it('reads a header and plain rows', () => {
    const t = parseCsv('a,b\n1,2\n3,4\n');
    assert.deepEqual(t.header, ['a', 'b']);
    assert.deepEqual(t.rows, [
      { a: '1', b: '2' },
      { a: '3', b: '4' },
    ]);
    assert.deepEqual(t.badLines, []);
  });

  it('keeps commas inside quoted cells', () => {
    const t = parseCsv('name,org\n"Smith, Jo","Acme, Inc."\n');
    assert.deepEqual(t.rows, [{ name: 'Smith, Jo', org: 'Acme, Inc.' }]);
  });

  it('turns doubled quotes into one quote', () => {
    const t = parseCsv('a\n"say ""hi"""\n"""start"\n');
    assert.deepEqual(
      t.rows.map((r) => r.a),
      ['say "hi"', '"start'],
    );
  });

  it('keeps line breaks inside quoted cells and still counts the lines', () => {
    const t = parseCsv('a,b\n"line one\nline two",x\ny,z\n');
    assert.equal(must(t.rows[0]).a, 'line one\nline two');
    assert.equal(must(t.rows[1]).a, 'y');
    const records = parseCsvRecords('h\n"a\nb"\nx\n');
    assert.deepEqual(
      records.map((r) => r.line),
      [1, 2, 4],
    );
  });

  it('reads Windows line endings', () => {
    const t = parseCsv('a,b\r\n1,2\r\n3,4\r\n');
    assert.deepEqual(t.rows, [
      { a: '1', b: '2' },
      { a: '3', b: '4' },
    ]);
    assert.deepEqual(t.header, ['a', 'b']);
  });

  it('drops a byte order mark at the start', () => {
    const t = parseCsv('\uFEFFname,age\nAda,36\n');
    assert.deepEqual(t.header, ['name', 'age']);
    assert.equal(must(t.rows[0]).name, 'Ada');
  });

  it('skips blank lines anywhere', () => {
    const t = parseCsv('a,b\n\n1,2\n\n\n3,4\n\n');
    assert.equal(t.rows.length, 2);
    assert.deepEqual(t.badLines, []);
  });

  it('reads a last line that has no newline', () => {
    const t = parseCsv('a,b\n1,2\n3,4');
    assert.deepEqual(t.rows.at(-1), { a: '3', b: '4' });
  });

  it('keeps a trailing empty cell', () => {
    const t = parseCsv('a,b,c\n1,2,\n');
    assert.deepEqual(t.rows, [{ a: '1', b: '2', c: '' }]);
    assert.deepEqual(t.badLines, []);
  });

  it('reads a row with too few cells, fills the gap and reports its line', () => {
    const t = parseCsv('a,b,c\n1,2,3\n4,5\n6,7,8\n');
    assert.deepEqual(t.badLines, [3]);
    assert.deepEqual(t.rows[1], { a: '4', b: '5', c: '' });
    assert.equal(t.rows.length, 3);
  });

  it('reads a row with too many cells, ignores the extra and reports its line', () => {
    const t = parseCsv('a,b\n1,2\n3,4,5,6\n');
    assert.deepEqual(t.badLines, [3]);
    assert.deepEqual(t.rows[1], { a: '3', b: '4' });
  });

  it('reports the line a bad multi-line record starts on', () => {
    const t = parseCsv('a,b\n"x\ny"\nok,ok\n');
    assert.deepEqual(t.badLines, [2]);
  });

  it('trims header names and cell values', () => {
    const t = parseCsv(' a , b \n  1 ,  two words  \n');
    assert.deepEqual(t.header, ['a', 'b']);
    assert.deepEqual(t.rows, [{ a: '1', b: 'two words' }]);
  });

  it('gives nothing for an empty file', () => {
    assert.deepEqual(parseCsv(''), { header: [], rows: [], badLines: [] });
    assert.deepEqual(parseCsv('\n\n'), { header: [], rows: [], badLines: [] });
  });

  it('gives a header and no rows for a header-only file', () => {
    const t = parseCsv('a,b\n');
    assert.deepEqual(t.header, ['a', 'b']);
    assert.deepEqual(t.rows, []);
  });

  it('keeps a quote that is not at the start of a cell', () => {
    const t = parseCsv('a,b\n5" pipe,x\n');
    assert.equal(must(t.rows[0]).a, '5" pipe');
  });

  it('keeps an empty quoted cell', () => {
    const t = parseCsv('a,b\nx,""\n');
    assert.deepEqual(t.rows, [{ a: 'x', b: '' }]);
    assert.deepEqual(t.badLines, []);
  });
});

describe('missingColumns', () => {
  it('lists the expected columns the header does not have', () => {
    const t = parseCsv('person,organisation\nx,y\n');
    assert.deepEqual(missingColumns(t, ['person', 'date_riyadh', 'organisation', 'notes']), ['date_riyadh', 'notes']);
  });

  it('gives nothing when every column is there', () => {
    const t = parseCsv('a,b,c\n');
    assert.deepEqual(missingColumns(t, ['a', 'c']), []);
  });

  it('names every column for an empty file', () => {
    assert.deepEqual(missingColumns(parseCsv(''), ['a', 'b']), ['a', 'b']);
  });
});
