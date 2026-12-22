import assert from 'node:assert/strict';
import { test } from 'node:test';
import { article, asTitle, asWords, closedFolder, derive, fillDerived, firstName, ownWords, studyFrom, subject } from '../src/setup/derive.ts';
import { BLANK, FILLED } from '../src/setup/demo/data.ts';
import { RULES } from '../src/setup/demo/rules.ts';
import { setIn } from '../src/setup/values.ts';
import { channelsInWords, dateInWords, daysInWords, limitsInWords, linkedinState, presetInWords, riyadhToday, timetableInWords } from '../src/setup/words.ts';

test('the first name of a name in any form', () => {
  assert.equal(firstName('Noura Sample'), 'Noura');
  assert.equal(firstName('  Noura  '), 'Noura');
  assert.equal(firstName(''), '');
  assert.equal(firstName('نورة المثال'), 'نورة');
  assert.equal(firstName('عبد الرحمن المثال'), 'عبد الرحمن');
  assert.equal(firstName('Abdul Aziz Sample'), 'Abdul Aziz');
  assert.equal(firstName('Abdulaziz Sample'), 'Abdulaziz');
  assert.equal(firstName('Abdul'), 'Abdul');
});

test('the subject, however it is typed', () => {
  for (const typed of ['mechanical engineering', 'Mechanical Engineering', 'I study mechanical engineering', 'a mechanical engineering student', "I'm studying Mechanical engineering."]) {
    assert.equal(asWords(typed), 'mechanical engineering', typed);
    assert.equal(asTitle(typed), 'Mechanical Engineering', typed);
  }
  assert.equal(asTitle('management of information systems'), 'Management of Information Systems');
  assert.equal(asWords('MIS'), 'MIS');
  assert.equal(asTitle('AI and data science'), 'AI and Data Science');
  assert.equal(asWords('Islamic Studies'), 'Islamic studies');
  assert.equal(subject('هندسة ميكانيكية'), 'هندسة ميكانيكية');
  assert.equal(asTitle('هندسة ميكانيكية'), 'هندسة ميكانيكية');
});

test('a or an, by sound', () => {
  assert.equal(article('electrical engineering'), 'an');
  assert.equal(article('mechanical engineering'), 'a');
  assert.equal(article('urban planning'), 'an');
  assert.equal(article('MIS'), 'an');
  assert.equal(article('CS'), 'a');
});

test('the wording comes from the answers, and empty answers make no half sentences', () => {
  assert.deepEqual(derive('Noura Sample', 'industrial engineering'), {
    'founder.firstName': 'Noura',
    'founder.signature': 'Noura Sample, Industrial Engineering, KFUPM',
    'founder.background': "an industrial engineering student at KFUPM and a founder in a startup programme",
    'founder.studentLine': 'an industrial engineering student at KFUPM in Saudi Arabia',
    'email.subjectMarker': 'KFUPM student research',
  });
  const none = derive('', '');
  assert.equal(none['founder.signature'], '');
  assert.equal(none['founder.studentLine'], '');
});

test('what the person wrote by hand is found again and left alone', () => {
  assert.equal(studyFrom(FILLED), 'Industrial Engineering');
  assert.deepEqual(ownWords(FILLED, 'Industrial Engineering'), []);
  const mine = setIn(FILLED, 'founder.studentLine', 'in my last year at KFUPM');
  assert.deepEqual(ownWords(mine, 'Industrial Engineering'), ['founder.studentLine']);
  const next = fillDerived(setIn(mine, 'founder.fullName', 'Nora Sample'), 'Industrial Engineering', ['founder.studentLine']);
  assert.equal(next.founder.signature, 'Nora Sample, Industrial Engineering, KFUPM');
  assert.equal(next.founder.studentLine, 'in my last year at KFUPM');
  assert.equal(studyFrom(setIn(FILLED, 'founder.signature', 'Noura, student')), '');
  assert.equal(studyFrom(BLANK), '');
});

test('the closed folder lies beside the outreach folder, never the home folder or the Desktop itself', () => {
  assert.deepEqual(closedFolder('~/FounderProject/stage-02-customer-discovery'), ['~/FounderProject/programme']);
  assert.deepEqual(closedFolder('/Users/noura/Documents/a/b/'), ['/Users/noura/Documents/a/programme']);
  assert.deepEqual(closedFolder('~/outreach'), []);
  assert.deepEqual(closedFolder('/Users/noura/outreach'), []);
  assert.deepEqual(closedFolder('outreach'), []);
});

test('settings in plain words', () => {
  assert.equal(daysInWords(['Thu', 'Sun', 'Mon', 'Tue', 'Wed']), 'Sunday to Thursday');
  assert.equal(daysInWords(['Sun', 'Tue']), 'Sunday and Tuesday');
  assert.equal(daysInWords(['Sun', 'Mon']), 'Sunday and Monday');
  assert.equal(daysInWords(RULES.days), 'Every day');
  assert.equal(daysInWords([]), '');
  assert.equal(dateInWords('2027-03-31'), 'Wednesday 31 March 2027');
  assert.equal(dateInWords(''), '');
  assert.equal(riyadhToday(Date.parse('2026-12-22T21:30:00Z')), '2026-12-23');
  assert.equal(channelsInWords(FILLED.channels), 'Email on. LinkedIn, WhatsApp and Apollo off.');
  assert.equal(channelsInWords({ email: false, linkedin: false, whatsapp: false, apollo: false }), 'Email, LinkedIn, WhatsApp and Apollo off.');
  const [careful, normal] = RULES.limitPresets.map((p) => ({ ...FILLED, limits: p.limits }));
  assert.equal(limitsInWords(careful!, RULES, 'off'), 'Careful: up to 50 emails a day (7 per run) and 3 booked calls a day.');
  assert.match(limitsInWords(normal!, RULES, 'on'), /^Normal: up to 100 emails a day \(15 per run\) .* On LinkedIn up to 15 new people a day \(5 per run\)\.$/);
  assert.match(limitsInWords(normal!, RULES, 'later'), / On LinkedIn, while it is on, up to 15 new people/);
  assert.match(limitsInWords(setIn(FILLED, 'limits.emailsPer24h', 1), RULES, 'off'), /^up to 1 email a day/);
  assert.equal(presetInWords(RULES.limitPresets[0]!, 'off'), 'Up to 50 emails a day. Start here.');
  assert.equal(linkedinState(setIn(FILLED, 'channels.linkedin', true), 'first'), 'on');
  assert.equal(linkedinState(FILLED, 'first'), 'off');
  assert.equal(linkedinState(FILLED, 'edit'), 'later');
  assert.equal(timetableInWords(FILLED, RULES), 'Every 30 minutes, 08:00 to 21:59');
  assert.equal(timetableInWords(setIn(FILLED, 'schedule.cron', '5 9 * * *'), RULES), 'A timetable of your own');
});
