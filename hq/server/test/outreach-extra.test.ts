import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { STAGE02_REL } from './helpers/paths.ts';

const stage02 = path.join(HOME_COPY, STAGE02_REL);
const write = (rel: string, text: string) => fs.writeFileSync(path.join(stage02, rel), text);

// More daily files, written before anything from src/ is imported.
write(
  'linkedin-sent-21dec.csv',
  [
    'no,person,profile_url,result,time_riyadh,note',
    '1,Dr. Elif Kaya,https://www.linkedin.com/in/example-kaya,messaged,2026-12-21 09:00:00,same person as the day before',
    '2,Ms. Brand New,https://www.linkedin.com/in/example-new,invited_no_note,2026-12-21 09:05:00,',
    '3,Mr. Skipped One,https://www.linkedin.com/in/example-skip,skipped,2026-12-21 09:06:00,',
    '',
  ].join('\n'),
);
write('linkedin-sent-notes.txt', 'no,person\n1,Mr. Ignored Text File\n');
write(
  'email-sent-21dec.csv',
  [
    'no,person,organisation,email,result,time_riyadh,note',
    '1,Dr. Hana Petrov,Orchard Wells GmbH,H.PETROV@example.com,bounced,2026-12-21 08:00:00,came back',
    '2,Mr. New Address,Some Org,new.address@example.org,emailed,2026-12-21 08:10:00,',
    '',
  ].join('\n'),
);
// d.ferreira bounced on 20 Dec; sending to a corrected copy of that address later makes it sent again.
fs.appendFileSync(path.join(stage02, 'queue', 'sent-log.csv'), '106,d.ferreira@example.org,sent,2026-12-21 10:00:00,second try\n');

const { gather } = await import('../src/screens.ts');
const NOW = new Date('2026-12-21T12:00:00Z');

describe('outreach numbers with several daily files', () => {
  const bundle = gather(NOW);
  const { linkedin, email } = bundle.numbers;

  it('counts a person who is in two daily files once, and leaves out skipped ones and other file types', () => {
    // 12 from the first day, plus Ms. Brand New. Kaya is in both files; Skipped One and the .txt file add nothing.
    assert.equal(linkedin.sent, 13);
  });

  it('takes the newest LinkedIn time from the newest file, even a skipped row does not count', () => {
    assert.equal(linkedin.lastSentAt?.toISOString(), '2026-12-21T06:05:00.000Z');
  });

  it('lets the newest row for an address decide, in either direction', () => {
    // First day: sent 5 (hartmann, osei, yamamoto, petrov, chen), bounced 3 (lindqvist, ferreira, said).
    // 21 Dec: petrov bounced (upper-case address, same person), ferreira sent again, new.address sent.
    // sent: hartmann, osei, yamamoto, chen, ferreira, new.address = 6; bounced: lindqvist, said, petrov = 3
    assert.equal(email.sent, 6);
    assert.equal(email.bounced, 3);
  });

  it('counts the file names in the source line', () => {
    const daily = bundle.sources.list().find((s) => s.id === 'linkedin-daily');
    assert.equal(daily?.found, '2 files, 8 rows');
    const mail = bundle.sources.list().find((s) => s.id === 'email-daily');
    assert.equal(mail?.found, '2 files, 5 rows');
  });
});
