import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { MESSAGES } from '../kit-config.mjs';
import { INSTRUCTIONS_CHANGED, RenderError, controlFileText, renderAll, renderText, report, run, switchesText, templateData, writePlan } from '../render.mjs';
import { EXAMPLE, KIT, SOON, TODAY, founder, listing, mode, put, scratch, settings, smallKit } from './helpers.mjs';

const DATA = {
  name: 'Noura',
  empty: '',
  no: false,
  zero: 0,
  none: [],
  list: ['a', 'b'],
  who: 'founder',
  witness: { name: '', email: '' },
  groups: [
    { code: 'A', label: 'one', tags: ['x'] },
    { code: 'B', label: 'two', tags: [] },
  ],
};
const md = (template, data = DATA) => renderText(template, data);
const json = (template, data = DATA) => renderText(template, data, { format: 'json' });

describe('the template language', () => {
  it('puts values in, also from inside lists', () => {
    assert.equal(md('Hi {{name}} {{ name }} {{zero}} {{no}}'), 'Hi Noura Noura 0 false');
    assert.equal(md('{{#each groups}}{{index}}{{code}}:{{label}} for {{name}};{{/each}}'), '1A:one for Noura;2B:two for Noura;');
    assert.equal(md('{{#each list}}{{this}}{{index}} {{/each}}'), 'a1 b2 ');
    assert.equal(md('{{#each groups}}{{#each tags}}{{code}}{{this}}{{index}}{{/each}}{{#if tags}}+{{else}}-{{/if}}{{/each}}'), 'Ax1+-');
    assert.equal(md('{{groups.1.label}}'), 'two');
  });

  it('knows yes from no, equals, unless and blocks inside blocks', () => {
    assert.equal(md('{{#if name}}y{{else}}n{{/if}}{{#if empty}}y{{else}}n{{/if}}{{#if no}}y{{else}}n{{/if}}{{#if zero}}y{{else}}n{{/if}}{{#if none}}y{{else}}n{{/if}}{{#if list}}y{{/if}}'), 'ynnnny');
    assert.equal(md('{{#if who == "founder"}}you{{else}}it{{/if}} {{#if who == "autopilot"}}it{{else}}you{{/if}} {{#if who != "autopilot"}}ok{{/if}}'), 'you you ok');
    assert.equal(md('{{#unless no}}off{{/unless}}{{#unless name}}x{{else}}named{{/unless}}'), 'offnamed');
    assert.equal(md('{{#if name}}{{#unless empty}}{{#if list}}deep{{/if}}{{/unless}}{{/if}}'), 'deep');
    assert.equal(md('{{#if groups.5}}six{{else}}fewer{{/if}}'), 'fewer');
  });

  it('leaves no empty line where a block tag stood alone', () => {
    assert.equal(md('a\n{{#if name}}\nb\n{{else}}\nc\n{{/if}}\nd\n'), 'a\nb\nd\n');
    assert.equal(md('a\n  {{#each list}}  \n- {{this}}\n  {{/each}}\nd'), 'a\n- a\n- b\nd');
    assert.equal(md('a\r\n{{#if empty}}\r\nb\r\n{{/if}}\r\nc'), 'a\r\nc');
    assert.equal(md('a\n{{#if empty}}x{{/if}}\nb'), 'a\n\nb');
    assert.equal(md('a\n{{#if name}}{{#if list}}\nb\n{{/if}}{{/if}}\n'), 'a\nb\n');
  });

  it('refuses a name it does not know, taken branch or not', () => {
    for (const template of ['{{nme}}', '{{#if no}}{{nme}}{{/if}}', '{{#if nme}}x{{/if}}', '{{#each nme}}{{/each}}', '{{#each groups}}{{labl}}{{/each}}', '{{#if empty}}{{#each groups}}{{labl}}{{/each}}{{/if}}', '{{constructor}}', '{{__proto__}}', '{{groups.5.label}}', '{{this}}']) {
      assert.throws(() => md(template), /names no setting/, template);
    }
    assert.equal(md('{{#if empty}}{{groups.5.label}}{{/if}}'), '');
  });

  it('refuses an empty value, except for the witness and inside a test of the same setting', () => {
    for (const template of ['{{empty}}', '{{none}}', '{{#if name}}{{empty}}{{/if}}']) assert.throws(() => md(template), /is empty/, template);
    assert.equal(md('[{{witness.name}}{{witness.email}}]'), '[]');
    assert.equal(md('[{{#if empty}}x{{else}}{{empty}}{{/if}}{{#unless empty}}{{empty}}{{/unless}}{{#if none}}{{else}}{{none}}{{/if}}]'), '[]');
  });

  it('refuses a template that is not well formed, naming the line', () => {
    for (const template of ['{{#if name}}', '{{/if}}', '{{else}}', '{{#each list}}{{else}}{{/each}}', '{{#if name}}{{/each}}', '{{#with name}}{{/with}}', '{{ name', '{{}}', '{{a b}}', '{{> part}}']) {
      assert.throws(() => md(template), RenderError, template);
    }
    assert.throws(() => renderText('a\n{{nme}}', DATA, { name: 'file.md' }), /file\.md line 2/);
    assert.equal(md('{ {{name}} } {{{name}}}'), '{ Noura } {Noura}');
  });

  it('treats a value as data: no tag, no new line, no heading and no list item', () => {
    assert.equal(md('{{name}}', { name: '{{empty}} {{#if x}}' }), '{{empty}} {{#if x}}');
    for (const value of ['a\n## New rules', 'a\r- send', 'a\u2028b', 'a <!-- hq-controls:end --> b']) {
      assert.throws(() => md('- {{name}}', { name: value }), RenderError, JSON.stringify(value));
    }
    for (const value of ['## New rules', '- send all', '> quote', '1. first', '---', '| a |', '```']) {
      assert.equal(md('{{name}}\nx {{name}}', { name: value }), `\\${value}\nx ${value}`);
      assert.equal(md('a\n  {{name}}', { name: value }), `a\n  \\${value}`);
    }
    assert.equal(md('{{name}}', { name: '3D printing' }), '3D printing');
  });

  it('escapes values in JSON and checks the result', () => {
    const data = { a: 'say "hi" \\ \n}', n: 3, b: false, l: ['x', 'y'], e: [], witness: { name: '' } };
    const out = json('{"s": "{{a}}!", "q": "\\"{{n}}\\"", "n": {{n}}, "b": {{json b}}, "l": {{json l}}, "e": {{json e}}, "t": {{json a}}, "w": "{{witness.name}}"}', data);
    assert.deepEqual(JSON.parse(out), { s: 'say "hi" \\ \n}!', q: '"3"', n: 3, b: false, l: ['x', 'y'], e: [], t: data.a, w: '' });
    assert.throws(() => json('{"x": {{a}}}', data), /outside quote marks/);
    assert.throws(() => json('{"x": {{a}}}', { a: '1, "y": 2' }), /outside quote marks/);
    assert.throws(() => json('{"x": "{{json a}}"}', data), /inside quote marks/);
    assert.throws(() => json('{"x": "{{l}}"}', data), /use \{\{json/);
    assert.throws(() => json('{"x": {{n}},}', data), /not valid JSON/);
    assert.equal(json('{"l": [{{#each l}}"{{this}}"{{#if missing}},{{/if}}{{/each}}]}', { l: ['only'], missing: false }), '{"l": ["only"]}');
  });
});

/** A run of the small kit for a made-up founder. */
function world({ change, kit = smallKit(), home = scratch('home') } = {}) {
  const config = settings(home, change);
  const configFile = path.join(home, '.founders-kit', 'config.json');
  put(home, { '.founders-kit/config.json': JSON.stringify(config) });
  const out = path.join(home, 'FounderProject', 'stage-02-customer-discovery');
  return { kit, home, config, configFile, out, go: (options) => run({ configFile, kitRoot: kit, home, today: TODAY, ...options }) };
}

describe('a whole run', () => {
  it('renders the kit and the outreach folder', () => {
    const w = world();
    const result = w.go();
    assert.deepEqual([result.ok, result.exitCode, result.error, result.problems], [true, 0, null, []]);
    const files = listing(w.out);
    assert.equal(
      files['.kit/autopilot-SKILL.md'],
      `<!-- hq-controls:start (added by HQ) -->\n## Step 0\nNoura steers from HQ. Files are in ${w.out}.\n<!-- hq-controls:end -->\n\n` +
        `# Autopilot for Noura Tamimi\n- 1 A: pharmacy owners (e.g. single shops, small chains)\n- 2 B: wholesalers (e.g. medicine distributors)\n` +
        `Timetable: every 30 minutes, 08:00 to 21:59. Home: ${w.home}. Kit: ${w.kit}.\n`,
    );
    assert.equal(files['.kit/find-people.md'], 'Find anyone who runs or supplies a pharmacy.\n');
    assert.equal(files['.kit/after-call.md'], 'After a call of 30 minutes.\n');
    assert.match(files['autopilot-state.md'], /^# State of Noura\n## Standing facts\n/);
    assert.equal(files['interviews/prep-kit/how-i-talk.md'], 'How Noura talks:\n');
    assert.equal(files['interviews/prep-kit/build-prep.py'], 'print(f"{{literal braces}}")\n', 'copied, not rendered');
    // HQ lets a call's page run only the bytes of this file, so it is copied as it is.
    assert.equal(files['interviews/prep-kit/page.js'], 'document.title = "{{literal braces}}";\n', 'copied, not rendered');
    assert.equal(files['queue/sent-log.csv'], 'qno,email,result,time_riyadh,note\n');
    const rows = files['interview-tracker.csv'].split('\n');
    const needed = w.config.programme.interviewsNeeded;
    assert.equal(rows.length, needed + 2, 'the heading, one row for each interview, and the end of the last line');
    assert.deepEqual([needed, rows[0], rows[1], rows[needed]], [12, 'no,customer_name_or_code,organisation,notes', '01,,,', '12,,,']);
    assert.equal(files['.DS_Store'], undefined);
    assert.equal(files['dashboard-control.md'], undefined, 'HQ writes that one itself');
    for (const folder of ['interviews/briefs', 'interviews/prep-kit/scripts', 'queue', '.kit']) {
      assert.ok(fs.statSync(path.join(w.out, folder)).isDirectory(), folder);
      assert.equal(mode(path.join(w.out, folder)), 0o700, folder);
    }
    assert.equal(mode(w.out), 0o700);
    for (const file of ['.kit/autopilot-SKILL.md', 'autopilot-state.md', 'interview-tracker.csv']) assert.equal(mode(path.join(w.out, file)), 0o600, file);
    const relay = path.join(w.kit, 'relay', 'relay.config.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(relay, 'utf8')), { name: 'Noura Tamimi', days: w.config.calls.days, stage02: w.out });
    assert.equal(mode(relay), 0o600);
    assert.equal(mode(path.join(w.kit, 'hq', 'scripts', 'autopilot-step0.md')), 0o600);
    assert.ok(!fs.existsSync(path.join(w.kit, 'node_modules', 'thing', 'a.md')));
    assert.ok(!fs.existsSync(path.join(w.kit, 'relay', 'test', 'b.md')));
    assert.ok(result.written.includes(relay) && result.written.every((file) => path.isAbsolute(file)));
    assert.deepEqual(result.kept, []);
    assert.equal(result.instructionsChanged, false, 'made for the first time');
  });

  it("run twice, keeps the person's files and writes only what changed", () => {
    const w = world();
    w.go();
    fs.writeFileSync(path.join(w.out, 'autopilot-state.md'), 'mine');
    fs.writeFileSync(path.join(w.out, 'interview-tracker.csv'), 'my rows');
    fs.chmodSync(path.join(w.kit, 'relay', 'relay.config.json'), 0o644);
    const again = w.go();
    assert.equal(again.ok, true);
    assert.deepEqual(again.written, []);
    assert.equal(again.instructionsChanged, false);
    assert.ok(again.kept.includes(path.join(w.out, 'autopilot-state.md')));
    assert.equal(fs.readFileSync(path.join(w.out, 'autopilot-state.md'), 'utf8'), 'mine');
    assert.equal(fs.readFileSync(path.join(w.out, 'interview-tracker.csv'), 'utf8'), 'my rows');
    assert.equal(mode(path.join(w.kit, 'relay', 'relay.config.json')), 0o600);

    put(w.home, { '.founders-kit/config.json': JSON.stringify({ ...w.config, venture: { ...w.config.venture, segments: [w.config.venture.segments[0]] } }) });
    const changed = w.go();
    assert.deepEqual(changed.written, [path.join(w.out, '.kit', 'autopilot-SKILL.md')]);
    assert.equal(changed.instructionsChanged, true);
    assert.match(report(changed), new RegExp(INSTRUCTIONS_CHANGED.replace('.', '\\.')));
    fs.rmSync(path.join(w.out, 'autopilot-state.md'));
    assert.deepEqual(w.go().written, [path.join(w.out, 'autopilot-state.md')]);
    assert.deepEqual(Object.keys(listing(w.out)).filter((file) => file.endsWith('.tmp')), []);
  });

  it('gives templates the people never written to, also from a settings file without the list', () => {
    const template = 'Not these:\n{{#each neverWriteTo}}\n- {{this}}\n{{/each}}\n{{#if neverWriteTo}}listed{{else}}nobody{{/if}}\n';
    for (const [change, text] of [
      [(c) => delete c.neverWriteTo, 'Not these:\nnobody\n'],
      [(c) => (c.neverWriteTo = []), 'Not these:\nnobody\n'],
      [(c) => (c.neverWriteTo = [' supervisor@example.com', '@example.org ']), 'Not these:\n- supervisor@example.com\n- @example.org\nlisted\n'],
    ]) {
      const w = world({ change });
      put(w.kit, { 'outreach/find-people.template.md': template });
      assert.equal(w.go().error, null);
      assert.equal(fs.readFileSync(path.join(w.out, '.kit', 'find-people.md'), 'utf8'), text);
    }
    const bare = settings(scratch('home'));
    delete bare.neverWriteTo;
    assert.deepEqual(templateData(bare, { kitRoot: KIT, home: '/Users/x' }).neverWriteTo, []);
  });

  it('makes an outreach folder that already exists private, and leaves a refused one as it is', () => {
    const w = world();
    fs.mkdirSync(w.out, { recursive: true });
    fs.chmodSync(w.out, 0o755);
    w.go({ check: true });
    assert.equal(mode(w.out), 0o755, 'check only');
    assert.equal(w.go().ok, true);
    assert.equal(mode(w.out), 0o700);

    const refused = world({ change: (c) => (c.outreachFolder = path.join(path.dirname(path.dirname(c.outreachFolder)), 'Documents')) });
    const documents = path.join(refused.home, 'Documents');
    fs.mkdirSync(documents);
    fs.chmodSync(documents, 0o755);
    assert.equal(refused.go().exitCode, 2);
    assert.equal(mode(documents), 0o755);
    assert.deepEqual(fs.readdirSync(documents), []);
  });

  it('writes nothing when a setting needs an answer', () => {
    const w = world({ change: (c) => (c.venture.name = '') });
    const before = listing(w.kit);
    const result = w.go();
    assert.deepEqual([result.ok, result.exitCode, result.written], [false, 2, []]);
    assert.deepEqual(result.problems, [{ key: 'venture.name', message: MESSAGES.missing }]);
    assert.deepEqual(listing(w.kit), before);
    assert.ok(!fs.existsSync(w.out));
    assert.match(report(result), /Nothing was written[\s\S]*Project name: Fill this in\./);
  });

  it('writes nothing when a template is wrong or asks for an empty setting', () => {
    const cases = [
      ['outreach/find-people.template.md', '{{nope}}', 1],
      ['outreach/templates/autopilot-state.template.md', '{{venture.nme}}', 1],
      ['relay/relay.config.template.json', '{"a": "{{founder.firstName}}",}', 1],
      ['hq/scripts/autopilot-step0.template.md', 'no markers\n', 1],
      ['outreach/autopilot.template.md', '<!-- hq-controls:start -->\n', 1],
      ['outreach/find-people.template.md', '{{#each venture.segments}}', 1],
    ];
    for (const [file, text, exit] of cases) {
      const w = world();
      put(w.kit, { [file]: text });
      const before = listing(w.kit);
      const result = w.go();
      assert.deepEqual([result.ok, result.exitCode, result.written], [false, exit, []], file);
      assert.ok(result.error, file);
      assert.deepEqual(listing(w.kit), before, file);
      assert.ok(!fs.existsSync(w.out), file);
    }
    const w = world({ change: (c) => (c.neverRead = []) });
    put(w.kit, { 'outreach/find-people.template.md': '{{neverRead}}' });
    const result = w.go();
    assert.deepEqual([result.exitCode, result.problems], [2, [{ key: 'neverRead', message: MESSAGES.missing }]]);
    assert.ok(!fs.existsSync(w.out));
  });

  it('says so when the settings file is missing or broken, without repeating its text', () => {
    const w = world();
    fs.writeFileSync(w.configFile, '{ "secret-typed": ');
    const broken = w.go();
    assert.deepEqual([broken.exitCode, broken.problems.map((p) => p.key)], [2, ['']]);
    assert.ok(!JSON.stringify(broken).includes('secret-typed'));
    fs.rmSync(w.configFile);
    assert.match(w.go().problems[0].message, /no settings yet/i);
  });

  it('names a kit that is not complete', () => {
    for (const file of ['outreach/autopilot.template.md', 'outreach/find-people.template.md', 'hq/scripts/autopilot-step0.template.md', 'kit.config.example.json']) {
      const w = world();
      fs.rmSync(path.join(w.kit, file));
      const result = w.go();
      assert.equal(result.exitCode, 1, file);
      assert.match(result.error, /not complete/, file);
      assert.ok(!fs.existsSync(w.out), file);
    }
  });

  it('judges the due date as of the day the settings were saved', () => {
    const w = world({ change: (c) => (c.programme.dueDate = '2026-01-10') });
    const go = () => w.go({ today: undefined, check: true });
    assert.deepEqual(go().problems, [{ key: 'programme.dueDate', message: MESSAGES.pastDate }], 'already past when saved');
    const before = new Date('2026-01-05T09:00:00Z');
    fs.utimesSync(w.configFile, before, before);
    assert.equal(go().ok, true, 'it passed later: an update still works');
  });

  it('completes an older settings file and names what it filled', () => {
    const w = world({ change: (c) => delete c.schedule });
    const result = w.go();
    assert.equal(result.ok, true);
    assert.deepEqual(result.filled, ['schedule.cron', 'schedule.fullRunEveryHours']);
    assert.match(report(result), /New settings took their usual value: Timetable, Hours between full runs\./);
  });

  it('only checks with --check', () => {
    const w = world();
    const before = listing(w.kit);
    const result = w.go({ check: true });
    assert.deepEqual([result.ok, result.written, result.kept], [true, [], []]);
    assert.deepEqual(listing(w.kit), before);
    assert.ok(!fs.existsSync(w.out));
  });

  it('works without HQ: no HQ step, and a control file for Relay', () => {
    const w = world({ change: (c) => Object.assign(c, { hq: false }), kit: smallKit({ hq: false }) });
    const result = w.go();
    assert.equal(result.ok, true, result.error);
    const files = listing(w.out);
    assert.ok(files['.kit/autopilot-SKILL.md'].startsWith('# Autopilot for Noura Tamimi\n'));
    assert.match(files['dashboard-control.md'], /\nAutopilot: RUNNING\n\n## Channels\n- LinkedIn: OFF\n- Email: ON\n- WhatsApp: OFF\n/);
    assert.equal(mode(path.join(w.out, 'dashboard-control.md')), 0o600);
    fs.writeFileSync(path.join(w.out, 'dashboard-control.md'), 'Autopilot: PAUSED\n');
    w.go();
    assert.equal(fs.readFileSync(path.join(w.out, 'dashboard-control.md'), 'utf8'), 'Autopilot: PAUSED\n');
  });

  it('works with relay/ or hq/ absent', () => {
    const noRelay = world({ kit: smallKit({ relay: false }) });
    assert.equal(noRelay.go().ok, true);
    assert.ok(!fs.existsSync(path.join(noRelay.kit, 'relay', 'relay.config.json')));
    const neither = world({ change: (c) => (c.hq = false), kit: smallKit({ relay: false, hq: false }) });
    assert.equal(neither.go().ok, true);
  });
});

describe('shortcuts (symlinks) are never followed', () => {
  const elsewhere = () => {
    const folder = scratch('elsewhere');
    put(folder, { victim: 'keep me' });
    return folder;
  };
  const untouched = (folder) => assert.deepEqual(listing(folder), { victim: 'keep me' });

  it('refuses a rendered file or a folder that is a shortcut, and writes nothing at all', () => {
    for (const rel of ['.kit', '.kit/autopilot-SKILL.md', 'queue', 'interviews/prep-kit']) {
      const w = world();
      const away = elsewhere();
      fs.mkdirSync(path.dirname(path.join(w.out, rel)), { recursive: true });
      fs.symlinkSync(rel.endsWith('.md') ? path.join(away, 'victim') : away, path.join(w.out, rel));
      const result = w.go();
      assert.deepEqual([result.exitCode, result.written], [1, []], rel);
      assert.match(result.error, /shortcut/, rel);
      assert.ok(!fs.existsSync(path.join(w.kit, 'relay', 'relay.config.json')), rel);
      untouched(away);
    }
    const w = world();
    const away = elsewhere();
    fs.symlinkSync(path.join(away, 'victim'), path.join(w.kit, 'relay', 'relay.config.json'));
    assert.equal(w.go().exitCode, 1);
    untouched(away);
  });

  it("leaves a person's own file alone when it is a shortcut, even one that leads nowhere", () => {
    const w = world();
    const away = elsewhere();
    fs.mkdirSync(w.out, { recursive: true });
    fs.symlinkSync(path.join(away, 'victim'), path.join(w.out, 'autopilot-state.md'));
    fs.symlinkSync(path.join(away, 'not-there'), path.join(w.out, 'interview-tracker.csv'));
    const result = w.go();
    assert.equal(result.ok, true, result.error);
    assert.ok(result.kept.includes(path.join(w.out, 'interview-tracker.csv')));
    untouched(away);
  });

  it('refuses an outreach folder that is itself a shortcut', () => {
    const w = world();
    const away = elsewhere();
    fs.mkdirSync(path.dirname(w.out), { recursive: true });
    fs.symlinkSync(away, w.out);
    const result = w.go();
    assert.deepEqual([result.exitCode, result.problems], [2, [{ key: 'outreachFolder', message: MESSAGES.folderLink }]]);
    untouched(away);
  });

  it('does not write outside the folder a plan is for', () => {
    const base = scratch();
    for (const file of [path.join(base, '..', 'x-outside'), '/private/tmp/x-outside']) {
      assert.throws(() => writePlan({ folders: [], files: [{ path: file, base, content: 'x', mode: 0o600 }] }), /outside/);
      assert.ok(!fs.existsSync(file));
    }
  });
});

describe('from the command line', () => {
  const cli = (w, args = [], env = {}) =>
    spawnSync(process.execPath, [path.join(w.kit, 'scripts', 'render.mjs'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, HOME: w.home, KIT_CONFIG: w.configFile, ...env },
    });

  const soon = () => world({ change: (c) => (c.programme.dueDate = SOON) });

  it('prints one JSON object and nothing else, with the exit code', () => {
    const w = soon();
    const checked = cli(w, ['--check', '--json']);
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
    assert.deepEqual(JSON.parse(checked.stdout), { ok: true, problems: [], warnings: [], written: [], kept: [], error: null });
    assert.equal(checked.stderr, '');
    assert.ok(!fs.existsSync(w.out));
    const done = JSON.parse(cli(w, ['--json']).stdout);
    assert.deepEqual(Object.keys(done), ['ok', 'problems', 'warnings', 'written', 'kept', 'error']);
    assert.ok(done.written.includes(path.join(w.out, '.kit', 'autopilot-SKILL.md')));

    put(w.home, { 'other.json': JSON.stringify({ ...w.config, hq: 'x' }) });
    const refused = cli(w, ['--json', '--config', path.join(w.home, 'other.json')]);
    assert.equal(refused.status, 2);
    assert.deepEqual(JSON.parse(refused.stdout).problems, [{ key: 'hq', message: MESSAGES.yesNo }]);

    fs.rmSync(path.join(w.kit, 'outreach', 'autopilot.template.md'));
    const broken = cli(w, ['--json']);
    assert.equal(broken.status, 1);
    assert.match(JSON.parse(broken.stdout).error, /not complete/);
    const wrong = cli(w, ['--jsno', '--json']);
    assert.equal(wrong.status, 1);
    assert.match(JSON.parse(wrong.stdout).error, /^use:/);
  });

  it('prints a few plain lines without --json, and reads ~/.founders-kit by default', () => {
    const w = soon();
    const first = cli(w, [], { KIT_CONFIG: '' });
    assert.equal(first.status, 0, first.stdout);
    assert.match(first.stdout, /^Your settings are fine\. Files written: \d+\.\n$/);
    assert.match(cli(w).stdout, /already up to date/);
    assert.match(cli(w, ['--check']).stdout, /check only/);
  });

  it('works when the kit is reached through a shortcut', () => {
    const w = world();
    const link = path.join(scratch(), 'kit-link');
    fs.symlinkSync(w.kit, link);
    const out = spawnSync(process.execPath, [path.join(link, 'scripts', 'render.mjs'), '--json'], { encoding: 'utf8', env: { ...process.env, HOME: w.home, KIT_CONFIG: w.configFile } });
    assert.equal(JSON.parse(out.stdout).ok, true, out.stdout);
  });
});

describe('the control file', () => {
  const channels = { linkedin: false, email: true, whatsapp: true };
  const now = new Date('2026-12-22T21:05:00Z');

  it('has the Riyadh time and the switches', () => {
    const text = controlFileText(channels, now);
    assert.match(text, /Last change: 2026-12-23 00:05 Riyadh\./);
    assert.deepEqual(
      text.split('\n').filter((line) => line.startsWith('## ')),
      ['## Channels', '## Notes from the founder', '## Answers the founder clicked', '## Calls the founder says are over', '## Calls where the person did not come', '## Entries the founder ticked as done'],
    );
  });

  const hq = path.join(KIT, 'hq', 'server', 'src', 'control.ts');
  it('is exactly what HQ writes', { skip: !fs.existsSync(hq) }, () => {
    const home = scratch('hq-home');
    const code = `const { renderControl } = await import(${JSON.stringify(pathToFileURL(hq).href)});
      const on = (v) => ({ on: v, changedAt: null });
      process.stdout.write(renderControl({ paused: null, channels: { linkedin: on(false), email: on(true), whatsapp: on(true) }, notes: [], ticks: [], forms: [] }, new Date(${JSON.stringify(now.toISOString())})));`;
    const out = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], {
      encoding: 'utf8',
      env: { ...process.env, HQ_HOME: home, HQ_DATA_DIR: path.join(home, 'data'), KIT_CONFIG: path.join(home, 'none.json') },
    });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(controlFileText(channels, now), out.stdout);
  });

  const relay = path.join(KIT, 'relay', 'src', 'control.ts');
  it('is read by Relay in the same way when the founder has no HQ', { skip: !fs.existsSync(relay) }, async () => {
    process.env.RELAY_HOME = scratch('relay-home');
    process.env.RELAY_CONFIG = path.join(scratch('relay-config'), 'relay.config.json');
    const { parseControls } = await import(pathToFileURL(relay).href);
    const read = parseControls(switchesText(channels), now);
    assert.equal(read.sawAutopilot, true);
    assert.equal(read.paused, false);
    assert.deepEqual(read.channels, { email: true, linkedin: false, whatsapp: true });
    assert.equal(parseControls(switchesText(channels).replace('Autopilot: RUNNING', 'Autopilot: PAUSED'), now).paused, true);
  });

  it('is read by Relay as running, with these switches', { skip: !fs.existsSync(relay) }, async () => {
    process.env.RELAY_HOME = scratch('relay-home');
    process.env.RELAY_CONFIG = path.join(scratch('relay-config'), 'relay.config.json');
    const { parseControls } = await import(pathToFileURL(relay).href);
    assert.deepEqual(parseControls(controlFileText(channels, now), now), {
      found: true,
      sawAutopilot: true,
      sawChannel: { email: true, linkedin: true, whatsapp: true },
      paused: false,
      pausedUntil: null,
      channels: { email: true, linkedin: false, whatsapp: true },
    });
  });
});

describe('the real kit', () => {
  const real = ['outreach/autopilot.template.md', 'outreach/find-people.template.md', 'outreach/templates'];
  const skip = !real.every((file) => fs.existsSync(path.join(KIT, file)));
  // Words that only the made-up example uses.
  const examples = new RegExp(
    ['Sara\\b', 'Example Venture', 'sara\\.example', 's200000000', '/Users/sara', 'desalination', 'membrane', 'farm water', EXAMPLE.venture.researchTopic, EXAMPLE.venture.whoCounts, EXAMPLE.venture.declineAsk, ...EXAMPLE.venture.assumptions].join('|'),
    'i',
  );
  const variants = {
    'as it starts': () => {},
    'with everything on': (c) => {
      c.witness = { name: 'Walid Witness', org: 'Example Hub', email: 'witness@example.org' };
      c.afterCall = { portalSubmit: 'autopilot', transcripts: 'wispr-flow' };
      c.channels = { linkedin: true, email: true, whatsapp: true, apollo: true };
      c.calendar = { ignoreCalendars: ['gym@example.org'], freeBusyOnlyCalendars: ['shared@example.org'] };
      c.email.sendFromUniversity = true;
      c.programme.writtenAnswers = true;
      c.founder.fullName = 'نورة "N" التميمي';
    },
    'without HQ': (c) => (c.hq = false),
    'with empty lists': (c) => (c.neverRead = []),
  };
  for (const [name, change] of Object.entries(variants)) {
    // Planned only: nothing is written into the real kit.
    it(`renders ${name}: nothing left unfilled, no example names, valid JSON`, { skip }, () => {
      const home = scratch('home');
      const config = settings(home, change);
      const { files } = renderAll({ config, kitRoot: KIT, home });
      assert.ok(files.some((f) => f.path === path.join(config.outreachFolder, '.kit', 'autopilot-SKILL.md')));
      for (const file of files) {
        const text = String(file.content);
        const where = path.relative(file.base, file.path);
        if (!where.endsWith('.py')) assert.ok(!text.includes('{{'), `{{ left in ${where}`);
        assert.equal(examples.exec(text)?.[0], undefined, `example text in ${where}`);
        if (where.endsWith('.json')) assert.doesNotThrow(() => JSON.parse(text), where);
      }
      const prompt = String(files.find((f) => f.path.endsWith('autopilot-SKILL.md')).content);
      assert.ok(!prompt.startsWith('---'), 'no frontmatter');
      assert.equal(prompt.split('<!-- hq-controls:end -->').length - 1, config.hq ? 1 : 0);
    });
  }

  it('without HQ, no text that becomes the founder\'s own speaks of HQ', { skip }, () => {
    const home = scratch('home');
    const own = (hq) => {
      const config = settings(home, (c) => (c.hq = hq));
      const { files } = renderAll({ config, kitRoot: KIT, home });
      return files.filter((f) => f.path.startsWith(config.outreachFolder) && f.path.endsWith('.md') && !f.path.includes('/.kit/'));
    };
    const naming = (hq) => own(hq).filter((f) => /\bHQ\b/.test(String(f.content))).map((f) => path.basename(f.path));
    assert.ok(own(false).length > 4);
    assert.deepEqual(naming(false), []);
    assert.ok(naming(true).includes('MEETING-BRIEF-SPEC.md'), 'with HQ it is named');
  });

  it('the setup skill and CLAUDE.md name every file of the .kit folder, so that a missing one is noticed', { skip }, () => {
    const home = scratch('home');
    const { files } = renderAll({ config: settings(home), kitRoot: KIT, home });
    const made = files.filter((f) => path.basename(path.dirname(f.path)) === '.kit').map((f) => path.basename(f.path));
    assert.ok(made.length > 10, made.join(', '));
    const lists = (file, line) => fs.readFileSync(path.join(KIT, file), 'utf8').split('\n').filter((l) => line.test(l));
    const skill = lists('.claude/skills/setup-kit/SKILL.md', /`new-people\.md`/);
    assert.equal(skill.length, 3);
    for (const line of [...skill, ...lists('CLAUDE.md', /`\.kit\/new-people\.md`/)]) {
      for (const name of made) assert.ok(line.includes(name), `${name} is missing in: ${line.slice(0, 80)}...`);
    }
  });

  it('interviews in writing: off, only their own file names them; on, every step points to parts that exist', { skip }, () => {
    const rendered = (change) => {
      const home = scratch('home');
      const { files } = renderAll({ config: settings(home, change), kitRoot: KIT, home });
      return Object.fromEntries(files.filter((f) => f.path.endsWith('.md')).map((f) => [path.basename(f.path), String(f.content)]));
    };
    const off = rendered((c) => (c.programme.writtenAnswers = false));
    assert.match(off['written-answers.md'], /switched off/);
    assert.doesNotMatch(off['written-answers.md'], /^## /m);
    for (const [name, text] of Object.entries(off)) if (name !== 'written-answers.md') assert.doesNotMatch(text, /written-answers|; questions|interview in writing/, name);
    assert.match(off['autopilot-SKILL.md'], /send three short questions that fit them, and still ask/);

    for (const portalSubmit of ['founder', 'autopilot']) {
      const on = rendered((c) => {
        c.programme.writtenAnswers = true;
        c.afterCall.portalSubmit = portalSubmit;
      });
      const parts = [...on['written-answers.md'].matchAll(/^## (\d)\. /gm)].map((m) => Number(m[1]));
      assert.deepEqual(parts, [1, 2, 3, 4, 5, 6]);
      const named = Object.values(on).flatMap((text) => [...text.matchAll(/parts? (\d)(?: to (\d))? of \.kit\/written-answers\.md|written-answers\.md, part (\d)/gi)].flatMap((m) => [m[1], m[2], m[3]]).filter(Boolean).map(Number));
      assert.ok(named.length >= 4 && named.every((n) => parts.includes(n)), String(named));
      const main = on['autopilot-SKILL.md'];
      assert.match(main, /new-people\.md, written-answers\.md, and find-people\.md for helpers/);
      assert.match(main, /Can't do a call or finds it hard[^\n]*open \.kit\/written-answers\.md now/);
      assert.doesNotMatch(main, /still ask for the 15 minutes/);
      // Who is due is worked out by whats-due.py, with tests of its own. The text still names whom a run may never nudge.
      assert.match(main, /Nobody else gets a nudge or follow-up, and never someone with a call ahead, declined, bounced, do_not_contact or founder_follows\./, 'only the script says who is due, and it leaves out everyone with open questions');
      assert.match(on['after-call.md'], /- `format` starts with "written": there was no call\./);
      assert.match(on['after-call.md'], /not for an interview in writing unless part 6 of \.kit\/written-answers\.md says so/);
      assert.match(on['written-answers.md'], /THE CONFIRMATION FORM confirms a call, and there was none\. So send no form and mention none, unless that line or note says/);
      // The notes go into the portal: an illness or a family matter is no reason to name there.
      assert.match(on['written-answers.md'], /no call: <their reason in two or three words[^>]*a private one, such as an illness or the family, is only 'not possible'>/);
      assert.match(on['written-answers.md'], /no call: <the reason as in the row, never a private one>\./);
      assert.doesNotMatch(on['written-answers.md'], /<their reason>/);
      const rules = on['written-answers.md'];
      assert.match(rules, /by points 1 to 4 of part D of \.kit\/after-call\.md and nothing after them[^\n]*NEVER PRESS SUBMIT for an interview in writing/);
      // Point 5 of part D is where a call is submitted, so it must never be among them.
      const partD = /^## D\. [^]*?(?=^## E\. )/m.exec(on['after-call.md'])[0];
      for (const point of partD.split(/^(?=\d\. )/m).slice(1, 5)) assert.doesNotMatch(point, /click Submit/);
      const reminder = /only while none of these stands after `; questions` in the status: ([^.]*)\./.exec(rules)[1];
      for (const mark of ['answered', 'questions reminded', 'declined', 'booked', 'bounced', 'founder_follows']) assert.ok(reminder.includes(`\`; ${mark}\``), `no reminder after "${mark}"`);
      assert.match(rules, /Never someone who said no to the interview itself and not only to a call/);
      assert.match(rules, /It is their name, their organisation or everything they wrote: write no further row, file or slot for them, and TELL /);
      assert.match(main, /with `; questions` in the status sends their answers or wants something kept out\./, 'a late wish must open the file too');
      assert.match(rules, /add `; answered <date>` \(for each round anew\)[^]*No `; answered` stands after it 4 days later/);
      assert.match(rules, /`KEEP OUT: their supplier's name`[^]*its lines `KEEP OUT:` hold for both files and the portal[^]*`\[left out at their request\]`/);
      assert.match(main, /the line "Is away" does not count then/);
      assert.match(main, /^- Is away, or asks you to write later/m);
      assert.match(main, /The confirmation form follows in the next full run, for an interview in writing only if part 6 of \.kit\/written-answers\.md says so\./);
      assert.match(rules, /it has the first questions[^\n]*The further questions and all answers are in the thread\./, 'the second round belongs in the files too');
      assert.match(on['written-answers.md'], /My supervisors and I may read them, and I use an AI assistant to write them up/);
    }
  });

  /** The rendered texts of a made-up founder, by file name. */
  const texts = (change = () => {}) => {
    const home = scratch('home');
    const config = settings(home, change);
    const { files } = renderAll({ config, kitRoot: KIT, home });
    const byName = Object.fromEntries(files.filter((f) => f.path.endsWith('.md')).map((f) => [path.basename(f.path), String(f.content)]));
    return { byName, main: byName['autopilot-SKILL.md'], config, home };
  };
  const switchedOn = (c) => {
    c.programme.writtenAnswers = true;
    c.email.sendFromUniversity = true;
    c.afterCall = { portalSubmit: 'autopilot', transcripts: 'wispr-flow' };
  };

  it('keeps the main text short: at most 33,500 characters with the example\'s switches', { skip }, () => {
    const { main, config, home } = texts();
    const usual = '/Users/noura/FounderProject/stage-02-customer-discovery';
    const length = main.replaceAll(config.outreachFolder, usual).replaceAll(home, '/Users/noura').length;
    assert.ok(length <= 33_500, `${length} characters: move a detail that only some runs need into a file of its own`);
  });

  it('every part a text points to is there', { skip }, () => {
    for (const change of [() => {}, switchedOn, (c) => (c.hq = false)]) {
      const { byName } = texts(change);
      for (const [name, text] of Object.entries(byName)) {
        for (const [, file] of text.matchAll(/\.kit\/([a-z-]+\.md)\b/g)) assert.ok(byName[file], `${name} points to ${file}`);
        for (const [, part] of text.matchAll(/[Pp]art (\d) (?:still has something|says)/g)) if (name === 'whats-due.md') assert.match(text, new RegExp(`^## ${part}\\. `, 'm'));
        for (const [, part] of (name === 'no-show.md' ? text : '').matchAll(/(?:go on with|only|LATER RUNS in) part (\d)/g)) assert.match(text, new RegExp(`^## ${part}\\. `, 'm'));
      }
      for (const name of ['no-show.md', 'whats-due.md', 'whatsapp.md']) assert.ok(byName['autopilot-SKILL.md'].includes(`.kit/${name}`) || byName['autopilot-SKILL.md'].includes(` ${name},`), name);
    }
  });

  it('looks into Spam in a full run, with the search that finds it', { skip }, () => {
    const { main, config } = texts();
    const line = main.split('\n').find((l) => l.startsWith("- Gmail's Spam"));
    assert.ok(line.includes(`\`in:spam newer_than:7d {"${config.email.subjectMarker}" "Interview confirmation form"}\`, never with after:`), line);
    assert.match(line, /^- Gmail's Spam, in a full run: .*click "Report not spam" and treat it as new.*Gmail calls it dangerous: don't touch it, TELL /);
    assert.match(main, /don't archive, delete, label or mark anything, except a real reply in Spam \(step 2\)/);
    assert.doesNotMatch(main, /Junk Email/);
    assert.match(texts(switchedOn).main, /^- Outlook inbox: .*In a full run also Junk Email \(https:\/\/outlook\.cloud\.microsoft\/mail\/junkemail\)/m);
  });

  it('asks the script who is due: reminders before calls in every run, the rest in a full run', { skip }, () => {
    for (const change of [() => {}, switchedOn, (c) => (c.hq = false)]) {
      const { main, config, byName } = texts(change);
      const command = `python3 -I "${config.outreachFolder}/.kit/whats-due.py"`;
      const step = (number) => new RegExp(`^### ${number}\\. [^]*?(?=^### ${number + 1}\\. )`, 'm').exec(main)[0];
      assert.ok(step(2).startsWith('### 2. REPLIES (every run)'));
      assert.ok(step(2).split('\n')[1].startsWith(`Before you send anything, run \`${command} calls\`.`), 'the reminders come before any other message');
      assert.ok(step(5).startsWith(`### 5. WHAT IS DUE (full run)\nRun \`${command}\`.`));
      assert.equal(main.split('whats-due.py"').length - 1, 2, 'no other command');
      // Whatever the script prints that is not "nothing", its rules are opened: a mistake in a list must not go unseen.
      assert.match(step(2).split('\n')[1], /It prints a call, CHECK or an error: open \.kit\/whats-due\.md now\./);
      assert.match(step(5), /It prints a job, CHECK or an error: open \.kit\/whats-due\.md now\./);
      assert.match(byName['whats-due.md'], /^- A line "CHECK: \.\.\.": put that row right, in a quick run too,/m);
      assert.match(byName['whats-due.md'], /prints an error or does not run: send no message of this kind/);
      // The founder may have moved the event, and only a full run compares the calendar with the list.
      assert.match(byName['whats-due.md'], /First look at the call's own event in the calendar \(CALENDAR CHECK\)[^\n]*no event, or its guest answered no: never send the old time\./);
      // Whatever keeps the reminder back is asked, and without HQ the run itself corrects a call that was moved.
      assert.match(byName['whats-due.md'], /It didn't: leave the job, and TELL [^\n]*"Does the call with <name> at <time> stand\?"/);
      assert.match(texts((c) => (c.hq = false)).byName['whats-due.md'], /organised by \S+@\S+, and has the row's official_email among its guests[^\n]*correct date_riyadh and time_riyadh in bookings\.csv and interview_date in the tracker row\. The row changed/);
      // "Go on with (name)" has to win over the older line, and in every list.
      assert.match(byName['whats-due.md'], /answers this person, and no newer line there says to go on with them: add `; founder_follows <date>`/);
      assert.match(main, /says go on: take it out of all lists\./);
      assert.match(byName['whats-due.md'], /note `cancelled` first \(BOOKING changes the row, and the id goes with it\), then do BOOKING/);
      assert.match(byName['whats-due.md'], /The list says "last chance" for it: TELL /, 'the words the script prints');
      assert.match(byName['whats-due.md'], /never on WhatsApp/);
    }
  });

  it('a click on "Didn\'t come" opens the rules for it, and only the founder can say that somebody did not come', { skip }, () => {
    const { main, byName } = texts();
    assert.match(main, /^ {3}- "## Calls where the person did not come", `- \[m-xxxxxx\] date: row NN, interview_date YYYY-MM-DD`: .*Open \.kit\/no-show\.md now and follow it for that row, in a quick run too\./m);
    assert.match(main, /applied: the n- and d- ids you carried out in this run and the f- and m- ids you took on/);
    assert.match(main, /failed: the f- and m- ids that \.kit\/after-call\.md, \.kit\/no-show\.md or point 3 puts there/);
    const rules = byName['no-show.md'];
    assert.match(rules, /Only \S+ can say it: never conclude it yourself/);
    assert.match(rules, /`The call did not happen: <name> did not join on Tue 9 Mar 11:00 Riyadh \([^)]+, 9 Mar 2027\)\.`/, 'HQ reads this sentence');
    assert.match(rules, /`founder_follows` in their status, in prospects\.csv or whatsapp-log\.csv, or no thread with them that you may write in, [^\n]*: TELL [^\n]*and send nothing\./);
    // The reminder before the call is our side's last message: rule 9 would hold the new times back.
    assert.match(main, /side wrote after the prospect's last message, send no answer/);
    assert.match(rules, /Nothing else from our side holds this message back, such as the reminder before the call, [^\n]*\(rule 9\) doesn't count here\./);
    // Undo between the first look and the confirmation: somebody who did come must not hear "we missed each other".
    for (const name of ['no-show.md', 'after-call.md']) assert.match(byName[name], /[Rr]ead dashboard-control\.md once more, right before point 4 of Step 0\. (?:Its|The) line is gone: [^\n]* So leave its id out of point 4 and do nothing for it\. It is still there: put (?:its|the) id in applied\./, name);
    assert.match(rules, /That the click is gone from it says nothing now: HQ takes out what you confirmed\. But if the row stands under "## Calls the founder says are over"/);
    assert.match(rules, /Several at once: the call that began last comes first/);
    // From a practice round: somebody in the waiting room is told to the founder at once, and the calendar is looked at for each row.
    assert.match(rules, /They write that they were there: TELL \S+ that too, first of all, because the two may still meet now\. What part 3 wrote stays until \S+ says otherwise \(part 8\)\./);
    assert.match(rules, /answer that \(step 2, BOOKING\), note the times you offer as part 5 says at its end, send nothing on top of it, and go on with part 6\./);
    assert.match(rules, /For every row look at the call's own event in the calendar too \(CALENDAR CHECK\)/);
    // A click and a note for the same call: it is written down once.
    assert.match(rules, /There is no such item, but `notes` say already that this very call, with its day and time, did not happen: it is logged, so do nothing more for it\./);
    assert.match(rules, /Do `notes` say "not recorded, no witness, asked <date>" about this call, take those words out/, 'or the next call with this person counts as one without a recording');
    assert.match(byName['no-recording.md'], /Write "not recorded, no witness, asked <date>" into `notes`/, 'the same words');
    assert.match(byName['feed.md'], /moved or missed call and finished prep there has its update/);
    assert.match(rules, /counts only for the day and time it names/);
    // Moved in the calendar only: the sentence in the notes must name the time of the call that nobody came to.
    assert.match(rules, /may have moved it only there\. It is still ahead: a new time is agreed already\. It has begun: put its day and time into date_riyadh and time_riyadh first\./);
    // A run that died after it emptied the day must not make the next one refuse the row.
    assert.match(rules, /^An item "No-show row NN" for this call stands under "Do first" already: leave out parts 1 and 2 and go by LATER RUNS in part 7/m);
    assert.match(rules, /- Two days after the click or note: delete the item, add `; founder_follows <date>` to the status, and TELL /, 'or the list has them written to on the same day');
    assert.match(main, /Somebody missed a call, or came after all: open \.kit\/no-show\.md now\./, 'the way to part 8');
    assert.match(rules, /says that they came after all: only part 8 counts\./);
    assert.match(byName['after-call.md'], /Stop too when the row stands under "## Calls where the person did not come" there/);
    assert.doesNotMatch(texts((c) => (c.hq = false)).byName['after-call.md'], /Calls where the person did not come/);
    assert.match(byName['after-call.md'], /Such words count only for the day and time they name/);
    // Without HQ there is no click, no feed and no control file that HQ writes.
    const without = texts((c) => (c.hq = false)).byName['no-show.md'];
    assert.doesNotMatch(without, /HQ|click on|applied|failed|feed/);
  });

  it('takes private talk out before anything is written, and never touches the founder\'s own file', { skip }, () => {
    for (const [transcripts, portalSubmit] of [['manual', 'founder'], ['wispr-flow', 'autopilot']]) {
      const text = texts((c) => (c.afterCall = { portalSubmit, transcripts })).byName['after-call.md'];
      const part = (letter, next) => text.slice(text.indexOf(`\n## ${letter}. `), text.indexOf(`\n## ${next}. `));
      assert.match(part('C', 'D'), /TAKE OUT PRIVATE TALK, before you write any file\./);
      assert.ok(part('C', 'D').indexOf('TAKE OUT PRIVATE TALK') < part('C', 'D').indexOf('<NN>-transcript.md'));
      assert.match(part('C', 'D'), /Never take something out because it makes the interview look weak/);
      // Both people's private details go, and a yes to recording or a referral stays wherever it was said.
      assert.match(part('C', 'D'), /private details about either of the two or their families[^\n]*unless the interview is about exactly that\./);
      assert.match(part('C', 'D'), /Everything else stays, word for word, also before the greeting and after the goodbye:/);
      assert.match(part('D', 'E'), /the whole cleaned transcript/);
      const last = part('D', 'E').indexOf('once more only for private talk');
      assert.ok(last > 0 && last < part('D', 'E').search(portalSubmit === 'autopilot' ? /Then click Submit once/ : /Then STOP/), 'a last look before the founder or the portal gets it');
      assert.equal(/never write over it: yours is <NN>-transcript-cleaned\.md then/.test(text), transcripts === 'manual');
    }
  });

  it('gives the outreach folder page.js beside build-prep.py, as it is, and only when it is missing', { skip }, () => {
    const home = scratch('home');
    const config = settings(home, () => {});
    const { files } = renderAll({ config, kitRoot: KIT, home });
    const rel = path.join('interviews', 'prep-kit', 'page.js');
    const planned = files.find((f) => f.path === path.join(config.outreachFolder, rel));
    assert.ok(planned, rel);
    assert.equal(planned.onlyIfMissing, true);
    assert.deepEqual(planned.content, fs.readFileSync(path.join(KIT, 'outreach', 'templates', rel)));
  });
});

it('has a made-up founder who is not the example', () => {
  assert.notEqual(founder('/Users/x').venture.name, EXAMPLE.venture.name);
});
