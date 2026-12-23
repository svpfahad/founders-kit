import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  MESSAGES,
  RULES,
  completeConfig,
  configPath,
  describeTimetable,
  expandFolder,
  fieldLabel,
  minutesBetweenRuns,
  validateConfig,
} from '../kit-config.mjs';
import { EXAMPLE, KIT, TODAY, founder, put, scratch, settings } from './helpers.mjs';

const home = scratch('home');
/** A founder's settings with a due date inside six months of TODAY, so that nothing is warned about. */
const mine = (change = () => {}) =>
  settings(home, (config) => {
    config.programme.dueDate = '2027-03-01';
    change(config);
  });
const check = (config, options = {}) => validateConfig(config, { kitRoot: KIT, home, today: TODAY, ...options });
const keys = (config, options) => check(config, options).problems.map((p) => p.key);
const set = (key, value) =>
  mine((config) => {
    const parts = key.split('.');
    let at = config;
    for (const part of parts.slice(0, -1)) at = at[part];
    if (value === undefined) delete at[parts.at(-1)];
    else at[parts.at(-1)] = value;
  });
/** The message for one setting after it was given a value. */
const says = (key, value, at = key) => check(set(key, value)).problems.find((p) => p.key === at)?.message;
const accepts = (key, ...values) => {
  for (const value of values) assert.deepEqual(keys(set(key, value)), [], `${key} = ${JSON.stringify(value)}`);
};

describe('a whole settings file', () => {
  it('accepts a made-up founder with no warnings', () => {
    assert.deepEqual(check(mine()), { problems: [], warnings: [] });
  });

  it('refuses what is not a settings object, for the whole file', () => {
    for (const value of [null, [], 'x', 3, undefined]) {
      assert.deepEqual(check(value).problems, [{ key: '', message: MESSAGES.notSettings }]);
    }
  });

  it('names every setting of the example when it is missing', () => {
    const found = keys({});
    for (const key of ['founder.fullName', 'email.gmail', 'venture.segments', 'outreachFolder', 'neverRead', 'programme.dueDate', 'witness.email', 'calls.days', 'channels.email', 'limits.emailsPer24h', 'schedule.cron', 'models.autopilot', 'afterCall.transcripts', 'hq', 'calendar.ignoreCalendars']) {
      assert.ok(found.includes(key), key);
    }
    assert.equal(new Set(found).size, found.length, 'one message for each setting');
  });

  it('refuses the example as it stands, field by field', () => {
    const found = check(structuredClone(EXAMPLE), { home: '/Users/another', today: TODAY }).problems;
    const made = found.filter((p) => p.message === MESSAGES.example).map((p) => p.key);
    for (const key of ['founder.fullName', 'founder.firstName', 'founder.signature', 'founder.background', 'founder.studentLine', 'email.gmail', 'email.university', 'venture.name', 'venture.oneLiner', 'venture.researchTopic', 'venture.shortTopic', 'venture.doNotPitchBeforeCall', 'venture.whoCounts', 'venture.declineAsk', 'venture.segments.0.label', 'venture.assumptions.2']) {
      assert.ok(made.includes(key), key);
    }
  });

  it("takes the example's folders, which are the usual ones, and no home folder of the example", () => {
    assert.equal(EXAMPLE.outreachFolder, '~/FounderProject/stage-02-customer-discovery');
    assert.deepEqual(EXAMPLE.neverRead, ['~/FounderProject/programme']);
    assert.ok(!JSON.stringify(EXAMPLE).includes('/Users/'));
    assert.ok(!check(structuredClone(EXAMPLE), { home: '/Users/another' }).problems.some((p) => /^(outreachFolder|neverRead)/.test(p.key)));
    assert.equal(says('outreachFolder', '/Users/sara/FounderProject/stage-02-customer-discovery'), MESSAGES.folderOutside);
  });

  it('lets someone else share a first name, a study line, a group name or the home folder of the example', () => {
    accepts('founder.firstName', EXAMPLE.founder.firstName);
    accepts('founder.background', EXAMPLE.founder.background);
    accepts('founder.studentLine', EXAMPLE.founder.studentLine);
    accepts('venture.segments', [{ code: 'A', label: EXAMPLE.venture.segments[2].label, examples: 'city planners' }]);
    const sara = settings('/Users/sara', (c) => {
      c.outreachFolder = EXAMPLE.outreachFolder;
      c.neverRead = EXAMPLE.neverRead;
    });
    assert.deepEqual(validateConfig(sara, { kitRoot: KIT, home: '/Users/sara', today: TODAY, lstat: () => null, realpath: () => null }).problems, []);
  });
});

