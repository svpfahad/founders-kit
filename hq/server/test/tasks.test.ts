import './helpers/env.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HOME, PATHS, tilde } from '../src/config.ts';
import { nextRun, parseCron } from '../src/lib/cron.ts';
import { SourceError } from '../src/lib/files.ts';
import { toIso } from '../src/lib/time.ts';
import {
  findTimetableFiles,
  modelLabel,
  parseTimetable,
  readInstructions,
  readTaskRecords,
  toScheduledTask,
} from '../src/readers/tasks.ts';
import { homeText } from './helpers/paths.ts';
import { must } from './helpers/util.ts';

const NOW = new Date('2026-12-20T16:45:00Z');
const TIMETABLE = 'Library/Application Support/Claude/claude-code-sessions/org-1/acct-1/scheduled-tasks.json';

function entry(extra: Record<string, unknown>): Record<string, unknown> {
  return { id: 'task-one', displayName: 'Task one', cronExpression: '0 9 * * *', enabled: true, ...extra };
}

describe('parseTimetable', () => {
  const records = parseTimetable(JSON.parse(homeText(TIMETABLE)));
  const record = (id: string) => must(records.find((r) => r.id === id), id);

  it('reads the tasks and drops the one whose id is "../../evil"', () => {
    assert.deepEqual(
      records.map((r) => r.id),
      ['stage02-autopilot', 'morning-list', 'sunthu-checks', 'march-reminder', 'manual-only'],
    );
  });

  it('reads the fields of the autopilot task', () => {
    const t = record('stage02-autopilot');
    assert.equal(t.name, 'Outreach autopilot');
    assert.equal(t.cron, '*/15 7-22 * * *');
    assert.equal(t.enabled, true);
    assert.equal(t.model, 'claude-sonnet-5-5');
    assert.equal(t.cwd, '/home/example/projects/ft-demo');
    assert.equal(t.mode, 'acceptEdits');
    assert.equal(must(t.lastRunAt).toISOString(), '2026-12-20T16:30:00.000Z');
  });

  it('reads switched-off tasks and their timetables', () => {
    assert.equal(record('morning-list').enabled, false);
    assert.equal(record('morning-list').cron, '30 9 * * *');
    assert.equal(record('sunthu-checks').cron, '*/30 8-16 * * 0-4');
    assert.equal(record('march-reminder').cron, '0 9 1-10 3 *');
  });

  it('reads a null cron expression as no timetable', () => {
    assert.equal(record('manual-only').cron, null);
  });

  it('uses the id as the name when there is no display name', () => {
    assert.equal(record('manual-only').name, 'manual-only');
  });

  it('reads a missing or unreadable last run as null', () => {
    assert.equal(record('sunthu-checks').lastRunAt, null);
    assert.equal(record('march-reminder').lastRunAt, null);
    assert.equal(record('manual-only').lastRunAt, null);
  });

  it('builds the instructions path only from the fixed folder and the id, never from "filePath"', () => {
    for (const r of records) {
      assert.equal(r.file, path.join(PATHS.tasksDir, r.id, 'SKILL.md'));
      assert.ok(!r.file.includes('somewhere'));
    }
  });

  it('drops ids that are not safe', () => {
    const list = [
      '../../evil',
      '../x',
      'a/b',
      'a b',
      'a\\b',
      'a\0b',
      'é',
      '',
      'x'.repeat(81),
      'semi;colon',
      '$(cmd)',
    ].map((id) => entry({ id }));
    assert.deepEqual(parseTimetable({ scheduledTasks: list }), []);
  });

  it('keeps ids of letters, digits, dots, dashes and underscores up to 80 characters', () => {
    const ids = ['stage02-autopilot', 'A_b.c-1', 'x'.repeat(80)];
    const got = parseTimetable({ scheduledTasks: ids.map((id) => entry({ id })) });
    assert.deepEqual(
      got.map((r) => r.id),
      ids,
    );
  });

  it(
    'drops the ids "." and ".."',
    () => {
      const got = parseTimetable({ scheduledTasks: [entry({ id: '..' }), entry({ id: '.' })] });
      for (const r of got) {
        assert.ok(path.resolve(r.file).startsWith(PATHS.tasksDir + path.sep), `${r.id} -> ${r.file}`);
      }
    },
  );

  it('skips entries that are not objects or have a non-text id', () => {
    const got = parseTimetable({ scheduledTasks: [null, 5, 'text', { id: 7 }, {}, entry({})] });
    assert.deepEqual(
      got.map((r) => r.id),
      ['task-one'],
    );
  });

  it('is enabled only when "enabled" is exactly true', () => {
    const got = parseTimetable({
      scheduledTasks: [
        entry({ id: 'a', enabled: true }),
        entry({ id: 'b', enabled: 'true' }),
        entry({ id: 'c', enabled: 1 }),
        entry({ id: 'd', enabled: undefined }),
      ],
    });
    assert.deepEqual(
      got.map((r) => r.enabled),
      [true, false, false, false],
    );
  });

  it('reads a last run given as a number of milliseconds', () => {
    const got = parseTimetable({ scheduledTasks: [entry({ lastRunAt: 1797800000000 })] });
    assert.equal(must(must(got[0]).lastRunAt).getTime(), 1797800000000);
  });

  it('reads a blank cron expression as no timetable', () => {
    const got = parseTimetable({ scheduledTasks: [entry({ cronExpression: '   ' })] });
    assert.equal(must(got[0]).cron, null);
  });

  it('gives an empty list for an app file with no tasks', () => {
    assert.deepEqual(parseTimetable({ scheduledTasks: [] }), []);
  });

  it('says the app changed its format when the list is missing', () => {
    for (const bad of [null, {}, [], { scheduledTasks: 'x' }, { tasks: [] }, 'text', 5]) {
      assert.throws(
        () => parseTimetable(bad),
        (error: unknown) => error instanceof SourceError && /changed how it stores scheduled tasks/.test(error.plain),
      );
    }
  });
});

