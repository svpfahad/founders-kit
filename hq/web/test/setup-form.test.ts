import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { completeConfig, loadExample, MESSAGES, RULES as REAL_RULES, validateConfig, type KitConfig } from '../../../scripts/kit-config.mjs';
import { checkField, checkScreen, lengthOf, maxOf, noteFor, SAY, type CheckInput } from '../src/setup/checks.ts';
import { emptyValues } from '../../server/src/setup/values.ts';
import { EXAMPLE, RULES } from '../src/setup/demo/rules.ts';
import { BLANK, dataWith, FILLED, readyData, WORST } from '../src/setup/demo/data.ts';
import { byField, fieldOf, firstProblem, inOrder, screenOf, STEPS, type StepId } from '../src/setup/fields.ts';
import { change, changed, dropDraft, keepDraft, leave, presetOf, readDraft, startForm, studyNeeded } from '../src/setup/form.ts';
import { addresses, getIn, overlay, padLists, setIn, tidy, toSend, wholeNumber } from '../src/setup/values.ts';

const TODAY = '2026-12-22';
const input = (values: KitConfig, study = 'industrial engineering'): CheckInput => ({ values, study, studyNeeded: true, rules: RULES, today: TODAY });
const ALL: StepId[] = [...STEPS.map((s) => s.id), 'more'];
const everything = (values: KitConfig) => Object.assign({}, ...ALL.map((s) => checkScreen(s, input(values)))) as Record<string, string>;
const server = (values: KitConfig) => validateConfig(values, { home: '/Users/noura', kitRoot: new URL('../../..', import.meta.url).pathname, today: TODAY, lstat: () => null, realpath: () => null });

function memory() {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
}

/* ---- the demo's copies ---- */

test('the demo shows the real example and the real rules', () => {
  assert.deepEqual(EXAMPLE, loadExample());
  assert.deepEqual(RULES, JSON.parse(JSON.stringify(REAL_RULES)));
});

test('the checks say the same sentences as the kit', () => {
  for (const [name, said] of Object.entries(SAY)) {
    const real = MESSAGES[name];
    if (typeof said === 'function') {
      assert.ok(typeof real === 'function', name);
      assert.equal((said as (...n: number[]) => string)(3, 9), real(3, 9), name);
    } else assert.equal(said, real, name);
  }
});

/* ---- what is typed ---- */

test('a paste loses line breaks and characters nobody can see, and keeps Arabic', () => {
  assert.equal(tidy('one\r\ntwo\tthree'), 'one two three');
  assert.equal(tidy('\u202bنورة\u202c المثال\u200b'), 'نورة المثال');
  assert.equal(tidy('كتاب\u200cها'), 'كتاب\u200cها');
});

test('numbers, also in Arabic digits', () => {
  assert.equal(wholeNumber('120'), 120);
  assert.equal(wholeNumber('١٢٠'), 120);
  assert.equal(wholeNumber('1.5 a'), 15);
  assert.ok(Number.isNaN(wholeNumber('')));
});

test('one setting changes, the rest stays the same object', () => {
  const next = setIn(FILLED, 'venture.segments.1.label', 'x');
  assert.equal(next.venture.segments[1]?.label, 'x');
  assert.equal(FILLED.venture.segments[1]?.label, 'suppliers');
  assert.equal(next.founder, FILLED.founder);
  assert.equal(getIn(next, 'venture.nothing.here'), undefined);
});

test('empty rows go to the end on the screen and are left out when saving', () => {
  const v = padLists({
    ...FILLED,
    venture: { ...FILLED.venture, segments: [{ code: 'A', label: '', examples: '' }, { code: 'B', label: ' suppliers ', examples: 'x' }], assumptions: ['', 'one', ''] },
  });
  assert.deepEqual(v.venture.segments.map((s) => [s.code, s.label]), [['A', ' suppliers '], ['B', '']]);
  assert.deepEqual(v.venture.assumptions, ['one', '', '']);
  const sent = toSend(v);
  assert.deepEqual(sent.venture.segments, [{ code: 'A', label: 'suppliers', examples: 'x' }]);
  assert.deepEqual(sent.venture.assumptions, ['one']);
});