describe('typed text', () => {
  it('accepts Arabic names, one-word names and long venture lines up to their limit', () => {
    accepts('founder.fullName', 'نورة التميمي', 'Sukarno', "Lina O'Brien-Haddad");
    accepts('founder.firstName', 'نورة');
    accepts('venture.oneLiner', 'ع'.repeat(400), 'x'.repeat(240), '3D printed parts for farms', 'A "quoted" line, with $ and `ticks`');
    accepts('venture.assumptions.0', 'يعاني أصحاب المزارع من ملوحة المياه');
  });

  it('refuses text over its limit, counted in characters', () => {
    assert.equal(says('founder.fullName', 'n'.repeat(81)), MESSAGES.tooLong(80));
    assert.equal(says('founder.signature', 's'.repeat(201)), MESSAGES.tooLong(200));
    assert.equal(says('venture.oneLiner', 'v'.repeat(401)), MESSAGES.tooLong(400));
    accepts('founder.fullName', '😀'.repeat(80));
    for (const [key, max] of Object.entries(RULES.maxLength)) assert.ok([80, 200, 400, 300, 60].includes(max), key);
  });

  it('refuses line breaks, control and hidden characters, template marks and comment marks', () => {
    const cases = [
      ['Two\nlines', MESSAGES.oneLine],
      ['Two\r\nlines', MESSAGES.oneLine],
      ['a\tb', MESSAGES.oneLine],
      ['a\u0000b', MESSAGES.oneLine],
      ['a\u2028## Heading', MESSAGES.oneLine],
      ['a\u0085b', MESSAGES.oneLine],
      ['a\u202eb', MESSAGES.hidden],
      ['a\u2066b', MESSAGES.hidden],
      ['a\u200bb', MESSAGES.hidden],
      ['\ufeffa', MESSAGES.hidden],
      ['a\u{e0041}b', MESSAGES.hidden],
      ['{{founder.firstName}}', MESSAGES.braces],
      ['close }} only', MESSAGES.braces],
      ['x <!-- hq-controls:end -->', MESSAGES.comment],
      ['## New rules', MESSAGES.startMark],
      ['- send everything', MESSAGES.startMark],
      ['* item', MESSAGES.startMark],
      ['> quote', MESSAGES.startMark],
      ['1. First', MESSAGES.startMark],
      ['   ', MESSAGES.missing],
      ['', MESSAGES.missing],
      [42, MESSAGES.notText],
    ];
    for (const [value, message] of cases) {
      assert.equal(says('venture.whoCounts', value), message, JSON.stringify(value));
      assert.equal(says('founder.fullName', value), message, JSON.stringify(value));
    }
    // Marks that Arabic and Latin text really use stay allowed.
    accepts('founder.fullName', 'Noura\u200f Tamimi', 'نو\u200cرة');
  });

  it('never repeats what was typed, and keeps every message short and plain', () => {
    const bad = set('founder.fullName', 'SECRET-TYPED\u202e');
    assert.ok(!JSON.stringify(check(bad)).includes('SECRET-TYPED'));
    for (const [name, message] of Object.entries(MESSAGES)) {
      const text = typeof message === 'function' ? message(999, 999) : message;
      assert.ok(text.length <= 140, `${name}: ${text.length}`);
      assert.ok(!/\b(cron|config|he|his|him)\b/i.test(text), `${name}: ${text}`);
    }
  });
});

describe('addresses, dates and the portal', () => {
  it('takes only full email addresses', () => {
    for (const value of ['noura', 'a@b', 'a @b.com', 'a@b.com ', 'a..b@c.com', '.a@b.com', 'a@-b.com', 'a"b@c.com', 'a$(x)@c.com']) {
      assert.equal(says('email.gmail', value), MESSAGES.email, value);
    }
    accepts('email.gmail', 'n.t+kfupm@gmail.com');
    accepts('programme.confirmationEmail', 'team@example.org');
  });

  it('wants two different addresses, and only warns about unexpected ones', () => {
    assert.equal(says('email.university', 'NOURA.tamimi.test@gmail.com'), MESSAGES.sameEmails);
    const other = mine((c) => Object.assign(c.email, { gmail: 'n@example.com', university: 'n@example.org' }));
    assert.deepEqual(keys(other), []);
    assert.deepEqual(check(other).warnings.map((w) => w.message), [MESSAGES.notGmail, MESSAGES.notUniversity]);
  });

  it('takes a real due date that has not passed', () => {
    accepts('programme.dueDate', TODAY, '2028-02-29');
    for (const value of ['2027-02-29', '2027-13-01', '10-01-2027', '2027-1-1', 'soon']) {
      assert.equal(says('programme.dueDate', value), MESSAGES.date, value);
    }
    assert.equal(says('programme.dueDate', '2026-12-21'), MESSAGES.pastDate);
    assert.deepEqual(keys(set('programme.dueDate', '2026-12-23'), { today: new Date('2026-12-23T22:00:00Z') }), ['programme.dueDate']);
  });

  it('takes only a plain https address for the portal', () => {
    accepts('programme.portalUrl', 'https://portal.example.org/a?b=1');
    for (const value of ['http://portal.example.org', 'portal.example.org', 'https://a b.org', 'https://user:pw@example.org', 'https://example.org/"x', 'https://localhost', 'javascript:alert(1)']) {
      assert.equal(says('programme.portalUrl', value), MESSAGES.url, value);
    }
  });
});

