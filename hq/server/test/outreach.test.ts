import './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { PATHS } from '../src/config.ts';
import { newTimesFrom, readOutreach } from '../src/readers/outreach.ts';
import { Sources } from '../src/readers/sources.ts';
import { gather } from '../src/screens.ts';
import { readInterviews } from '../src/readers/interviews.ts';
import { must } from './helpers/util.ts';

const NOW = new Date('2026-12-20T16:45:00Z');

/** What `look` finds while the prospect list has one more person, with this status. */
function withProspect<T>(status: string, look: () => T): T {
  const text = fs.readFileSync(PATHS.prospects, 'utf8');
  fs.writeFileSync(PATHS.prospects, `${text.trimEnd()}\n11,Dr. Nora Lind,Buyer,Test Farms,Oslo,A,2nd,,${status},\n`);
  try {
    return look();
  } finally {
    fs.writeFileSync(PATHS.prospects, text);
  }
}

function iso(d: Date | null): string | null {
  return d === null ? null : d.toISOString();
}

describe('outreach numbers from the fixture logs (through gather)', () => {
  const bundle = gather(NOW);
  const { linkedin, email, whatsapp } = bundle.numbers;

  it('counts LinkedIn: people from the log (one person once) plus people from the daily files, not the skipped', () => {
    // 9 people in outreach-log.csv (a row with no person and a second row for Jonas Ek do not add),
    // plus Kaya, Dahl and Lund from linkedin-sent-10nov.csv (Menon was skipped, Okafor is already counted).
    assert.equal(linkedin.sent, 12);
  });

  it('counts LinkedIn answers: replied, agreed, interviewed, booked, declined, the first list and booked-via notes', () => {
    // Ek, Okafor, Varga, Whitfield, Haddad from the log; Solberg from the prospect list;
    // Mensah from the tracker note "booked via LinkedIn" (Okafor's note adds nobody new).
    assert.equal(linkedin.answered, 7);
  });

  it('does not count "sent - no reply", "pending", "accepted - nudged" or "has not replied" as answers', () => {
    const only = readOutreach(new Sources(NOW), []);
    // 5 from the log + 1 from the first list.
    assert.equal(only.linkedin.answered, 6);
  });

  it('counts LinkedIn people still to send from the prospect list: todo and todo_loose', () => {
    assert.equal(linkedin.queued, 3);
    assert.equal(linkedin.bounced, 0);
  });

  it('takes the newest LinkedIn time from the daily files', () => {
    assert.equal(iso(linkedin.lastSentAt), '2026-11-10T09:30:00.000Z');
  });

  it('counts email: an address once, and a later bounce makes it bounced', () => {
    // sent: hartmann, osei (twice, upper and lower case), yamamoto, petrov, chen
    // bounced: lindqvist (sent then bounced), ferreira, said
    assert.equal(email.sent, 5);
    assert.equal(email.bounced, 3);
  });

  it('counts email still in the queue: queue numbers with no row in the sent log', () => {
    assert.equal(email.queued, 3);
  });

  it('counts email answers from the prospect list and the booked-via notes', () => {
    // Moreau ("emailed … replied"); Petrenko from "booked via email".
    assert.equal(email.answered, 2);
  });

  it('takes the newest email time from rows that were sent, not from bounces', () => {
    assert.equal(iso(email.lastSentAt), '2026-11-10T11:30:00.000Z');
  });

  it('counts WhatsApp messages sent, answers and the newest time', () => {
    assert.equal(whatsapp.sent, 7);
    assert.equal(whatsapp.queued, 0);
    assert.equal(whatsapp.bounced, 0);
    // Horak "replied 10 Nov"; Lindgren from "TENTATIVE; booked via WhatsApp".
    assert.equal(whatsapp.answered, 2);
    assert.equal(iso(whatsapp.lastSentAt), '2026-11-10T10:00:00.000Z');
  });

  it('reports every outreach source as read, with what it found', () => {
    const byId = Object.fromEntries(bundle.sources.list().map((s) => [s.id, s]));
    assert.equal(must(byId['outreach-log']).found, '11 people');
    assert.equal(must(byId['linkedin-daily']).found, '1 file, 5 rows');
    assert.equal(must(byId['send-queue']).found, '8 emails');
    assert.equal(must(byId['sent-log']).found, '7 rows');
    assert.equal(must(byId['email-daily']).found, '1 file, 3 rows');
    assert.equal(must(byId['whatsapp-log']).found, '4 people');
    assert.equal(must(byId['prospects']).found, '10 people, 3 to do');
    for (const id of ['outreach-log', 'linkedin-daily', 'send-queue', 'sent-log', 'email-daily', 'whatsapp-log', 'prospects']) {
      assert.equal(must(byId[id]).state, 'ok', id);
    }
  });
});