test('what is sent has every key of the example, and the kit accepts it', () => {
  for (const values of [FILLED, WORST]) {
    const sent = toSend(startForm(dataWith({ values }), 'first').values);
    assert.deepEqual(Object.keys(sent).sort(), Object.keys(loadExample()).sort());
    assert.deepEqual(completeConfig(sent, loadExample()).filled, []);
  }
  assert.deepEqual(server(toSend(startForm(dataWith({ values: FILLED }), 'first').values)).problems, []);
});

/* ---- wording and folder ---- */

test('the wording follows the answers until it is changed by hand', () => {
  let f = startForm(dataWith({}), 'first');
  assert.equal(f.values.outreachFolder, '~/FounderProject/stage-02-customer-discovery');
  assert.deepEqual(f.values.neverRead, ['~/FounderProject/programme']);
  f = change(f, 'founder.fullName', 'Noura Sample');
  f = change(f, 'founder.study', 'physics');
  assert.equal(f.values.founder.signature, 'Noura Sample, Physics, KFUPM');
  f = change(f, 'founder.signature', 'Noura');
  f = change(f, 'founder.fullName', 'Nora Sample');
  assert.equal(f.values.founder.signature, 'Noura');
  assert.equal(f.values.founder.firstName, 'Nora');
  // Emptied and left: HQ writes it again. Not while it is still being typed.
  f = change(f, 'founder.signature', '');
  assert.equal(f.values.founder.signature, '');
  f = leave(f, 'founder.signature');
  assert.equal(f.values.founder.signature, 'Nora Sample, Physics, KFUPM');
});

test('the closed folder moves along until it is changed by hand', () => {
  let f = change(startForm(dataWith({}), 'first'), 'outreachFolder', '~/Documents/school/outreach');
  assert.deepEqual(f.values.neverRead, ['~/Documents/school/programme']);
  f = change(f, 'neverRead', []);
  f = change(f, 'outreachFolder', '~/Documents/other/outreach');
  assert.deepEqual(f.values.neverRead, []);
});

test('Edit setup starts from the saved settings and changes nothing by itself', () => {
  const own = setIn(setIn(FILLED, 'neverRead', []), 'founder.background', 'a founder');
  const f = startForm(readyData({ values: own }), 'edit');
  assert.equal(f.step, 'check');
  assert.deepEqual(toSend(f.values), own);
  assert.equal(changed(f, f), false);
  assert.equal(changed(change(f, 'venture.name', 'Other'), f), true);
  // Wording that is all the person's own needs no subject.
  const free = FILLED.founder;
  const byHand = startForm(readyData({ values: { ...FILLED, founder: { ...free, signature: 'N.', background: 'b', studentLine: 's' } } }), 'edit');
  assert.equal(studyNeeded(byHand), false);
  assert.equal(studyNeeded(startForm(dataWith({}), 'first')), true);
});

/* ---- the draft ---- */

test('a reload keeps every answer, the place, and the wording changed by hand', () => {
  const store = memory();
  const data = dataWith({});
  let f = change(change(startForm(data, 'first'), 'founder.fullName', 'نورة المثال'), 'founder.study', 'physics');
  f = { ...change(f, 'founder.studentLine', 'my own line'), step: 'project', done: 1 };
  keepDraft(f, data, 'first', store);
  assert.deepEqual(readDraft(data, 'first', store), f);
  assert.equal(readDraft(data, 'edit', store), null);
  dropDraft(store);
  assert.equal(store.kept.size, 0);
  assert.equal(readDraft(data, 'first', store), null);
});