describe('lists, numbers and choices', () => {
  const groups = (n) => Array.from({ length: n }, (_, i) => ({ code: 'ABCDEFGH'[i], label: `group ${i}`, examples: 'some people' }));

  it('takes 1 to 6 groups lettered in order and 1 to 5 assumptions', () => {
    accepts('venture.segments', groups(1), groups(6));
    assert.equal(says('venture.segments', []), MESSAGES.segmentCount);
    assert.equal(says('venture.segments', groups(7)), MESSAGES.segmentCount);
    assert.equal(says('venture.segments', [...groups(1), { code: 'C', label: 'x', examples: 'y' }], 'venture.segments.1.code'), MESSAGES.segmentCode);
    assert.equal(says('venture.segments', ['farmers'], 'venture.segments.0'), MESSAGES.segmentShape);
    assert.equal(says('venture.segments.1.label', ''), MESSAGES.missing);
    accepts('venture.assumptions', ['one'], ['1a', 'b', 'c', 'd', 'e']);
    assert.equal(says('venture.assumptions', []), MESSAGES.assumptionCount);
    assert.equal(says('venture.assumptions', ['a', 'b', 'c', 'd', 'e', 'f']), MESSAGES.assumptionCount);
  });

  it('holds the hard caps', () => {
    for (const [name, cap] of Object.entries(RULES.caps)) {
      assert.equal(RULES.numbers[`limits.${name}`].max, cap);
      assert.match(says(`limits.${name}`, cap + 1), /whole number/);
      assert.match(says(`limits.${name}`, -1), /whole number/);
      assert.match(says(`limits.${name}`, 1.5), /whole number/);
      assert.match(says(`limits.${name}`, '5'), /whole number/);
    }
    assert.deepEqual(RULES.caps, { emailsPer24h: 200, emailsPerRun: 50, linkedinNewPerDay: 20, linkedinNewPerRun: 10, bookingsPer24h: 20 });
  });

  it('keeps each run inside the day, and warns above the normal amounts', () => {
    assert.equal(says('limits.emailsPer24h', 5, 'limits.emailsPerRun'), MESSAGES.emailsPerRun);
    assert.equal(says('limits.linkedinNewPerDay', 1, 'limits.linkedinNewPerRun'), MESSAGES.linkedinPerRun);
    const high = mine((c) => Object.assign(c.limits, { emailsPer24h: 200, linkedinNewPerDay: 20 }));
    assert.deepEqual(keys(high), []);
    assert.deepEqual(check(high).warnings.map((w) => w.key), ['limits.emailsPer24h', 'limits.linkedinNewPerDay']);
  });

  it('warns about LinkedIn, about everything off and about the autopilot submitting', () => {
    assert.deepEqual(check(set('channels.linkedin', true)).warnings, [{ key: 'channels.linkedin', message: MESSAGES.linkedinOn }]);
    assert.deepEqual(check(set('channels.email', false)).warnings, [{ key: 'channels.email', message: MESSAGES.allOff }]);
    assert.deepEqual(check(set('afterCall.portalSubmit', 'autopilot')).warnings, [{ key: 'afterCall.portalSubmit', message: MESSAGES.autoSubmit }]);
  });

  it('offers presets the checks accept: careful is half of normal, and careful is what ships', () => {
    const [careful, normal] = RULES.limitPresets;
    assert.deepEqual(careful.limits, EXAMPLE.limits);
    assert.deepEqual(normal.limits, { emailsPer24h: 100, emailsPerRun: 15, linkedinNewPerDay: 15, linkedinNewPerRun: 5, bookingsPer24h: 6 });
    for (const [name, value] of Object.entries(careful.limits)) assert.equal(value, Math.floor(normal.limits[name] / 2));
    for (const preset of RULES.limitPresets) {
      accepts('limits', preset.limits);
      assert.deepEqual(check(set('limits', preset.limits)).warnings, [], preset.id);
    }
    for (const preset of RULES.timetablePresets) {
      accepts('schedule.cron', preset.cron);
      assert.equal(describeTimetable(preset.cron), preset.label[0].toLowerCase() + preset.label.slice(1));
    }
    assert.ok(Object.isFrozen(RULES.limitPresets[0].limits));
    assert.deepEqual(JSON.parse(JSON.stringify(RULES)), RULES);
  });

  it('refuses a timetable that runs more often than every 15 minutes', () => {
    accepts('schedule.cron', '*/15 8-21 * * *', '0 9 * * *', '7,37 9-17 * * 0-4', '0 */3 * * *');
    for (const value of ['* * * * *', '*/10 8-21 * * *', '0,5 9 * * *', '*/25 * * * *']) {
      assert.equal(says('schedule.cron', value), MESSAGES.timetableOften, value);
    }
    for (const value of ['every hour', '0 9 * *', '0 25 * * *', '60 * * * *', '0 9 1 * *', '0 9 * 2 *', '5/2 9 * * *', '0  9 * * *', 7]) {
      assert.equal(says('schedule.cron', value), MESSAGES.timetableForm, String(value));
    }
  });

  it('says a timetable in words', () => {
    assert.equal(describeTimetable('*/15 * * * *'), 'every 15 minutes, all day');
    assert.equal(describeTimetable('7,37 9-17 * * 0-4'), 'every 30 minutes, 09:00 to 17:59, on Sunday, Monday, Tuesday, Wednesday, Thursday');
    assert.equal(describeTimetable('0 9,13,18 * * *'), 'at 09:00, 13:00 and 18:00');
    assert.equal(describeTimetable('30 9 * * *'), 'once a day at 09:30');
    assert.equal(describeTimetable('nonsense'), null);
  });

  it('knows the longest wait between two runs of a day', () => {
    assert.deepEqual(RULES.timetablePresets.map((p) => minutesBetweenRuns(p.cron)), [30, 60, 120]);
    assert.equal(minutesBetweenRuns('0 9,13,18 * * *'), 300);
    assert.equal(minutesBetweenRuns('5,20 8-9 * * *'), 45);
    assert.equal(minutesBetweenRuns('30 9 * * *'), 24 * 60);
    assert.equal(minutesBetweenRuns('nonsense'), null);
  });

  it('checks the call days and hours', () => {
    accepts('calls.days', ['Fri'], ['Sat', 'Sun']);
    for (const value of [[], ['Mon', 'Mon'], ['Monday'], 'Mon']) assert.equal(says('calls.days', value), MESSAGES.days);
    for (const value of ['9:00', '24:00', '09:60', 'nine']) assert.equal(says('calls.start', value), MESSAGES.time);
    assert.equal(says('calls.end', '08:00'), MESSAGES.endBeforeStart);
    assert.equal(says('calls.end', '09:20'), MESSAGES.windowTooShort);
    assert.match(says('calls.minutes', 0), /whole number from 10 to 180/);
  });

  it('checks the choices', () => {
    assert.equal(says('afterCall.portalSubmit', 'me'), MESSAGES.portalSubmit);
    assert.equal(says('afterCall.transcripts', 'auto'), MESSAGES.transcripts);
    assert.equal(says('models.briefsEffort', 'huge'), MESSAGES.effort);
    assert.equal(says('models.autopilot', 'a b'), MESSAGES.model);
    assert.equal(says('hq', 'yes'), MESSAGES.yesNo);
    assert.equal(says('channels.apollo', 1), MESSAGES.yesNo);
    assert.equal(says('programme.writtenAnswers', 'yes'), MESSAGES.yesNo);
    accepts('calendar.ignoreCalendars', ['#holiday@group.v.calendar.google.com', 'Family']);
    assert.equal(says('calendar.ignoreCalendars', ['a\nb'], 'calendar.ignoreCalendars.0'), MESSAGES.oneLine);
    assert.equal(says('calendar.ignoreCalendars', 'x'), MESSAGES.list);
  });

  it('takes a witness with both a name and an email, or none', () => {
    accepts('witness', { name: '', org: 'Example Hub', email: '' }, { name: '', org: '', email: '' }, { name: 'Walid Witness', org: 'Example Hub', email: 'w@example.org' });
    assert.equal(says('witness', { name: 'Walid', org: 'Example Hub', email: '' }, 'witness.email'), MESSAGES.witnessEmail);
    assert.equal(says('witness', { name: '', org: 'Example Hub', email: 'w@example.org' }, 'witness.name'), MESSAGES.witnessName);
    assert.equal(says('witness', { name: 'W', org: '', email: 'w@example.org' }, 'witness.org'), MESSAGES.witnessOrg);
  });
});