describe('findTimetableFiles and readTaskRecords', () => {
  it('finds the timetable file of every account folder', () => {
    const files = findTimetableFiles().map((f) => path.relative(HOME, f));
    assert.deepEqual(files.map((f) => path.basename(path.dirname(f))).sort(), ['acct-1', 'acct-2']);
  });

  it('picks the account that has tasks and not the empty one', () => {
    const records = readTaskRecords();
    assert.equal(records.length, 5);
    assert.equal(records[0]?.id, 'stage02-autopilot');
  });
});

describe('modelLabel', () => {
  it('turns a model id into a short name', () => {
    assert.equal(modelLabel('claude-sonnet-5-5'), 'Sonnet');
    assert.equal(modelLabel('claude-opus-5'), 'Opus');
    assert.equal(modelLabel('claude-fable-1'), 'Fable');
    assert.equal(modelLabel('CLAUDE-HAIKU-4'), 'Haiku');
  });

  it('gives back an id it does not know', () => {
    assert.equal(modelLabel('some-new-model'), 'some-new-model');
    assert.equal(modelLabel(''), '');
  });
});

describe('toScheduledTask', () => {
  const records = readTaskRecords();
  const task = (id: string) => toScheduledTask(must(records.find((r) => r.id === id), id), NOW);

  it('describes the autopilot task', () => {
    const t = task('stage02-autopilot');
    assert.equal(t.name, 'Outreach autopilot');
    assert.equal(t.timetable, 'Every 15 min, 07:00 to 22:45');
    assert.equal(t.enabled, true);
    assert.equal(t.model, 'Sonnet');
    assert.equal(t.mode, 'acceptEdits');
    assert.equal(t.cron, '*/15 7-22 * * *');
    assert.equal(new Date(must(t.lastRunAt)).toISOString(), '2026-12-20T16:30:00.000Z');
  });

  it('works out the next run in the Mac time zone, strictly after now', () => {
    const t = task('stage02-autopilot');
    const expected = must(nextRun(must(parseCron('*/15 7-22 * * *')), NOW));
    assert.equal(t.nextRunAt, toIso(expected));
    assert.ok(new Date(must(t.nextRunAt)).getTime() > NOW.getTime());
    assert.ok(new Date(must(t.nextRunAt)).getTime() - NOW.getTime() <= 15 * 60_000 + 60 * 60_000 * 9);
  });

  it('has no next run when the task is off or has no timetable', () => {
    assert.equal(task('morning-list').nextRunAt, null);
    assert.equal(task('sunthu-checks').nextRunAt, null);
    assert.equal(task('manual-only').nextRunAt, null);
  });

  it('puts the timetable in words', () => {
    assert.equal(task('morning-list').timetable, 'Daily at 09:30');
    assert.equal(task('sunthu-checks').timetable, 'Every 30 min, 08:00 to 16:30, Sun to Thu');
    assert.equal(task('march-reminder').timetable, '1 to 10 Mar at 09:00');
    assert.equal(task('manual-only').timetable, 'No timetable');
    assert.equal(task('manual-only').cron, null);
  });

  it('names the model, or gives the raw id', () => {
    assert.equal(task('morning-list').model, 'Opus');
    assert.equal(task('sunthu-checks').model, 'Fable');
    assert.equal(task('march-reminder').model, 'some-new-model');
    assert.equal(task('manual-only').model, '');
  });

  it('reads the summary from the description in the instructions file', () => {
    assert.equal(task('stage02-autopilot').summary, 'Runs the customer-discovery outreach on a timetable.');
  });

  it('takes the quotes off a quoted description', () => {
    assert.equal(task('morning-list').summary, 'Reads the to-do list in the morning.');
  });

  it('gives an empty summary when there is no instructions file', () => {
    assert.equal(task('sunthu-checks').summary, '');
    assert.equal(task('manual-only').summary, '');
  });

  it('shows a folder outside the home folder as it is and an empty one as empty', () => {
    assert.equal(task('stage02-autopilot').folder, '/home/example/projects/ft-demo');
    assert.equal(task('manual-only').folder, '');
  });

  it('gives no last run for a task that never ran', () => {
    assert.equal(task('sunthu-checks').lastRunAt, null);
  });
});

