/* "Stopped" wins: HQ may stop the autopilot by itself, and never starts it or lets more go out by itself. */
import './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeEach, describe, it, mock } from 'node:test';
import { addNote, addTick, askForm, askMissed, endPause, hasStep, pauseAutopilot, readControl, readsControlFile, resumeAutopilot, said, setChannel } from '../src/control.ts';
import { database, getValue, recentAudit } from '../src/db.ts';
import { Sources } from '../src/readers/sources.ts';
import { AUTOPILOT_SKILL, CONTROL_FILE, controlText, installControls, STAGE02_DIR, startRunning, stepText } from './helpers/control.ts';
import { must } from './helpers/util.ts';

installControls();

const NOW = new Date('2026-12-20T16:45:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const read = (now = NOW) => readControl(new Sources(now));
const line = () => /^Autopilot: .*$/m.exec(controlText())?.[0];
const HELD = 'Autopilot: PAUSED until the founder resumes';
const stored = () => getValue<any>('control', null);

/** Nothing can be written into the outreach folder while `fn` runs. */
function locked<T>(fn: () => T): T {
  fs.chmodSync(STAGE02_DIR, 0o500);
  try {
    return fn();
  } finally {
    fs.chmodSync(STAGE02_DIR, 0o700);
  }
}

/** The database takes no change while `fn` runs. */
function dbShut<T>(fn: () => T): T {
  database().exec('PRAGMA query_only = 1');
  try {
    return fn();
  } finally {
    database().exec('PRAGMA query_only = 0');
  }
}

beforeEach(async () => {
  fs.rmSync(CONTROL_FILE, { force: true });
  await startRunning(NOW);
});

describe('a stop that HQ did not write', () => {
  const STOPS: [string, () => void][] = [
    ['by hand', () => fs.writeFileSync(CONTROL_FILE, controlText().replace('Autopilot: RUNNING', 'Autopilot: PAUSED'))],
    ['by HQ on a second Mac, with an end', () => fs.writeFileSync(CONTROL_FILE, controlText().replace('Autopilot: RUNNING', 'Autopilot: PAUSED until 2026-12-20 20:45 Riyadh'))],
    ['with an empty file', () => fs.writeFileSync(CONTROL_FILE, '')],
    ['with the file gone', () => fs.rmSync(CONTROL_FILE)],
    ['with a file nobody can read', () => fs.chmodSync(CONTROL_FILE, 0)],
    ['with a file far too large', () => fs.writeFileSync(CONTROL_FILE, `Autopilot: RUNNING\n${'x'.repeat(300_000)}`)],
    ['without the line', () => fs.writeFileSync(CONTROL_FILE, controlText().replace('Autopilot: RUNNING\n', ''))],
    ['with a line that is not one of the two', () => fs.writeFileSync(CONTROL_FILE, controlText().replace('Autopilot: RUNNING', 'Autopilot: running again?'))],
    ...[
      'AUTOPILOT PAUSED', 'Autopilot: PAUSED (was RUNNING until 2026-12-20 19:00)', 'Autopilot: RUNNING\nAUTOPILOT PAUSED', 'Autopilot: RUNNING\n**Autopilot**: PAUSED',
      'Autopilot: RUNNING\n- Autopilot: stop everything at once', 'Autopilot: RUNNING\nAutopilot is PAUSED', 'Autopilot: RUNNING\nAutopilot (asked by Noor): stop please',
    ].map((words): [string, () => void] => [`with the words ${JSON.stringify(words)}`, () => fs.writeFileSync(CONTROL_FILE, controlText().replace('Autopilot: RUNNING', words))]),
    ['with both lines', () => fs.writeFileSync(CONTROL_FILE, controlText().replace('Autopilot: RUNNING', 'Autopilot: RUNNING\nAutopilot: PAUSED'))],
  ];
  for (const [name, stop] of STOPS) {
    it(`holds until the founder resumes: ${name}`, () => {
      stop();
      const state = read(at(1));
      assert.equal(line(), HELD);
      assert.deepEqual([must(state.paused).until, must(state.paused).by], [null, 'outside']);
      assert.equal(state.pauseFailed, undefined);
      read(at(5000));
      assert.equal(line(), HELD);
      assert.equal(recentAudit(20).filter((a) => a.action === 'autopilot.stopped_outside').length > 0, true);
      resumeAutopilot(at(5001));
      assert.equal(line(), 'Autopilot: RUNNING');
      assert.equal(read(at(5002)).paused, null);
    });
  }

  it('is not undone by any other click', () => {
    const clicks: [string, () => void][] = [
      ['a note', () => addNote('Try the two architects first', at(1))],
      ['a channel switch', () => setChannel('email', false, at(1))],
      ['a tick', () => addTick('Entry that is done now', at(1))],
      ['a form', () => askForm({ no: '05', date: '2026-12-20', who: 'aaaaaaaaaaaa-111111111111' }, at(1))],
      ['a missed call', () => askMissed({ no: '06', date: '2026-12-20', who: 'bbbbbbbbbbbb-222222222222' }, at(1))],
      ['a pause with an end', () => pauseAutopilot('hour', at(1))],
    ];
    for (const [name, click] of clicks) {
      resumeAutopilot(NOW);
      fs.writeFileSync(CONTROL_FILE, controlText().replace('Autopilot: RUNNING', 'Autopilot: PAUSED'));
      click();
      assert.equal(line(), HELD, name);
      read(at(200));
      assert.equal(line(), HELD, `${name}, later`);
    }
  });

  it("a pause without an end is not shortened by a later pause with an end, for example from a window that has not caught up", () => {
    pauseAutopilot('open', NOW);
    pauseAutopilot('hour', at(1));
    assert.equal(line(), HELD);
    pauseAutopilot('morning', at(2));
    assert.equal(line(), HELD);
    const later = read(at(3 * 3600));
    assert.equal(must(later.paused).until, null);
    assert.equal(must(later.paused).by, undefined, 'it is still the pause from HQ');
    // The other way round it does count: the longer pause replaces the shorter one.
    resumeAutopilot(at(3 * 3600 + 1));
    pauseAutopilot('hour', at(3 * 3600 + 2));
    pauseAutopilot('open', at(3 * 3600 + 3));
    assert.equal(line(), HELD);
  });

  it('of two pauses with an end the later one holds, in either order, and Resume still ends it', () => {
    pauseAutopilot('morning', NOW);
    const morning = must(must(read(at(1)).paused).until);
    pauseAutopilot('hour', at(2));
    assert.equal(must(read(at(3)).paused).until, morning, 'an old window does not shorten it');
    resumeAutopilot(at(4));
    assert.equal(read(at(5)).paused, null);
    pauseAutopilot('hour', at(6));
    const hour = must(must(read(at(7)).paused).until);
    assert.ok(new Date(hour).getTime() < new Date(morning).getTime());
    pauseAutopilot('morning', at(8));
    assert.equal(must(read(at(9)).paused).until, morning, 'the longer one replaces the shorter one');
  });

  it('counts for one channel too, also when only its line is gone', () => {
    fs.writeFileSync(CONTROL_FILE, controlText().replace('- Email: ON', '- Email: OFF'));
    addNote('Something else', at(1));
    assert.match(controlText(), /- LinkedIn: ON\n- Email: OFF\n- WhatsApp: ON/);
    assert.equal(line(), 'Autopilot: RUNNING');
    fs.writeFileSync(CONTROL_FILE, controlText().replace('- LinkedIn: ON\n', ''));
    assert.equal(read(at(2)).channels.linkedin.on, false);
    assert.match(controlText(), /- LinkedIn: OFF\n- Email: OFF\n- WhatsApp: ON/);
    setChannel('email', true, at(3));
    assert.match(controlText(), /- LinkedIn: OFF\n- Email: ON\n- WhatsApp: ON/);
  });

  for (const words of ['- **Email**: OFF', '- E-mail: OFF', '- Email (Gmail): off', '- Email OFF', '- Email: PAUSED', '- EMAIL OFF', '- Email: stop for today', '- Email: ON\n- EMAIL OFF', '- Email: ON\n- Email: off, please']) {
    it(`counts for one channel in other words too: ${JSON.stringify(words)}`, () => {
      fs.writeFileSync(CONTROL_FILE, controlText().replace('- Email: ON', words));
      assert.deepEqual(Object.values(read(at(1)).channels).map((c) => c.on), [true, false, true]);
      assert.equal(line(), 'Autopilot: RUNNING');
      assert.match(controlText(), /- LinkedIn: ON\n- Email: OFF\n- WhatsApp: ON/);
    });
  }

  for (const words of ['STOP', 'Paused', '- stop', '**STOP**', '> please stop', 'Stop writing to everybody', 'pause until Sunday', 'HALT!', '1. stopped', '!!! STOP !!!', '(STOP)', '\u{1F6D1} STOP', 'توقف', '- أوقف كل شيء']) {
    it(`counts as a line of its own above the notes, with RUNNING left standing: ${JSON.stringify(words)}`, () => {
      fs.writeFileSync(CONTROL_FILE, controlText().replace('Autopilot: RUNNING', `Autopilot: RUNNING\n${words}`));
      const state = read(at(1));
      assert.equal(line(), HELD);
      assert.equal(must(state.paused).by, 'outside');
      resumeAutopilot(at(2));
      assert.equal(line(), 'Autopilot: RUNNING');
    });
  }

  for (const words of ['- stop', '- Stop sending', 'STOP!', '- pause everything', '- please stop it', '- stop the autopilot', '2. Stop for today', '- stop all emails', '!!! STOP !!!', '- توقف الآن']) {
    it(`counts among the notes when it is about everything: ${JSON.stringify(words)}`, () => {
      fs.writeFileSync(CONTROL_FILE, controlText().replace('- none', words));
      assert.equal(must(read(at(1)).paused).by, 'outside');
      assert.equal(line(), HELD);
    });
  }

  it('is not a note about one person or one thing that begins with "stop"', () => {
    const text = controlText();
    for (const words of ['- stop writing to Sam Okoye', '- Stop by the workshop on Sunday', '- Pause five minutes between messages', '- stopping is not what I mean', '- Stopwatch: 20 minutes a call', '- أوقف الرسائل إلى سامي']) {
      assert.deepEqual(said(text.replace('- none', words)), { running: true, mayRun: true, until: null, off: [] }, words);
    }
  });

  it('is not an ordinary line that somebody wrote into the file', () => {
    const lines = [
      '- LinkedIn: stop writing to Sam Okoye', '- Email: stop using the old template', '- Autopilot: stop asking me about the portal', 'Autopilot: stop asking me about the portal',
      '- LinkedIn: off-limits is Sam Okoye', '- WhatsApp: stop after one unanswered message', '- Email OFF hours are after 21:00', '- Email: pause the follow-ups for the two architects',
      '- LinkedIn: 5 more people in Riyadh', '- Email: write to the two architects first', '- Email the two architects, OFFICE hours only', '- Autopilot: write shorter emails from now on',
      '- Autopilot: pause five minutes between messages', 'The autopilot paused twice yesterday.', '- WhatsApp: offer it only when they ask', '- Email: "off the record" quotes stay out', '- Email:',
    ];
    const text = controlText();
    for (const words of lines) {
      assert.deepEqual(said(text.replace('- none', words)), { running: true, mayRun: true, until: null, off: [] }, `as a note: ${words}`);
      // Under the switches too. Only the autopilot's own line has to be exactly right.
      if (!words.startsWith('Autopilot:')) assert.deepEqual(said(text.replace('- WhatsApp: ON', `- WhatsApp: ON\n${words}`)).off, [], `as a switch: ${words}`);
    }
    const outside = () => recentAudit(1000).filter((a) => a.action === 'autopilot.stopped_outside').length;
    const before = outside();
    fs.writeFileSync(CONTROL_FILE, text.replace('- none', lines.join('\n')));
    const state = read(at(1));
    assert.equal(state.paused, null);
    assert.deepEqual(Object.values(state.channels).map((c) => c.on), [true, true, true]);
    assert.equal(outside(), before);
  });

  it('is not a note the founder typed in HQ', () => {
    addNote('Autopilot: PAUSED', at(1));
    addNote('Email: OFF please', at(1));
    assert.deepEqual(said(controlText()), { running: true, mayRun: true, until: null, off: [] });
  });

  it('never works the other way round: RUNNING and ON in the file start nothing that HQ stopped', () => {
    setChannel('email', false, NOW);
    pauseAutopilot('open', NOW);
    fs.writeFileSync(CONTROL_FILE, controlText().replace(/Autopilot: .*/, 'Autopilot: RUNNING').replace('- Email: OFF', '- Email: ON'));
    const state = read(at(1));
    assert.equal(line(), HELD);
    assert.match(controlText(), /- Email: OFF/);
    assert.equal(must(state.paused).by, undefined);
  });
});

describe('two halves, the database and the file', () => {
  it('a Resume whose file cannot be written leaves the autopilot paused, on every side', () => {
    pauseAutopilot('open', NOW);
    locked(() => assert.throws(() => resumeAutopilot(at(1))));
    assert.equal(line(), HELD);
    assert.ok(stored().paused);
    read(at(2));
    assert.equal(line(), HELD);
  });

  it('a Resume whose database cannot be written leaves the autopilot paused', () => {
    pauseAutopilot('open', NOW);
    dbShut(() => assert.throws(() => resumeAutopilot(at(1))));
    assert.equal(line(), HELD);
    read(at(2));
    assert.equal(line(), HELD);
  });

  it('a Pause of which only the file was saved holds', () => {
    dbShut(() => assert.throws(() => pauseAutopilot('open', NOW)));
    assert.equal(line(), HELD);
    assert.ok(read(at(1)).paused);
    read(at(200));
    assert.equal(line(), HELD);
  });

  it('a Pause whose file cannot be written is kept, is not called paused, and is written as soon as that works', () => {
    locked(() => {
      assert.throws(() => pauseAutopilot('open', NOW));
      const state = read(at(1));
      assert.equal(state.paused, null, 'the file still says RUNNING');
      assert.equal(state.pauseFailed, true);
    });
    const state = read(at(2));
    assert.equal(line(), HELD);
    assert.ok(state.paused);
    assert.equal(state.pauseFailed, undefined);
  });

  it('switching a channel off that way is kept as well, and switching one on is not', () => {
    setChannel('email', false, NOW);
    locked(() => assert.throws(() => setChannel('email', true, at(1))));
    assert.equal(read(at(2)).channels.email.on, false);
    assert.match(controlText(), /- Email: OFF/);
  });
});

describe('a repair that fails', () => {
  it('is reported and tried again at every look, and nothing is called paused meanwhile', () => {
    pauseAutopilot('open', NOW);
    fs.writeFileSync(CONTROL_FILE, 'Autopilot: RUNNING\n');
    locked(() => {
      for (const minute of [1, 2, 3]) {
        const state = read(at(minute));
        assert.equal(state.pauseFailed, true);
        assert.equal(state.paused, null);
      }
    });
    const state = read(at(4));
    assert.equal(line(), HELD);
    assert.equal(state.pauseFailed, undefined);
    assert.ok(state.paused);
  });
});

describe('a stop that HQ could not write over a line that says RUNNING', () => {
  it('is not called a pause: the autopilot may read the other line', () => {
    fs.writeFileSync(CONTROL_FILE, controlText().replace('Autopilot: RUNNING', 'Autopilot: RUNNING\nAUTOPILOT PAUSED'));
    locked(() => {
      const state = read(at(1));
      assert.equal(state.pauseFailed, true);
    });
    read(at(2));
    assert.equal(line(), HELD);
  });
});

describe('a database that knows nothing', () => {
  it('counts as paused, whatever the file says', () => {
    for (const text of ['Autopilot: RUNNING\n- LinkedIn: ON\n- Email: ON\n- WhatsApp: ON\n', null]) {
      database().exec('DELETE FROM kv');
      if (text === null) fs.rmSync(CONTROL_FILE);
      else fs.writeFileSync(CONTROL_FILE, text);
      assert.ok(read(at(1)).paused);
      assert.equal(line(), HELD);
    }
  });
});

describe("the task's text", () => {
  it('counts only when it names the control file of this outreach folder, by its full path', () => {
    assert.equal(readsControlFile(stepText()), true);
    assert.equal(readsControlFile(`cat "${CONTROL_FILE}".`), true);
    assert.equal(readsControlFile(`cat ${CONTROL_FILE.normalize('NFD')}`), true);
    for (const text of [
      'Read dashboard-control.md first.',
      stepText('/Users/example/Old/dashboard-control.md'),
      `cat /Volumes/Copy${CONTROL_FILE}`,
      `cat ${CONTROL_FILE}.bak`,
      `cat ${CONTROL_FILE}-old`,
    ]) assert.equal(readsControlFile(text), false, text);
  });

  it('has the step only when both marks are there once, in order, around that path', () => {
    assert.equal(hasStep(`Before.\n${stepText()}After.`), true);
    for (const text of [
      '',
      CONTROL_FILE,
      stepText('/Users/example/Old/dashboard-control.md'),
      stepText().replace(/<!-- hq-controls:end -->/, ''),
      stepText().replace(/<!-- hq-controls:start.*-->/, ''),
      stepText() + stepText(),
      `${stepText('/x')}${CONTROL_FILE}`,
    ]) assert.equal(hasStep(text), false, text);
  });

  it('that reads another folder never makes a pause here a pause', () => {
    const saved = fs.readFileSync(AUTOPILOT_SKILL, 'utf8');
    installControls({ file: '/Users/example/Old/dashboard-control.md' });
    try {
      pauseAndCatch();
      const state = read(at(1));
      assert.equal(state.installed, false);
      assert.equal(state.paused, null);
      assert.throws(() => resumeAutopilot(at(2)));
      assert.equal(line(), HELD, 'the pause is written all the same');
    } finally {
      fs.writeFileSync(AUTOPILOT_SKILL, saved);
    }
    assert.ok(read(at(3)).paused);
  });

  function pauseAndCatch(): void {
    assert.throws(() => pauseAutopilot('open', NOW), { plain: 'Steering the autopilot from HQ is not switched on yet.' });
  }
});

describe('a folder that macOS does not let HQ look into', () => {
  /** As after an update of HQ, until the founder presses Allow. */
  const WAYS: [string, (fn: () => void) => void][] = [
    ['the folder is closed', (fn) => {
      fs.chmodSync(STAGE02_DIR, 0);
      try {
        fn();
      } finally {
        fs.chmodSync(STAGE02_DIR, 0o700);
      }
    }],
    ['the file can be seen and not opened, as with the privacy switches of macOS', (fn) => {
      const open = fs.openSync;
      const shut = mock.method(fs, 'openSync', (file: fs.PathLike, ...rest: [fs.OpenMode, fs.Mode?]) => {
        if (String(file).startsWith(STAGE02_DIR)) throw Object.assign(new Error('EPERM: operation not permitted, open'), { code: 'EPERM' });
        return open(file, ...rest);
      });
      try {
        fn();
      } finally {
        shut.mock.restore();
      }
    }],
  ];
  const known = () => JSON.stringify([getValue('control', null), getValue('controlDigest', ''), recentAudit(200)]);
  /** Another date on the file, so that HQ really looks again, as a server that has just started does. */
  const touch = () => fs.utimesSync(CONTROL_FILE, at(-60), at(-60));

  for (const [way, blocked] of WAYS) {
    it(`is no stop: ${way}`, () => {
      touch();
      const before = known();
      const text = controlText();
      blocked(() => {
        for (const minute of [1, 2, 3]) {
          const state = read(at(minute));
          assert.deepEqual([state.paused, state.blocked, state.pauseFailed, state.cause], [null, true, undefined, undefined]);
          assert.equal(endPause(at(minute)), false);
        }
        const sources = new Sources(at(3));
        readControl(sources);
        assert.equal(sources.ok('control'), false, 'Health shows it as a source that cannot be read');
      });
      assert.equal(known(), before, 'nothing stored and nothing logged');
      assert.equal(controlText(), text);
      const after = read(at(4));
      assert.deepEqual([after.paused, after.blocked, after.cause], [null, undefined, undefined]);
      assert.equal(line(), 'Autopilot: RUNNING');
      assert.equal(known(), before);
    });

    it(`decides at the first look that works, and takes over a stop that stands there: ${way}`, () => {
      fs.writeFileSync(CONTROL_FILE, controlText().replace('Autopilot: RUNNING', 'Autopilot: PAUSED'));
      blocked(() => assert.equal(read(at(1)).paused, null));
      assert.equal(stored().paused, null);
      const after = read(at(2));
      assert.deepEqual([must(after.paused).until, must(after.paused).by], [null, 'outside']);
      assert.equal(line(), HELD);
      assert.ok(stored().paused);
    });

    it(`keeps a pause with an end as it is, which then ends as usual: ${way}`, () => {
      pauseAutopilot('hour', NOW);
      touch();
      const before = known();
      blocked(() => {
        assert.equal(read(at(1)).paused, null, 'HQ does not claim a pause it cannot see');
        assert.equal(endPause(at(61)), false);
        read(at(62));
      });
      assert.equal(known(), before);
      assert.equal(endPause(at(63)), true);
      assert.equal(line(), 'Autopilot: RUNNING');
    });

    it(`keeps a Pause that is clicked meanwhile, and refuses Resume: ${way}`, () => {
      const text = controlText();
      blocked(() => assert.throws(() => pauseAutopilot('open', at(1)), /macOS/));
      assert.equal(controlText(), text);
      assert.equal(must(read(at(2)).paused).by, undefined, 'it is the founder\'s own pause');
      assert.equal(line(), HELD);
      const before = known();
      blocked(() => {
        assert.throws(() => resumeAutopilot(at(3)), /macOS/);
        assert.throws(() => setChannel('email', false, at(3)), /macOS/);
      });
      assert.equal(known(), before);
      assert.equal(line(), HELD);
    });
  }

  it('is said on Home, and no screen says that the autopilot runs or is paused', async () => {
    const { buildHome, buildTasks, gather } = await import('../src/screens.ts');
    fs.chmodSync(STAGE02_DIR, 0);
    try {
      const home = buildHome(gather(at(1)));
      const row = buildTasks(gather(at(1))).tasks.find((task) => task.id === 'stage02-autopilot');
      assert.deepEqual([row?.pausable, row?.paused], [false, null], 'no switch that would stand on "runs"');
      const { paused, notice, unread } = home.engine.autopilot;
      assert.deepEqual([paused, unread, notice?.alert], [null, true, true]);
      assert.match(notice?.text ?? '', /^HQ cannot read your outreach folder\. /);
      assert.equal(home.needs.filter((item) => item.id === 'pause-not-seen').length, 1);
    } finally {
      fs.chmodSync(STAGE02_DIR, 0o700);
    }
  });
});

describe('the instructions the kit writes', () => {
  it('name every part of the file by the heading HQ writes', () => {
    const step = fs.readFileSync(new URL('../../scripts/autopilot-step0.template.md', import.meta.url), 'utf8');
    pauseAutopilot('open', NOW);
    const headings = controlText().split('\n').filter((text) => text.startsWith('## '));
    assert.equal(headings.length, 6);
    for (const heading of headings) assert.ok(step.includes(`"${heading}"`), heading);
  });
});