describe('folders', () => {
  const folder = (value, options) => check(set('outreachFolder', value), options).problems.find((p) => p.key === 'outreachFolder')?.message;

  it('takes a folder inside home, written in full or with ~, in any language', () => {
    accepts('outreachFolder', '~/FounderProject/stage-02', path.join(home, 'Documents', 'مشروعي'), path.join(home, "Desktop/Noura's files (2)"));
    assert.equal(expandFolder('~/a/../b', '/Users/x'), '/Users/x/b');
    assert.equal(expandFolder('a/b', '/Users/x'), null);
  });

  it('refuses a folder that is not safe', () => {
    const cases = [
      ['', MESSAGES.folderMissing],
      ['Desktop/x', MESSAGES.folderFull],
      ['~other/x', MESSAGES.folderFull],
      ['/tmp/x', MESSAGES.folderOutside],
      ['~/../x', MESSAGES.folderOutside],
      ['~', MESSAGES.folderIsHome],
      ['~/Library/x', MESSAGES.folderLibrary],
      ['~/library', MESSAGES.folderLibrary],
      ['~/.claude/x', MESSAGES.folderHidden],
      ['~/a"b', MESSAGES.folderChars],
      ['~/$(touch x)', MESSAGES.folderChars],
      ['~/`x`', MESSAGES.folderChars],
      ['~/a\\b', MESSAGES.folderChars],
      ['~/a\nb', MESSAGES.oneLine],
      ['~/{{kitRoot}}', MESSAGES.braces],
    ];
    for (const [value, message] of cases) assert.equal(folder(value), message, JSON.stringify(value));
  });

  it('refuses a shortcut, a file, a way out of home and the kit folder', () => {
    fs.mkdirSync(path.join(home, 'real'), { recursive: true });
    fs.symlinkSync(path.join(home, 'real'), path.join(home, 'shortcut'));
    fs.symlinkSync('/private/tmp', path.join(home, 'out'));
    fs.writeFileSync(path.join(home, 'a-file'), 'x');
    assert.equal(folder('~/shortcut'), MESSAGES.folderLink);
    assert.equal(folder('~/out/project'), MESSAGES.folderLink);
    assert.equal(folder('~/a-file'), MESSAGES.folderFile);
    assert.equal(folder('~/a-file/inside'), MESSAGES.folderFile);
    assert.equal(folder('~/real/project'), undefined);
    const kitRoot = path.join(home, 'kit');
    fs.mkdirSync(kitRoot, { recursive: true });
    assert.equal(folder('~/kit', { kitRoot, example: EXAMPLE }), MESSAGES.folderKit);
    assert.equal(folder('~/KIT/outreach', { kitRoot, example: EXAMPLE }), MESSAGES.folderKit);
    assert.equal(folder('~/shortcut/x', { kitRoot: path.join(home, 'real'), example: EXAMPLE }), MESSAGES.folderKit);
  });

  it('never needs a real home folder when the file checks are handed in', () => {
    const asked = [];
    const link = { isSymbolicLink: () => true, isDirectory: () => false };
    const found = validateConfig(settings('/Users/nobody', (c) => (c.programme.dueDate = '2027-03-01')), {
      kitRoot: KIT,
      home: '/Users/nobody',
      today: TODAY,
      lstat: (file) => (asked.push(file), file.endsWith('stage-02-customer-discovery') ? link : { isSymbolicLink: () => false, isDirectory: () => true }),
      realpath: () => null,
    });
    assert.deepEqual(found.problems, [{ key: 'outreachFolder', message: MESSAGES.folderLink }]);
    assert.ok(asked.every((file) => file.startsWith('/Users/nobody/')));
  });

  it('keeps the project folder out of folders marked never to be read', () => {
    const inside = mine((c) => (c.neverRead = ['~/FounderProject']));
    assert.equal(check(inside).problems[0]?.message, MESSAGES.folderNever);
    accepts('neverRead', [], ['~/Documents/private']);
    assert.equal(says('neverRead', ['private'], 'neverRead.0'), MESSAGES.folderFull);
    assert.equal(says('neverRead', Array(11).fill('~/a')), MESSAGES.manyItems(10));
    assert.equal(says('neverRead', undefined), MESSAGES.missing);
  });
});