test('a number that was emptied, a broken draft and an older one do no harm', () => {
  const store = memory();
  const data = dataWith({});
  keepDraft(change(startForm(data, 'first'), 'programme.interviewsNeeded', Number.NaN), data, 'first', store);
  assert.equal(readDraft(data, 'first', store)?.values.programme.interviewsNeeded, 0, 'the box is empty again');
  store.setItem('hq-setup-draft', '{"v":1,"mode":"first"');
  assert.equal(readDraft(data, 'first', store), null);
  store.setItem('hq-setup-draft', JSON.stringify({ v: 1, mode: 'first', base: '', form: { step: 'nowhere', values: { founder: { fullName: 'N' }, venture: { segments: [7] } } } }));
  const f = readDraft(data, 'first', store);
  assert.ok(f === null || (f.step === 'you' && f.values.programme.interviewsNeeded === 0));
  assert.deepEqual(overlay({ a: 1, b: { c: 'x' } }, { a: 'no', b: { c: 'y' }, d: 3 }), { a: 1, b: { c: 'y' } });
});

test('a draft of settings that were saved again since is not used for editing', () => {
  const store = memory();
  const data = readyData();
  keepDraft(change(startForm(data, 'edit'), 'venture.name', 'Other'), data, 'edit', store);
  assert.equal(readDraft(data, 'edit', store)?.values.venture.name, 'Other');
  assert.equal(readDraft(readyData({ values: setIn(FILLED, 'programme.interviewsNeeded', 5) }), 'edit', store), null);
});

test('storage that is full or missing stops nothing', () => {
  const data = dataWith({});
  const full = { getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('no'); } };
  keepDraft(startForm(data, 'first'), data, 'first', full);
  dropDraft(full);
  assert.equal(readDraft(data, 'first', null), null);
});

/* ---- where a problem shows ---- */

test('every setting the kit checks has a screen that shows it', () => {
  // Nobody can change these on a screen; "Check and save" shows them on top.
  const nowhere = /^(|hq|calendar\..*)$/;
  for (const key of Object.keys(REAL_RULES.labels)) {
    const at = screenOf(key.replaceAll('*', '0'));
    assert.equal(at === 'check', nowhere.test(key), key);
  }
});

test('every field the screens can name is on them', () => {
  const source = fs.readFileSync(new URL('../src/setup/steps.tsx', import.meta.url), 'utf8');
  for (const key of Object.keys(REAL_RULES.maxLength)) {
    if (screenOf(key.replaceAll('*', '0')) === 'check') continue;
    const name = key.replace(/^venture\.segments\.\*\.(\w+)$/, '${key}.$1').replace(/\*$/, '${i}').replace(/^(never\w+)\.\$\{i\}$/, '$1');
    assert.ok(source.includes(name), key);
  }
});

test('problems go to their field, and the first one in reading order comes first', () => {
  assert.equal(fieldOf('venture.segments'), 'venture.segments.0.label');
  assert.equal(fieldOf('venture.segments.2'), 'venture.segments.2.label');
  assert.equal(fieldOf('venture.segments.2.code'), 'venture.segments.2.label');
  assert.equal(fieldOf('venture.segments.2.examples'), 'venture.segments.2.examples');
  assert.equal(fieldOf('neverRead.1'), 'neverRead');
  assert.equal(fieldOf('neverWriteTo.12'), 'neverWriteTo');
  assert.equal(screenOf('neverWriteTo'), 'programme');
  assert.deepEqual(byField([{ key: 'neverWriteTo.2', message: 'm' }]), { neverWriteTo: 'Line 3: m' });
  const errors = byField([
    { key: 'outreachFolder', message: 'c' },
    { key: 'venture.segments.1.label', message: 'b' },
    { key: 'venture.segments.1.code', message: 'second' },
    { key: 'venture.segments.0.examples', message: 'a' },
  ]);
  assert.equal(errors['venture.segments.1.label'], 'b');
  assert.deepEqual(firstProblem(errors), { field: 'venture.segments.0.examples', screen: 'people' });
  assert.equal(firstProblem({}), null);
  assert.deepEqual(firstProblem({ '': 'The file.' }), { field: '', screen: 'check' });
  assert.deepEqual(inOrder(['venture.name', 'founder.signature', 'founder.study', 'models.briefs', 'calls.end']), ['founder.study', 'founder.signature', 'venture.name', 'calls.end', 'models.briefs']);
});

