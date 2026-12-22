/**
 * CSV reader (RFC 4180). A quoted cell may hold commas, doubled quotes and
 * line breaks: the email bodies in queue/send-queue.csv do.
 */

export interface CsvRecord {
  cells: string[];
  /** 1-based line on which the record starts. */
  line: number;
}

export interface CsvTable {
  header: string[];
  rows: Array<Record<string, string>>;
  /** Lines of rows whose cell count differs from the header. They are still read. */
  badLines: number[];
}

export function parseCsvRecords(text: string): CsvRecord[] {
  const out: CsvRecord[] = [];
  const n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let line = 1;
  let recordLine = 1;
  let cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  let quoted = false;

  const endRecord = (): void => {
    cells.push(cell);
    cell = '';
    quoted = false;
    const blank = cells.length === 1 && cells[0] === '';
    if (!blank) out.push({ cells, line: recordLine });
    cells = [];
  };

  while (i < n) {
    const ch = text[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
        continue;
      }
      if (ch === '\n') line += 1;
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell === '' && !quoted) {
      inQuotes = true;
      quoted = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      cells.push(cell);
      cell = '';
      quoted = false;
      i += 1;
      continue;
    }
    if (ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === '\n') {
      endRecord();
      line += 1;
      recordLine = line;
      i += 1;
      continue;
    }
    cell += ch;
    i += 1;
  }
  if (cell !== '' || cells.length > 0) endRecord();
  return out;
}

export function parseCsv(text: string): CsvTable {
  const records = parseCsvRecords(text);
  const first = records[0];
  if (!first) return { header: [], rows: [], badLines: [] };
  const header = first.cells.map((h) => h.trim());
  const rows: Array<Record<string, string>> = [];
  const badLines: number[] = [];
  for (const record of records.slice(1)) {
    if (record.cells.length !== header.length) badLines.push(record.line);
    const row: Record<string, string> = {};
    header.forEach((name, index) => {
      row[name] = (record.cells[index] ?? '').trim();
    });
    rows.push(row);
  }
  return { header, rows, badLines };
}

/** Says which expected columns are missing, so Health can name them. */
export function missingColumns(table: CsvTable, expected: readonly string[]): string[] {
  return expected.filter((name) => !table.header.includes(name));
}