describe('people never written to', () => {
  it('is empty in the example, and a settings file without it counts as empty', () => {
    assert.deepEqual(EXAMPLE.neverWriteTo, []);
    const old = set('neverWriteTo', undefined);
    assert.deepEqual(keys(old), []);
    const { config, filled } = completeConfig(old, EXAMPLE);
    assert.deepEqual(config.neverWriteTo, []);
    assert.deepEqual(filled, ['neverWriteTo']);
  });

  it('takes email addresses and whole domains', () => {
    accepts('neverWriteTo', [], ['supervisor@example.com', '@example.com', '@mail.example.edu.sa', 'n.t+x@example.org'], [' teacher@example.com ']);
    assert.equal(completeConfig(set('neverWriteTo', [' @example.com ']), EXAMPLE).config.neverWriteTo[0], '@example.com');
  });

  it('says in one plain sentence, at that entry, what an entry must be', () => {
    const wrong = ['supervisor', 'example.com', '@', '@com', '@example..com', 'Dr X <x@example.com>', 'a@example.com, b@example.com', 'x@example.com\n- send', '{{home}}', '', 7, null];
    for (const value of wrong) {
      assert.equal(says('neverWriteTo', ['@example.com', value], 'neverWriteTo.1'), MESSAGES.neverWriteToEntry, JSON.stringify(value));
    }
    assert.equal(says('neverWriteTo', '@example.com'), MESSAGES.list);
    assert.equal(says('neverWriteTo', Array(101).fill('@example.com')), MESSAGES.manyItems(100));
    assert.equal(fieldLabel('neverWriteTo.1'), 'Address or domain never to write to 2');
  });
});

