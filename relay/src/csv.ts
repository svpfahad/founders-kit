// A small CSV reader and writer for the project's log files (quoted fields, commas and line breaks inside quotes).
import fs from 'node:fs';
import { RelayError } from './errors.ts';

/** Parses CSV text into rows of cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

/** The separator of a table, read from its header line: a comma unless semicolons or tabs outnumber commas there. */
function separatorOf(src: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const ch of src) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && ch in counts) counts[ch] = (counts[ch] ?? 0) + 1;
  }
  let best = ',';
  for (const ch of [';', '\t']) if ((counts[ch] ?? 0) > (counts[best] ?? 0)) best = ch;
  return best;
}

/**
 * A table read for a safety check. Stricter than parseCsv, so that no row can go missing unseen: the separator
 * is taken from the header line (comma, semicolon or tab), a quote counts only at the start of a cell, and a
 * quoted cell that does not end at a separator or a line end is an error, because every row after it would be
 * read as text inside that one cell. Rows come back as plain cells, so two columns with one name both count.
 */
export function parseTableStrict(text: string, what: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const separator = separatorOf(src);
  const broken = (line: number) => new RelayError('cannot_read', `${what} has a broken quote near line ${line}, so its rows cannot be told apart. Nothing sent.`);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  let line = 1;
  let quoteLine = 1;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') {
        if (ch === '\n') line++;
        cell += ch;
      } else if (src[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
        let j = i + 1;
        while (src[j] === ' ') j++;
        const next = src[j];
        if (next !== undefined && next !== separator && next !== '\n' && next !== '\r') throw broken(quoteLine);
        i = j - 1;
      }
      continue;
    }
    if (ch === '"' && !closed && cell.trim() === '') {
      quoted = true;
      quoteLine = line;
      cell = '';
    } else if (ch === separator) {
      row.push(cell);
      cell = '';
      closed = false;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      line++;
      row.push(cell);
      cell = '';
      closed = false;
      rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (quoted) throw broken(quoteLine);
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

export type Row = Record<string, string>;

/** Reads a CSV file with a header line into objects. A missing file gives an empty list. */
export function readCsv(file: string): Row[] {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return toRows(text);
}

/**
 * The same, but a file that cannot be read is an error. For the files that say what was already sent:
 * reading "nothing" there by mistake would send emails twice.
 */
export function readCsvStrict(file: string): Row[] {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new RelayError('cannot_read', `Cannot read ${file} (${(e as NodeJS.ErrnoException).code ?? 'error'}). Nothing sent.`);
  }
  const rows = toRows(text);
  if (rows.length === 0 && text.trim().split('\n').length > 1) throw new RelayError('cannot_read', `${file} did not parse as a table. Nothing sent.`);
  return rows;
}

function toRows(text: string): Row[] {
  const rows = parseCsv(text);
  const header = rows[0];
  if (!header) return [];
  return rows.slice(1).map((cells) => {
    const obj: Row = {};
    header.forEach((name, i) => {
      obj[name.trim()] = cells[i] ?? '';
    });
    return obj;
  });
}

export function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function csvLine(cells: string[]): string {
  return cells.map(csvCell).join(',');
}

/** Appends one row to a CSV file, making sure the file ends with a line break first. Never rewrites the file. */
export function appendCsvRow(file: string, cells: string[]): void {
  let prefix = '';
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      if (size > 0) {
        const last = Buffer.alloc(1);
        fs.readSync(fd, last, 0, 1, size - 1);
        if (last[0] !== 0x0a) prefix = '\n';
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // The file does not exist yet: it is created by the append.
  }
  fs.appendFileSync(file, `${prefix}${csvLine(cells)}\n`);
}

/** The raw text of each record of a CSV file, line break included, split only outside quotes. */
export function splitRecords(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === '\n' && !quoted) {
      out.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

/**
 * Changes the cells of the one row that `match` picks, leaving every other byte of the file as it was.
 * Returns false (and writes nothing) unless exactly one row matches.
 */
export function rewriteCsvRow(file: string, match: (row: Row) => boolean, change: (row: Row) => void): boolean {
  const text = fs.readFileSync(file, 'utf8');
  const records = splitRecords(text);
  const head = parseCsv(records[0] ?? '')[0] ?? [];
  if (head.length === 0) return false;
  const hits: number[] = [];
  const rows: Row[] = [];
  for (let i = 1; i < records.length; i++) {
    const cells = parseCsv(records[i] as string)[0] ?? [];
    const row: Row = {};
    head.forEach((h, c) => (row[h.trim()] = cells[c] ?? ''));
    rows[i] = row;
    if (cells.some((c) => c.trim()) && match(row)) hits.push(i);
  }
  if (hits.length !== 1) return false;
  const at = hits[0] as number;
  const row = rows[at] as Row;
  change(row);
  const eol = /\r\n$/.test(records[at] as string) ? '\r\n' : /\n$/.test(records[at] as string) ? '\n' : '';
  records[at] = csvLine(head.map((h) => row[h.trim()] ?? '')) + eol;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, records.join(''));
  fs.renameSync(tmp, file);
  return true;
}

/**
 * A cell holding text a stranger wrote (a display name) must not be read as a formula by a spreadsheet:
 * a leading = + - @ (or tab, or line break) gets an apostrophe in front.
 */
export function safeCell(value: string): string {
  const v = value.replace(/[\r\n\t]+/g, ' ').trim();
  return /^[=+\-@]/.test(v) ? `'${v}` : v;
}