test('settings to correct open at the first problem', () => {
  const f = startForm(dataWith({ why: 'fix', values: FILLED, problems: [{ key: 'limits.emailsPer24h', message: 'm' }, { key: 'calls.end', message: 'n' }] }), 'first');
  assert.equal(f.step, 'programme');
});

test('people never to write to: one on each line, however they were pasted', () => {
  assert.deepEqual(addresses(['a@example.com, b@example.com', '', ' @example.org ', 'Omar Example <omar@example.com>', 'c@example.com d@example.com', 'my supervisor']), [
    'a@example.com', 'b@example.com', '@example.org', 'omar@example.com', 'c@example.com', 'd@example.com', 'my supervisor',
  ]);
  const typed = setIn(FILLED, 'neverWriteTo', ['a@example.com;b@example.com', '', '']);
  assert.deepEqual(toSend(typed).neverWriteTo, ['a@example.com', 'b@example.com']);
  const left = leave(startForm(readyData({ values: typed }), 'edit'), 'neverWriteTo');
  assert.deepEqual(left.values.neverWriteTo, ['a@example.com', 'b@example.com']);
});

test('settings from before the list still open and save', () => {
  const { neverWriteTo: _none, ...old } = FILLED;
  const f = leave(startForm(readyData({ values: old }), 'edit'), 'neverWriteTo');
  assert.deepEqual(everything(f.values), {});
  assert.equal('neverWriteTo' in toSend(f.values), false);
});

/* ---- limits ---- */

test('presets and own numbers', () => {
  assert.equal(presetOf(RULES.limitPresets[1]!.limits, RULES), 'normal');
  assert.equal(presetOf(RULES.limitPresets[0]!.limits, RULES), 'careful');
  assert.equal(presetOf({ ...FILLED.limits, bookingsPer24h: 5 }, RULES), null);
  assert.equal(startForm(readyData({ values: setIn(FILLED, 'limits.emailsPerRun', 3) }), 'edit').ownLimits, true);
});

test('no limit passes its cap', () => {
  for (const [key, cap] of Object.entries(RULES.caps)) {
    const field = `limits.${key}`;
    const roomy = { ...FILLED, limits: { ...RULES.caps } };
    assert.equal(checkField(field, input(setIn(roomy, field, cap))), null, field);
    assert.ok(checkField(field, input(setIn(roomy, field, cap + 1))), field);
    assert.ok(checkField(field, input(setIn(roomy, field, Number.NaN))), field);
  }
  assert.equal(checkField('limits.emailsPerRun', input(setIn(FILLED, 'limits.emailsPer24h', FILLED.limits.emailsPerRun - 1))), SAY.emailsPerRun);
});

test('lengths are counted as the kit counts them', () => {
  assert.equal(maxOf(RULES, 'venture.segments.3.label'), 80);
  assert.equal(maxOf(RULES, 'founder.study'), 80);
  assert.equal(lengthOf(' 👩‍🚀 '), 3);
  assert.equal(checkField('venture.name', input(setIn(FILLED, 'venture.name', 'ن'.repeat(80)))), null);
  assert.equal(checkField('venture.name', input(setIn(FILLED, 'venture.name', 'ن'.repeat(81)))), SAY.tooLong(80));
});

/* ---- the same verdict as the kit ---- */