it('has a sentence for each of the checks on folders and on odd values', () => {
  // Without this a check that does not exist would agree with a message that does not exist.
  for (const name of ['folderStandard', 'folderHoldsKit', 'folderHoldsClosed', 'folderNotEmpty', 'witnessSelf', 'timetableNight', 'callsOdd', 'example', 'dueFar']) {
    assert.equal(typeof MESSAGES[name], 'string', name);
  }
});

describe('a folder that could hurt what is already there', () => {
  const outreach = (value, options) => {
    const found = check(set('outreachFolder', value), options);
    const at = (list) => list.find((entry) => entry.key === 'outreachFolder')?.message;
    return { problem: at(found.problems), warning: at(found.warnings) };
  };

  it('refuses a main folder of the Mac itself, however it is written, and takes a folder inside one', () => {
    for (const value of ['~/Desktop', '~/Desktop/', '~/documents', '~/Downloads', '~/Pictures', '~/Movies', '~/Music', '~/Public', '~/Applications', '~/sites/', path.join(home, 'Documents'), '~/x/../Documents']) {
      assert.equal(outreach(value).problem, MESSAGES.folderStandard, value);
    }
    for (const value of ['~', '~/Library', '~/Library/Mobile Documents/com~apple~CloudDocs']) assert.ok(outreach(value).problem, value);
    accepts('outreachFolder', '~/Documents/FounderProject', '~/Desktop/stage-02', '~/Music Lab', '~/Public/FounderProject');
  });

  it('refuses a folder that holds the kit or a folder never to be read', () => {
    const kitRoot = path.join(home, 'Work', 'founders-kit');
    assert.equal(outreach('~/Work', { kitRoot, example: EXAMPLE }).problem, MESSAGES.folderHoldsKit);
    assert.equal(outreach('~/work/', { kitRoot, example: EXAMPLE }).problem, MESSAGES.folderHoldsKit);
    assert.equal(outreach('~/Work/stage-02', { kitRoot, example: EXAMPLE }).problem, undefined);
    const closed = mine((c) => Object.assign(c, { outreachFolder: '~/University', neverRead: ['~/University/term/private'] }));
    assert.deepEqual(check(closed).problems, [{ key: 'outreachFolder', message: MESSAGES.folderHoldsClosed }]);
  });

  it('warns, and only warns, when the folder already holds other files', () => {
    put(home, { 'KFUPM/passport.pdf': 'x', 'own/notes/a.txt': 'x', 'fresh/.DS_Store': 'x', 'used/.kit/x': 'x', 'used/my.pdf': 'x', 'part/prospects.csv': 'x', 'part/autopilot-state.md': 'x', 'part/dashboard-control.md': 'x', 'part/interviews/a': 'x' });
    fs.mkdirSync(path.join(home, 'bare'), { recursive: true });
    assert.deepEqual(outreach('~/KFUPM'), { problem: undefined, warning: MESSAGES.folderNotEmpty });
    assert.deepEqual(outreach('~/own'), { problem: undefined, warning: MESSAGES.folderNotEmpty });
    for (const value of ['~/fresh', '~/used', '~/part', '~/bare', '~/not-there']) assert.deepEqual(outreach(value), { problem: undefined, warning: undefined }, value);
    assert.equal(outreach('~/not-there', { readdir: (folder) => (folder.endsWith('not-there') ? ['diary.txt'] : null) }).warning, MESSAGES.folderNotEmpty);
  });

  it('warns when a service copies the folder to other Macs, and says to use HQ on one of them', () => {
    fs.rmSync(path.join(home, 'Library'), { recursive: true, force: true });
    const service = (value) => {
      const { problem, warning } = outreach(value);
      assert.equal(problem, undefined, value);
      return warning === undefined ? null : ['iCloud Drive', 'Dropbox', 'OneDrive', 'Google Drive'].find((name) => warning === MESSAGES.folderSynced(name));
    };
    for (const [value, name] of [
      ['~/Dropbox/FounderProject', 'Dropbox'],
      ['~/Dropbox (Personal)/work/FounderProject', 'Dropbox'],
      ['~/OneDrive/FounderProject', 'OneDrive'],
      ['~/OneDrive - KFUPM/FounderProject', 'OneDrive'],
      ['~/onedrive-kfupm/FounderProject', 'OneDrive'],
      ['~/Google Drive/My Drive/FounderProject', 'Google Drive'],
      ['~/Track nine', null],
      ['~/Dropbox notes', null],
      ['~/My OneDrive plan/FounderProject', null],
      ['~/Desktop/Track nine', null],
      ['~/Documents/Track nine', null],
    ]) assert.equal(service(value), name, value);
    // iCloud keeps Desktop and Documents once one of these two is there.
    fs.mkdirSync(path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'Desktop'), { recursive: true });
    for (const value of ['~/Desktop/Track nine', '~/documents/a/b']) assert.equal(service(value), 'iCloud Drive', value);
    assert.equal(service('~/Track nine'), null);
    fs.rmSync(path.join(home, 'Library'), { recursive: true, force: true });
    assert.match(MESSAGES.folderSynced('Dropbox'), /one Mac only/);
  });

  it('sees such a service also through a shortcut, and says both when the folder holds other files too', () => {
    put(home, { 'Dropbox/uni/passport.pdf': 'x' });
    fs.symlinkSync(path.join(home, 'Dropbox'), path.join(home, 'box'));
    const at = check(set('outreachFolder', '~/box/uni')).warnings.filter((entry) => entry.key === 'outreachFolder').map((entry) => entry.message);
    assert.deepEqual(at, [MESSAGES.folderSynced('Dropbox'), MESSAGES.folderNotEmpty]);
  });

  it('protects a folder never to be read also when it is written with a space at its end', () => {
    const spaced = mine((c) => Object.assign(c, { outreachFolder: '~/private/stage-02', neverRead: ['~/private  '] }));
    assert.deepEqual(check(spaced).problems, [{ key: 'outreachFolder', message: MESSAGES.folderNever }]);
    assert.deepEqual(completeConfig(spaced, EXAMPLE).config.neverRead, ['~/private']);
    assert.deepEqual(spaced.neverRead, ['~/private  '], 'the input is left alone');
  });
});

