#!/usr/bin/env python3
"""HQ's tracker check for the autopilot's end-of-run command (point 7 of HQ's step).

HQ reads a call that is not recorded from one cell of interview-tracker.csv: the row's
audio_file. The autopilot has also written that mark only into the row's notes. This check finds
such rows, so that the autopilot knows which cell to fill (point 8 of HQ's step).

It prints one line, "MARK MISSING: row NN", for each row of ./interview-tracker.csv that
  - has a name and a row number,
  - has an empty audio_file cell,
  - has an interview_date after today,
  - carries the mark as text in its notes ("no recording, programme witness: ..."),
  - says after that mark that the witness was added or invited,
  - says nothing after that mark that could take it back or leave the invitation open
    (agreed, consent, recorded, yes, ok, not, failed, will, to be, ...),
  - and has a row number that no other row has.

Read-only. It prints nothing else, whatever the file holds: a row number is letters and digits
only, at most four. On any error it prints nothing and still ends normally.

Usage: python3 -I mark-check.py [YYYY-MM-DD]
The date stands in for today and is there for the tests.
"""
import csv
import datetime
import os
import re
import sys

# The mark as the autopilot writes it: "no recording (they declined), programme witness: <name>".
MARK_IN_NOTES = re.compile(
    r'\bno[ -]?recording\s{0,3}(?:\([^()\n]{0,40}\))?\s{0,3}[.,;:–—-]?\s{0,3}(?:programme\s{1,3})?witness\s{0,3}:\s{0,3}\S',
    re.I,
)
# After the mark, the notes must say that the witness is on the call's invitation ...
WITNESS_ON_CALL = re.compile(r'\b(?:added|invited)\b', re.I)
# ... and nothing that may take the mark back, or that leaves the invitation open or failed.
# With one of these words the row is left to HQ's "ask".
SPEAKS_AGAINST = re.compile(
    r'agree|consent|\brecorded\b|\byes\b|\bok(?:ay)?\b|\bfine\b|\bhappy\b|objection|\ballowed\b|\bpermitted\b'
    r'|changed\s+(?:his|her|their)\s+mind|withdr|uninvit|\bremoved\b|\bignore\b'
    r"|\bnot\b|\bnever\b|n['’]t\b|\bno\s+longer\b|\bfail|\berror|\bunable\b|\bcannot\b|bounc|declin"
    r'|\bto\s+be\b|\bwill\b|\bshould\b|\bmust\b|\bneeds?\b|\bpending\b|\blater\b|\bretry',
    re.I,
)
ROW_NO = re.compile(r'[0-9A-Za-z]{1,4}')
NOTES_MAX = 20_000
LINES_MAX = 5
FILE_MAX = 5_000_000


def rows_to_mark(path, today):
    found_rows = []
    if not os.path.isfile(path) or os.path.getsize(path) > FILE_MAX:
        return found_rows
    with open(path, newline='', encoding='utf-8-sig', errors='replace') as handle:
        rows = list(csv.DictReader(handle))
    seen = {}
    for row in rows:
        number = (row.get('no') or '').strip()
        seen[number] = seen.get(number, 0) + 1
    for row in rows:
        no = (row.get('no') or '').strip()
        name = (row.get('customer_name_or_code') or '').strip()
        audio = (row.get('audio_file') or '').strip()
        notes = row.get('notes') or ''
        day = (row.get('interview_date') or '').strip()
        if not name or audio or len(notes) > NOTES_MAX or not ROW_NO.fullmatch(no) or seen.get(no, 0) != 1:
            continue
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', day):
            continue
        try:
            date = datetime.date.fromisoformat(day)
        except ValueError:
            continue
        if date <= today:
            continue
        last = None
        for last in MARK_IN_NOTES.finditer(notes):
            pass
        if last is None:
            continue
        after = notes[last.end():]
        if not WITNESS_ON_CALL.search(after) or SPEAKS_AGAINST.search(after):
            continue
        found_rows.append(no)
        if len(found_rows) >= LINES_MAX:
            break
    return found_rows


def main():
    try:
        csv.field_size_limit(1_000_000)
        today = datetime.date.today()
        if len(sys.argv) > 1:
            today = datetime.date.fromisoformat(sys.argv[1])
        for no in rows_to_mark('interview-tracker.csv', today):
            print(f'MARK MISSING: row {no}')
    except Exception:
        pass


if __name__ == '__main__':
    main()
