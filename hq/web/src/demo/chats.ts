/** Made-up chat content for both datasets: long requests, questions in a row, replies in markdown. */
import type { ChatDetail, ChatSummary, PendingApproval, PendingQuestion } from '../../../shared/types.ts';

/** An approval built from its whole text, the way the server does it: 8 lines of preview and a count of the rest. */
export function approvalFrom(
  a: Pick<PendingApproval, 'id' | 'chatId' | 'askedAt' | 'title' | 'target' | 'summary'>,
  full: string,
  sign: '+' | ' ',
  fullCut = false,
): PendingApproval {
  const lines = full.split('\n');
  return {
    ...a,
    preview: lines.slice(0, 8).map((text) => ({ sign, text })),
    full,
    hiddenLines: Math.max(0, lines.length - 8),
    fullCut,
    alwaysLabel: '',
  };
}

export function detailOf(chat: ChatSummary, messages: ChatDetail['messages'], more: Partial<ChatDetail> = {}): ChatDetail {
  return { chat, messages, hasOlder: false, approval: null, question: null, queued: [], canWrite: true, readOnlyReason: '', ...more };
}

export const QUEUE_ROWS = [
  '201, Valley Well Drillers, Lena Okafor',
  '202, Birch Nurseries, Tomas Vidal',
  '203, Northshore Greenhouses, Lena Fischer',
  '204, Palm Grove Farms, Omar Haddad',
  '205, Dune Water Supply, Mei Tanaka',
  '206, Gulf Water Trust, Paul Reyes',
  '207, Nordic Water Research, Ines Moreau',
  '208, Hill Pump Depot, Erik Dahl',
  '209, Lakeside Irrigation, Aisha Bello',
];

export const LONG_COMMAND = [
  "python3 - <<'PY'",
  'import csv, pathlib',
  '',
  "queue = pathlib.Path('queue/send-queue.csv')",
  "log = pathlib.Path('outreach-log.csv')",
  '',
  'sent = set()',
  'with log.open() as f:',
  '    for row in csv.DictReader(f):',
  "        if row['channel'] == 'email':",
  "            sent.add(row['company'].strip().lower())",
  '',
  'rows = list(csv.DictReader(queue.open()))',
  "keep = [r for r in rows if r['company'].strip().lower() not in sent]",
  'dropped = len(rows) - len(keep)',
  '',
  "backup = queue.with_suffix('.backup.csv')",
  'backup.write_text(queue.read_text())',
  '',
  "with queue.open('w', newline='') as f:",
  '    out = csv.DictWriter(f, fieldnames=rows[0].keys())',
  '    out.writeheader()',
  '    out.writerows(keep)',
  '',
  "print(f'{len(keep)} kept, {dropped} dropped')",
  "print(f'backup: {backup}')",
  'PY',
  'wc -l queue/send-queue.csv queue/send-queue.backup.csv',
].join('\n');

/** Three questions Claude asks at once. HQ shows them one after the other. */
export function threeQuestions(chatId: string, askedAt: string, id: string): PendingQuestion[] {
  const base = { chatId, askedAt, total: 3 };
  return [
    {
      ...base,
      id: `${id}-1`,
      index: 1,
      question: 'Which list should the 9 new prospects go to?',
      options: [
        { label: 'Email queue', description: 'Sent from tomorrow, 6 at a time' },
        { label: 'Next batch', description: 'Sent after the queue is empty' },
        { label: 'Nowhere yet', description: 'Keep them in prospects.csv' },
      ],
      multi: false,
    },
    {
      ...base,
      id: `${id}-2`,
      index: 2,
      question: 'Which channels may I use for them?',
      options: [
        { label: 'Email', description: '' },
        { label: 'LinkedIn', description: 'Needs you to sign in again first' },
        { label: 'WhatsApp', description: 'Only people who gave a number' },
      ],
      multi: true,
    },
    {
      ...base,
      id: `${id}-3`,
      index: 3,
      question: 'How long should I wait before a follow-up?',
      options: [
        { label: '3 days', description: '' },
        { label: '5 days', description: 'What the last batch used' },
      ],
      multi: false,
    },
  ];
}