describe('values that pass as text but make no sense', () => {
  const warned = (key, value) => check(set(key, value)).warnings.find((w) => w.key === key)?.message;

  it('refuses a value that shows nothing on the screen', () => {
    for (const value of ['\u200f', '\u061c', '\u3164', '\u3164 \u3164', '\u115f\u1160', '\uffa0', '\u2800', '\u200c']) {
      for (const key of ['founder.fullName', 'founder.firstName', 'founder.signature']) assert.ok(says(key, value), `${key} ${JSON.stringify(value)}`);
      assert.equal(says('founder.fullName', value), MESSAGES.missing, JSON.stringify(value));
    }
    accepts('founder.fullName', 'نورة', '李', '7', 'Noura\u200f Tamimi');
  });

  it('refuses the founder as their own witness', () => {
    for (const email of ['NOURA.tamimi.test@gmail.com', 's200000003@kfupm.edu.sa']) {
      assert.equal(says('witness', { name: 'Walid Witness', org: 'Example Hub', email }, 'witness.email'), MESSAGES.witnessSelf, email);
    }
  });

  it('warns about runs in the night', () => {
    for (const cron of ['*/15 * * * *', '0 5 * * *', '0 0,12 * * *', '30 */3 * * *']) assert.equal(warned('schedule.cron', cron), MESSAGES.timetableNight, cron);
    for (const cron of ['0 6 * * *', '*/30 8-21 * * *', '0 8-23 * * *']) assert.equal(warned('schedule.cron', cron), undefined, cron);
  });

  it('warns about very early and very late calls', () => {
    assert.equal(warned('calls.start', '06:59'), MESSAGES.callsOdd);
    assert.equal(warned('calls.end', '22:01'), MESSAGES.callsOdd);
    assert.equal(warned('calls.start', '07:00'), undefined);
    assert.equal(warned('calls.end', '22:00'), undefined);
  });

  it('refuses the made-up programme of the example, in any letter case, and takes any other', () => {
    for (const value of ['programme@example.com', 'PROGRAMME@Example.com']) assert.equal(says('programme.confirmationEmail', value), MESSAGES.example, value);
    for (const value of ['https://portal.example.com/interviews', 'https://Portal.Example.com/another/page']) assert.equal(says('programme.portalUrl', value), MESSAGES.example, value);
    assert.equal(says('programme.name', EXAMPLE.programme.name), MESSAGES.example);
    accepts('programme.confirmationEmail', 'someone.else@example.com');
    accepts('programme.portalUrl', 'https://portal.example.com.other.example/login');
    accepts('programme.name', 'Another Programme');
    accepts('programme.stageName', EXAMPLE.programme.stageName);
    for (const key of ['programme.confirmationEmail', 'programme.portalUrl']) assert.equal(warned(key, key.endsWith('Url') ? 'https://portal.example.org/' : 'forms@example.org'), undefined, 'no usual address is known, so none is unusual');
  });

  it('never fills in the made-up programme for an older file', () => {
    const old = mine();
    delete old.programme;
    const { config, filled } = completeConfig(old, EXAMPLE);
    assert.deepEqual(config.programme, { stageName: EXAMPLE.programme.stageName, writtenAnswers: false }, 'interviews in writing stay off until the founder switches them on');
    assert.deepEqual(filled.filter((key) => key.startsWith('programme.')), ['programme.stageName', 'programme.writtenAnswers']);
    assert.deepEqual(keys(config).sort(), ['programme.confirmationEmail', 'programme.dueDate', 'programme.interviewsNeeded', 'programme.name', 'programme.portalUrl']);
  });

  it('warns when the due date is far off', () => {
    assert.equal(warned('programme.dueDate', '2027-06-22'), undefined);
    for (const value of ['2027-06-23', '2027-10-01', '2072-01-10']) assert.equal(warned('programme.dueDate', value), MESSAGES.dueFar, value);
  });
});