describe('tilde', () => {
  it('writes a path under the home folder with "~"', () => {
    assert.equal(tilde(path.join(HOME, 'Desktop', 'FounderProject')), '~/Desktop/FounderProject');
    assert.equal(tilde(HOME), '~');
  });

  it('leaves other paths alone', () => {
    assert.equal(tilde('/usr/local'), '/usr/local');
    assert.equal(tilde('/home/example/projects'), '/home/example/projects');
  });
});

describe('readInstructions', () => {
  const records = readTaskRecords();

  it('reads the instructions file of a task', () => {
    const out = readInstructions(must(records.find((r) => r.id === 'stage02-autopilot')));
    assert.equal(out.id, 'stage02-autopilot');
    assert.equal(out.name, 'Outreach autopilot');
    assert.match(out.text, /^---\nname: stage02-autopilot\n/);
    assert.match(out.text, /Write what you did under Run log\./);
    assert.equal(out.path, '~/.claude/scheduled-tasks/stage02-autopilot/SKILL.md');
    assert.ok(out.savedAt && !Number.isNaN(new Date(out.savedAt).getTime()));
  });

  it('says in plain words when the file is not there', () => {
    assert.throws(
      () => readInstructions(must(records.find((r) => r.id === 'manual-only'))),
      (error: unknown) => error instanceof SourceError && error.plain === 'SKILL.md was not found.',
    );
  });
});