export const MARKDOWN_REPLY = `## Treatment cost, short version

Three sources agree on the range. **Energy is the largest part**, about *60 percent* of the total.

| Step | Cost per 100 m3 | Source |
| --- | ---: | --- |
| Filtering | $40 | Hill Pump Depot |
| Pumping | $310 | Gulf Water Trust |
| Membranes | $155 | Nordic Water Research |

What I did:

1. Read the three reports in \`sources/\`.
2. Took out numbers older than two years:
   - the 2019 table from Palm Grove Farms
   - one blog post without a source
3. Wrote the table to \`treatment-cost.md\`.

> The pumping number is an estimate. The report says plus or minus 20 percent.

To get the total again:

\`\`\`sh
cd ~/Desktop/Research
python3 total.py --input treatment-cost.md --currency usd --round 2 --explain-every-step-of-the-sum
\`\`\`

The best single page is [the Hill summary](https://hill-pumps.example/reports/treatment?year=2026). The method is on https://www.linkedin.com/company/hill-pumps-example.

---

### Open point

Do you want the numbers in riyals too?`;

export const SECOND_REPLY = `Done. Here is what changed:

- **2 rows** were already contacted and are out of the queue
- The other 20 stay, in the same order
- A copy of the old file is in \`queue/send-queue.backup.csv\`

The next 6 go out at 13:30.`;

/* Worst case ----------------------------------------------------------- */

export const WORD_500 = 'Unbreakable'.repeat(46).slice(0, 500);

export const COMMAND_300 = Array.from({ length: 300 }, (_, i) =>
  i === 150
    ? `echo "a line with a hidden turn: \u202Etxt.exe\u202C and more" ${WORD_500}`
    : i % 40 === 7
      ? `curl --silent --output part-${i}.json "https://files.example.test/export?part=${i}&${'filter=all&'.repeat(30)}"`
      : `mv "queue/old/file-${i}.csv" "queue/new/file-${i}.csv" && echo "moved ${i} of 300"`,
).join('\n');

export const FILE_400 = `queue/${'a-very-long-file-name-that-does-not-stop-'.repeat(10)}`.slice(0, 396) + '.csv';

const COLS = Array.from({ length: 12 }, (_, i) => i + 1);

export const WORST_REPLY = `# A heading that is far too long for one line and goes on about the Intercontinental Water Treatment Consortium and its many divisions

هذا رد باللغة العربية فيه **كلمات مهمة** و\`code\` ورابط: [صفحة التقرير](https://reports.example.test/ar/2026/summary). هل تريد أن أكمل؟

- النقطة الأولى
- النقطة الثانية
  - نقطة داخلية

| ${COLS.map((c) => `Column ${c}`).join(' | ')} |
|${COLS.map((c) => (c % 3 === 0 ? '---:' : c % 3 === 1 ? '---' : ':-:')).join('|')}|
| ${COLS.map((c) => (c === 4 ? WORD_500.slice(0, 120) : c === 7 ? 'A cell with a whole sentence in it that has to wrap somewhere' : `value ${c}`)).join(' | ')} |
| ${COLS.map((c) => (c === 2 ? 'قيمة عربية' : String(c * 1111))).join(' | ')} |

${WORD_500}

\`\`\`
${'one very long line of code without an end '.repeat(12)}
\`\`\`

1. One
   1. Two
      1. Three
         1. Four
            1. Five
               1. Six with a sentence that is long enough to wrap in a narrow window

<script>alert('this is text')</script> <img src=x onerror=alert(1)>

[A link that lies: https://www.linkedin.com](https://linkedin.com.session-check.example/login?next=${'x'.repeat(200)}) and [a script](javascript:alert(1)).

![A chart of the cost](https://images.example.test/chart.png)

**Bold that never ends and a \`tick that never ends`;