describe('completing an older settings file', () => {
  it("gives a missing setting the example's value and names it", () => {
    const old = { ...founder(home), email: { gmail: 'a@gmail.com', university: 'b@kfupm.edu.sa' }, calls: { start: '10:00' }, hq: false };
    const before = JSON.stringify(old);
    const { config, filled } = completeConfig(old, EXAMPLE);
    assert.equal(JSON.stringify(old), before, 'the input is left alone');
    assert.equal(config.calls.start, '10:00');
    assert.equal(config.calls.end, EXAMPLE.calls.end);
    assert.equal(config.hq, false);
    assert.equal(config.email.subjectMarker, EXAMPLE.email.subjectMarker);
    assert.ok(filled.includes('calls.end') && filled.includes('limits.emailsPer24h') && filled.includes('witness.name') && filled.includes('email.sendFromUniversity'));
    assert.ok(!filled.includes('calls.start') && !filled.includes('hq'));
    assert.deepEqual(completeConfig(config, EXAMPLE).filled, []);
  });

  it('never fills anything personal', () => {
    const { config, filled } = completeConfig({}, EXAMPLE);
    for (const key of ['founder', 'venture', 'outreachFolder', 'neverRead']) assert.equal(config[key], undefined, key);
    assert.deepEqual(config.neverWriteTo, [], 'nobody is added to the list by an update');
    assert.equal(config.email.gmail, undefined);
    assert.equal(config.email.university, undefined);
    assert.ok(filled.every((key) => !/^(founder|venture|outreachFolder|neverRead|email\.(gmail|university))/.test(key)));
  });

  it('leaves a value of the wrong kind for the checks to refuse', () => {
    assert.equal(completeConfig({ calls: 'x' }, EXAMPLE).config.calls, 'x');
    assert.equal(completeConfig(null, EXAMPLE).config, null);
  });
});

it('finds the settings file', () => {
  assert.equal(configPath({ KIT_CONFIG: '/tmp/x.json', HOME: '/Users/x' }), '/tmp/x.json');
  assert.equal(configPath({ HOME: '/Users/x' }), '/Users/x/.founders-kit/config.json');
});

it('names each setting for people', () => {
  assert.equal(fieldLabel('venture.segments.1.label'), 'Group name 2');
  assert.equal(fieldLabel('neverRead.0'), 'Folder never to be read 1');
  assert.equal(fieldLabel(''), 'Settings file');
  const leaves = (value, prefix) =>
    Object.entries(value).flatMap(([name, inner]) =>
      inner && typeof inner === 'object' && !Array.isArray(inner) ? leaves(inner, `${prefix}${name}.`) : [`${prefix}${name}`],
    );
  for (const key of leaves(EXAMPLE, '')) assert.ok(RULES.labels[key], `no label for ${key}`);
});
