// Every email and draft ends with the fixed line that an AI agent sent it: added by the code, once.
import { RUNNING, setControl } from './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { writeMode } from '../src/control.ts';
import { AGENT_NOTE, checkContent, deliver, sendOwnTest, withAgentNote } from '../src/gmail/send.ts';
import { linesOf } from '../src/outlook/post.ts';
import { sentMail, write } from './env.ts';

const count = (text: string) => text.split(AGENT_NOTE).length - 1;
const BODY = 'Hi Lina,\n\nThursday at 5 pm Riyadh time works well.\n\nThanks,\nFarah';

test('the line is the agreed one, after an empty line, once however often the text passes through', () => {
  assert.equal(AGENT_NOTE, 'Note: My AI agent sent this email automatically on my behalf.');
  const once = checkContent('reply', 're: x', BODY);
  assert.equal(once, `${BODY}\n\n${AGENT_NOTE}`);
  assert.equal(checkContent('reply', 're: x', once), once);
  assert.equal(withAgentNote(`${AGENT_NOTE}\n\n${BODY}\n\n${AGENT_NOTE}\n${AGENT_NOTE}\n`), once);
  assert.equal(checkContent('reply', 're: x', `${BODY.replace(/\n/g, '\r\n')}\r\n\r\n${AGENT_NOTE}`), once);
  assert.deepEqual(linesOf(once).slice(-2), ['', AGENT_NOTE], 'as the Outlook form is filled and read back');
});

test('the line does not make an empty text long enough to send', () => {
  for (const short of ['', 'ok', AGENT_NOTE]) assert.throws(() => checkContent('reply', 're: x', short), { code: 'no_text' });
});

test('a draft, a sent email and the test email carry it once, above the quoted message', async () => {
  setControl(RUNNING);
  write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n');
  const mail = { kind: 'new' as const, to: 'lina@firm.example.com', subject: 'KFUPM student research', text: withAgentNote(BODY), quote: '> their words' };
  writeMode('watch');
  const draft = fs.readFileSync((await deliver(mail)).draftFile as string, 'utf8');
  assert.equal(count(draft), 1);
  assert.ok(draft.includes(`${BODY}\n\n${AGENT_NOTE}\n\n> their words\n`), draft);
  writeMode('live');
  await deliver(mail);
  await sendOwnTest('Relay test');
  writeMode('watch');
  for (const sent of sentMail()) assert.equal(count(String(sent.text)), 1, String(sent.subject));
  assert.equal(sentMail().length, 2);
});