test('what these checks refuse, the kit refuses too, in the same words', () => {
  const cases: Array<[string, unknown]> = [
    ['founder.fullName', ''], ['email.gmail', 'noura'], ['email.university', 'noura.sample@gmail.com'], ['venture.oneLiner', 'x'.repeat(401)],
    ['venture.shortTopic', '{{home}}'], ['venture.segments.0.examples', ''], ['venture.declineAsk', ''], ['programme.interviewsNeeded', 0],
    ['programme.dueDate', '2020-01-01'], ['programme.dueDate', ''], ['calls.days', []], ['calls.end', '08:00'], ['calls.end', '09:10'], ['witness.name', 'Omar'],
    ['witness.email', 'omar@example.com'], ['limits.linkedinNewPerRun', 9999], ['calls.windowDays', 61], ['outreachFolder', ''], ['programme.name', ''],
    ['schedule.fullRunEveryHours', 25], ['venture.assumptions.1', 'x'.repeat(401)],
    ['programme.portalUrl', ''], ['programme.portalUrl', 'portal.example.org'], ['programme.portalUrl', 'http://portal.example.org/'], ['programme.portalUrl', 'https://localhost/'],
    ['programme.portalUrl', 'https://me:pw@portal.example.org/'], ['programme.portalUrl', 'https://{{home}}.example.org/'], ['programme.portalUrl', `https://portal.example.org/${'x'.repeat(2000)}`],
    ['programme.confirmationEmail', ''], ['programme.confirmationEmail', 'forms'], ['witness', { name: 'Omar Example', org: '', email: 'omar@example.com' }],
    ['neverWriteTo', ['a@example.com', 'my supervisor']], ['neverWriteTo', ['example.com']], ['neverWriteTo', ['@example']], ['neverWriteTo', Array(101).fill('a@example.com')],
    ['neverWriteTo', [`${'x'.repeat(200)}@example.com`]],
  ];
  for (const [key, value] of cases) {
    const values = setIn(FILLED, key, value);
    const mine = everything(values);
    assert.ok(Object.keys(mine).length > 0, key);
    assert.deepEqual(mine, byField(server(values).problems), `${key} = ${String(value).slice(0, 20)}`);
  }
  assert.deepEqual(everything(FILLED), {});
});

test('empty lists of people and assumptions are named at their first row', () => {
  const none = padLists(setIn(setIn(FILLED, 'venture.segments', []), 'venture.assumptions', []));
  assert.deepEqual(everything(none), { 'venture.segments.0.label': SAY.segmentCount, 'venture.assumptions.0': SAY.assumptionCount });
  assert.deepEqual(everything(none), byField(server(toSend(none)).problems));
});

test('a first screen left empty is told once per answer, not again for the wording', () => {
  assert.deepEqual(Object.keys(checkScreen('you', input(startForm(dataWith({}), 'first').values, ''))), ['founder.fullName', 'founder.study', 'email.gmail', 'email.university']);
  assert.equal(BLANK.founder.fullName, '');
});

test('an unusual address is pointed out, not refused', () => {
  assert.equal(noteFor('email.gmail', setIn(FILLED, 'email.gmail', 'noura@example.com')), SAY.notGmail);
  assert.equal(noteFor('email.university', setIn(FILLED, 'email.university', 'noura@example.edu')), SAY.notUniversity);
  assert.equal(noteFor('email.gmail', FILLED), null);
  assert.equal(noteFor('email.gmail', BLANK), null);
});

test('what the server sends on a first start opens as an empty form', () => {
  const f = startForm(dataWith({ values: emptyValues(loadExample()) }), 'first');
  assert.equal(f.step, 'you');
  assert.equal(f.ownLimits, false);
  assert.equal(presetOf(f.values.limits, RULES), 'careful');
  assert.deepEqual(f.values.neverWriteTo, []);
  assert.deepEqual(f.values.venture.segments.map((s) => s.label), ['', '']);
  assert.deepEqual(Object.keys(checkScreen('project', input(f.values))), ['venture.name', 'venture.oneLiner', 'venture.doNotPitchBeforeCall', 'venture.researchTopic', 'venture.shortTopic', 'venture.whoCounts']);
  // What only the founder knows about the programme is asked, never filled in from the made-up example.
  assert.deepEqual(f.values.programme, { ...loadExample().programme, name: '', portalUrl: '', interviewsNeeded: 0, dueDate: '', confirmationEmail: '' });
  assert.deepEqual(f.values.witness, { name: '', org: '', email: '' });
  assert.deepEqual(checkScreen('programme', input(f.values)), {
    'programme.name': SAY.missing,
    'programme.interviewsNeeded': SAY.wholeNumber(RULES.numbers['programme.interviewsNeeded']!.min, RULES.numbers['programme.interviewsNeeded']!.max),
    'programme.dueDate': SAY.missing,
    'programme.portalUrl': SAY.missing,
    'programme.confirmationEmail': SAY.missing,
  });
  assert.deepEqual(checkScreen('running', input(f.values)), {});
});