describe('booked-via notes', () => {
  const run = (booked: Array<{ name: string; notes: string }>) => readOutreach(new Sources(NOW), booked);
  const base = run([]);

  it('add an answer on the channel that is named', () => {
    const out = run([
      { name: 'Dr. New One', notes: 'booked via LinkedIn 2026-11-09' },
      { name: 'Dr. New Two', notes: 'booked via email 2026-11-09; MS Teams' },
      { name: 'Dr. New Three', notes: 'TENTATIVE; booked via WhatsApp 2026-11-09' },
    ]);
    assert.equal(out.linkedin.answered, base.linkedin.answered + 1);
    assert.equal(out.email.answered, base.email.answered + 1);
    assert.equal(out.whatsapp.answered, base.whatsapp.answered + 1);
  });

  it('count a person once, however many rows and notes name them', () => {
    const out = run([
      { name: 'Dr. New One', notes: 'booked via LinkedIn 2026-11-09' },
      { name: 'Dr. New One', notes: 'booked via LinkedIn again' },
      { name: 'Prof. New One', notes: 'booked via LinkedIn' },
    ]);
    assert.equal(out.linkedin.answered, base.linkedin.answered + 1);
  });

  it('add nobody when the person already answered on that channel', () => {
    const out = run([{ name: 'Dr. Chidi Okafor', notes: 'booked via LinkedIn 2026-11-02' }]);
    assert.equal(out.linkedin.answered, base.linkedin.answered);
  });

  it('read Gmail, Outlook, KFUPM and e-mail as email, in any case', () => {
    for (const word of ['Gmail', 'outlook', 'KFUPM', 'e-mail', 'EMAIL']) {
      const out = run([{ name: `Dr. Via ${word}`, notes: `Booked via ${word}` }]);
      assert.equal(out.email.answered, base.email.answered + 1, word);
      assert.equal(out.linkedin.answered, base.linkedin.answered, word);
    }
  });

  it('add nothing for another way of booking, no way, or no name', () => {
    const out = run([
      { name: 'Dr. A', notes: 'booked via Instagram' },
      { name: 'Dr. B', notes: 'booked by phone' },
      { name: 'Dr. C', notes: '' },
      { name: '', notes: 'booked via LinkedIn' },
      { name: 'Dr. ', notes: 'booked via LinkedIn' },
    ]);
    assert.equal(out.linkedin.answered, base.linkedin.answered);
    assert.equal(out.email.answered, base.email.answered);
    assert.equal(out.whatsapp.answered, base.whatsapp.answered);
  });

  it('are the ones the tracker fixture carries', () => {
    const slots = readInterviews(NOW).slots.map((s) => ({ name: s.name, notes: s.notes }));
    const out = run(slots);
    assert.equal(out.linkedin.answered, 7);
    assert.equal(out.email.answered, 2);
    assert.equal(out.whatsapp.answered, 2);
  });
});

describe('who offers a person a new time after a missed call', () => {
  it('the founder, for the ones the WhatsApp log marks so, under any spelling of the title', () => {
    const from = newTimesFrom();
    assert.deepEqual(['Mr. Tomas Varga', 'Tomas Varga', 'tomas varga'].map(from), ['founder', 'founder', 'founder']);
    assert.deepEqual([...new Set(['Ms. Amara Nwosu', 'Mr. Pavel Horak', 'Dr. Ingrid Solberg', '', 'Dr. '].map(from))], ['autopilot']);
  });

  it('goes by the marks anywhere in the prospect list as well: nobody for "do not contact", whatever else stands there', () => {
    for (const [status, from] of [
      ['emailed 2026-11-10; replied 2026-11-11; founder_follows 2026-11-12', 'founder'],
      ['emailed 2026-11-10; replied 2026-11-11; founder_follows 2026-11-12; booked 2026-11-13; missed 2026-11-15', 'founder'],
      ['emailed 2026-11-10; replied 2026-11-11; booked 2026-11-13; missed 2026-11-15', 'autopilot'],
      ['skipped not_founder_follows', 'autopilot'],
      ['emailed 2026-11-10; replied 2026-11-11; do_not_contact 2026-11-12', 'nobody'],
      ['do_not_contact', 'nobody'],
      ['emailed 2026-11-10; founder_follows 2026-11-12; do_not_contact 2026-11-14', 'nobody'],
    ] as const) assert.equal(withProspect(status, () => newTimesFrom()('Nora Lind')), from, status);
  });
});

describe('the newer marks in the prospect list', () => {
  const counts = (status: string) =>
    withProspect(status, () => {
      const { linkedin, email } = readOutreach(new Sources(NOW));
      return { linkedin: [linkedin.answered, linkedin.queued, linkedin.sent], email: [email.answered, email.queued, email.sent, email.bounced] };
    });

  it('"missed", "away until" and "closed" change no number', () => {
    const plain = counts('emailed 2026-11-10');
    const booked = counts('emailed 2026-11-10; replied 2026-11-11; booked 2026-11-12');
    assert.equal(booked.email[0], must(plain.email[0]) + 1);
    for (const status of [
      'emailed 2026-11-10; replied 2026-11-11; booked 2026-11-12; missed 2026-11-14',
      'emailed 2026-11-10; replied 2026-11-11; booked 2026-11-12; missed 2026-11-14; booked 2026-11-16',
      'emailed 2026-11-10; replied 2026-11-11; missed 2026-11-14; nudged twice 2026-11-18; closed 2026-11-20',
    ]) assert.deepEqual(counts(status), booked, status);
    for (const status of ['emailed 2026-11-10; away until 2026-11-30', 'emailed 2026-11-10; nudged twice 2026-11-18; closed 2026-11-20']) assert.deepEqual(counts(status), plain, status);
  });
});
