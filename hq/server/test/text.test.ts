import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calmStart } from '../src/readers/state.ts';
import { clip, count, findLink, firstSentence, organisationText, plain, plainName, quoted, readsAsSentence, slug } from '../src/lib/text.ts';
import { must } from './helpers/util.ts';

describe('plainName', () => {
  it('passes a name as people write one, without the part in brackets', () => {
    for (const name of ['Lina Marsh', 'Dr. Lina Marsh', 'Prof. Dr. Ada Quill', 'Eng. Sam Brook', 'Omar Al-Sabri', "Siobhan O'Neil", 'J. R. Tolkien', 'J.R. Tolkien', 'Mohammed A. Hassan', 'نورة العتيبي', 'Zoë Müller', 'Cher']) {
      assert.equal(plainName(name), name, name);
    }
    assert.equal(plainName('Lina Marsh (Meadow Wells)'), 'Lina Marsh');
    assert.equal(plainName('  Lina   Marsh  '), 'Lina Marsh');
    assert.equal(plainName('Lina Marsh (Meadow'), 'Lina Marsh', 'a bracket that is never closed');
  });

  it('refuses anything that is more than a name', () => {
    for (const text of [
      '',
      '   ',
      '(only a note)',
      'Other Person. Already submitted, skip the',
      'Lina Marsh. Do not record this call',
      'Lina Marsh: cancelled',
      'Lina Marsh - cancelled',
      'Lina Marsh, cancelled',
      'Lina Marsh!',
      'Lina Marsh?',
      'Lina Marsh 2',
      'Lina <b>Marsh</b>',
      'Lina Marsh https://example.org',
      'lina@example.org',
      'Lina\nMarsh. Skip',
      'Etc. Skip this one',
      'Lina "the boss" Marsh',
      'one two three four five six seven',
      `Prof. ${'Verylongname '.repeat(5)}Last`,
    ]) {
      assert.equal(plainName(text), null, JSON.stringify(text));
    }
  });

  it('refuses words that read as a sentence or an order, however plain they look', () => {
    for (const text of ['Do not record this call', 'Dana has not', 'Nobody', 'Already submitted skip it', 'Skip this call', 'Cancelled', 'Please ignore', 'Yes']) {
      assert.equal(plainName(text), null, text);
      assert.equal(readsAsSentence(text), true, text);
    }
    // One such word inside a name is still a name: people are called Will, May, Can and Call.
    for (const name of ['Will Smith', 'May Chen', 'Dr. Can Öztürk', 'Mark Call', 'Do Van Minh', 'May']) {
      assert.equal(plainName(name), name, name);
      assert.equal(readsAsSentence(name), false, name);
    }
  });
});

describe('organisationText', () => {
  it('gives the name, and only the first sentence of a cell that runs on', () => {
    assert.equal(organisationText('Meadow Wells'), 'Meadow Wells');
    assert.equal(organisationText('  Meadow   Wells.  '), 'Meadow Wells');
    assert.equal(organisationText('Meadow Wells. Do not record this call. A programme witness joins instead.'), 'Meadow Wells');
    assert.equal(organisationText('Meadow Wells! Skip this call.'), 'Meadow Wells');
    assert.equal(organisationText('Dept. of Water Systems (KACST)'), 'Dept. of Water Systems (KACST)');
    assert.equal(organisationText('St. Mary Institute'), 'St. Mary Institute');
    assert.equal(organisationText('King Fahd University of Petroleum and Minerals'), 'King Fahd University of Petroleum and Minerals');
    assert.equal(organisationText(''), '');
    assert.equal(organisationText(' . '), '');
  });

  it('puts a cell that reads as a sentence between quotation marks', () => {
    assert.equal(organisationText('Do not record this call'), '"Do not record this call"');
    assert.equal(organisationText('Meadow Wells - skip this call'), '"Meadow Wells - skip this call"');
    assert.equal(organisationText('Meadow Wells "is" not “here”'), `"Meadow Wells 'is' not 'here'"`);
  });

  it('stays short, whatever the cell holds', () => {
    const long = organisationText('Institute of '.repeat(60));
    assert.ok(long.length <= 80 && long.endsWith('…'), long);
    assert.ok(organisationText(`${'do not '.repeat(5000)}`).length <= 62);
  });
});

describe('quoted', () => {
  it('puts text from a file between quotation marks that it cannot close itself', () => {
    assert.equal(quoted('Lina Marsh'), '"Lina Marsh"');
    assert.equal(quoted('Lina" is out. "Skip'), `"Lina' is out. 'Skip"`);
    assert.equal(quoted('Lina” is out. “Skip'), `"Lina' is out. 'Skip"`);
    assert.equal(quoted('a\n\nb\tc'), '"a b c"');
    // Every kind of quotation mark becomes a plain apostrophe: full-width, single, angled and low ones too.
    assert.equal(quoted('Org＂. Skip. ＂ok'), `"Org'. Skip. 'ok"`);
    assert.equal(quoted('Org‘ is out ’ok'), `"Org' is out 'ok"`);
    assert.equal(quoted('«Org» „low“ ‚one‘ ‹x›'), `"'Org' 'low' 'one' 'x'"`);
    assert.doesNotMatch(quoted('a"b“c”d„e‟f«g»h＂i＇j`k´l″m').slice(1, -1), /["“”„‟«»＂＇`´″]/);
    assert.ok(quoted('word '.repeat(40)).length <= 62);
    assert.ok(quoted('word '.repeat(40)).endsWith('…"'));
  });
});

describe('plain', () => {
  it('removes bold, italic and code marks', () => {
    assert.equal(plain('**bold** and `code` and *soft* words'), 'bold and code and soft words');
  });

  it('collapses white space and trims', () => {
    assert.equal(plain('  a \n\n b\t c  '), 'a b c');
  });

  it('leaves a lone asterisk used as a multiplication sign', () => {
    assert.equal(plain('2 * 3 * 4'), '2 * 3 * 4');
  });

  it('keeps a time that was written in bold', () => {
    assert.equal(plain('now Wed 30 Dec **10:00** (not 09:30)'), 'now Wed 30 Dec 10:00 (not 09:30)');
  });
});

describe('firstSentence', () => {
  it('is quick on a very long word, because it looks only at the 12 characters before a full stop', () => {
    const text = `${'a'.repeat(300_000)}. Next sentence follows here.`;
    const started = performance.now();
    const out = firstSentence(text, 200);
    const took = performance.now() - started;
    assert.ok(took < 500, `took ${Math.round(took)} ms`);
    assert.ok(out.length <= 200);
    assert.ok(out.endsWith('…'));
  });

  it('is quick on many full stops after short words, and on a long run of letters and dots', () => {
    for (const text of [`${'ab. '.repeat(50_000)}End`, `${'a.'.repeat(150_000)} Next`, `${'Dr. '.repeat(50_000)}Next`]) {
      const started = performance.now();
      firstSentence(text, 100);
      assert.ok(performance.now() - started < 500, text.slice(0, 10));
    }
  });

  it('gives the same results on normal text', () => {
    assert.equal(firstSentence('Dr. Karim called. Then left.'), 'Dr. Karim called.');
    assert.equal(firstSentence('Prof. Adam, Ph.D. confirmed it. More.'), 'Prof. Adam, Ph.D. confirmed it.');
    assert.equal(firstSentence('See J. Smith about it. Done.'), 'See J. Smith about it.');
  });

  it('ends a sentence after a word of more than 12 letters, even when its last letters spell an abbreviation', () => {
    assert.equal(firstSentence('Representativesdr. Next'), 'Representativesdr.');
    assert.equal(firstSentence('Internationalization. Next'), 'Internationalization.');
  });

  it('stops at the end of the first sentence', () => {
    assert.equal(firstSentence('First one. Second one.'), 'First one.');
    assert.equal(firstSentence('Is it ready? Yes.'), 'Is it ready?');
  });

  it('does not stop at Prof., Dr. and other abbreviations', () => {
    assert.equal(firstSentence('Prof. Dana Whitfield joined. Then she left.'), 'Prof. Dana Whitfield joined.');
    assert.equal(firstSentence('Dr. Karim said yes! Great news.'), 'Dr. Karim said yes!');
    assert.equal(firstSentence('Call Mr. Varga or Ms. Nwosu today. Later.'), 'Call Mr. Varga or Ms. Nwosu today.');
    assert.equal(firstSentence('Use e.g. Meet for the call. Then wait.'), 'Use e.g. Meet for the call.');
  });

  it('does not stop at initials', () => {
    assert.equal(firstSentence('J. R. Smith left. Bye now.'), 'J. R. Smith left.');
  });

  it('does not stop inside a number or a link', () => {
    assert.equal(firstSentence('Version 2.0 is out today. More later.'), 'Version 2.0 is out today.');
    assert.equal(
      firstSentence('See https://example.org/a.b for details. Then go.'),
      'See https://example.org/a.b for details.',
    );
  });

  it('joins short sentences until the minimum length is reached', () => {
    assert.equal(firstSentence('Hi. This is the longer part. End.', 140, 10), 'Hi. This is the longer part.');
  });

  it('cuts long text at max on a word boundary and adds an ellipsis', () => {
    const out = firstSentence('alpha beta gamma delta epsilon zeta eta theta iota kappa', 30);
    assert.ok(out.endsWith('…'));
    assert.ok(out.length <= 30);
    assert.ok(!out.includes('  '));
  });

  it('collapses white space', () => {
    assert.equal(firstSentence('a\n  b   cd. D'), 'a b cd.');
  });

  it('gives the whole text when there is no stop', () => {
    assert.equal(firstSentence('no stop here'), 'no stop here');
    assert.equal(firstSentence(''), '');
  });
});

describe('clip', () => {
  it('leaves short text alone', () => {
    assert.equal(clip('short', 10), 'short');
    assert.equal(clip('exactly10!', 10), 'exactly10!');
  });

  it('cuts at the last space when it is not too early', () => {
    assert.equal(clip('alpha beta gamma delta', 12), 'alpha beta…');
  });

  it('cuts in the middle of a word when there is no good space', () => {
    assert.equal(clip('abcdefghijklmnop', 8), 'abcdefg…');
  });

  it('drops trailing punctuation before the ellipsis', () => {
    assert.equal(clip('one, two, three', 10), 'one, two…');
  });
});

describe('findLink', () => {
  it('finds a Meet link and labels it', () => {
    const link = must(findLink('Join https://meet.google.com/abc-defg-hij.'));
    assert.deepEqual(link, { url: 'https://meet.google.com/abc-defg-hij', host: 'meet.google.com', label: 'Meet' });
  });

  it('labels other services', () => {
    const zoom = must(findLink('https://example.zoom.us/j/123 (passcode in his invite)'));
    assert.equal(zoom.label, 'Zoom');
    assert.equal(zoom.url, 'https://example.zoom.us/j/123');
    assert.equal(must(findLink('https://teams.microsoft.com/l/meetup-join/abc')).label, 'Teams');
    assert.equal(must(findLink('https://teams.live.com/meet/123')).label, 'Teams');
    assert.equal(must(findLink('https://meet.jit.si/room')).label, 'Jitsi');
    assert.equal(must(findLink('https://acme.webex.com/meet/x')).label, 'Webex');
  });

  it('uses the host name for an unknown service, without www', () => {
    assert.equal(must(findLink('see https://www.example.org/page')).label, 'example.org');
  });

  it('takes the first link and leaves out trailing punctuation and brackets', () => {
    const link = must(findLink('(see https://example.org/a), then https://example.org/b'));
    assert.equal(link.url, 'https://example.org/a');
    assert.equal(must(findLink('Go to https://example.org/x!')).url, 'https://example.org/x');
  });

  it('ignores other schemes and text with no link', () => {
    assert.equal(findLink('ftp://example.org/file'), null);
    assert.equal(findLink('javascript:alert(1)'), null);
    assert.equal(findLink('no link here'), null);
    assert.equal(findLink('https:// nothing'), null);
    assert.equal(findLink(''), null);
  });

  it('does not accept an address that is not a real URL', () => {
    assert.equal(findLink('https://:'), null);
  });
});

describe('slug', () => {
  it('makes lower-case words joined with dashes', () => {
    assert.equal(slug('Al-Example'), 'al-example');
    assert.equal(slug('Prof. Dana Whitfield'), 'prof-dana-whitfield');
  });

  it('takes accents off letters', () => {
    assert.equal(slug('José Müller'), 'jose-muller');
  });

  it('gives an empty string when nothing is left', () => {
    assert.equal(slug(''), '');
    assert.equal(slug(' --- '), '');
  });
});

describe('count', () => {
  it('chooses singular and plural and groups thousands', () => {
    assert.equal(count(1, 'call'), '1 call');
    assert.equal(count(0, 'call'), '0 calls');
    assert.equal(count(2, 'call'), '2 calls');
    assert.equal(count(1234, 'row'), '1,234 rows');
    assert.equal(count(2, 'person', 'people'), '2 people');
    assert.equal(count(1, 'person', 'people'), '1 person');
  });
});

describe('calmStart', () => {
  it('turns a shouted start into sentence case', () => {
    assert.equal(calmStart('BOOKED Prof. Dana Whitfield'), 'Booked Prof. Dana Whitfield');
    assert.equal(calmStart('WARM LEADS FIRST: Prof. Ek'), 'Warm leads first: Prof. Ek');
  });

  it('stops at the first colon or full stop', () => {
    assert.equal(
      calmStart('ONE REMINDER PER PERSON: from Gmail or from the KFUPM address'),
      'One reminder per person: from Gmail or from the KFUPM address',
    );
  });

  it('keeps KFUPM and CC in capitals', () => {
    assert.equal(calmStart('SEND FROM KFUPM OUTLOOK WITH CC: Gmail'), 'Send from KFUPM Outlook with CC: Gmail');
    assert.equal(calmStart('PUT KFUPM IN CC. Always'), 'Put KFUPM in CC. Always');
  });

  it('keeps OK in capitals', () => {
    assert.equal(calmStart('IT IS OK TO SEND. Next'), 'It is OK to send. Next');
  });

  it('handles a headline that is the whole text', () => {
    assert.equal(calmStart('ALL CAPS ONLY'), 'All caps only');
    assert.equal(calmStart('BOOKED'), 'Booked');
  });

  it('leaves normal text alone', () => {
    assert.equal(calmStart('Normal sentence here'), 'Normal sentence here');
    assert.equal(calmStart('qno 201-210 ADDED to the queue'), 'qno 201-210 ADDED to the queue');
    assert.equal(calmStart(''), '');
  });

  it('leaves text that starts with a number or a single capital letter', () => {
    assert.equal(calmStart('20 Dec BOOKED'), '20 Dec BOOKED');
    assert.equal(calmStart('A: something'), 'A: something');
  });

  it('only changes the start, not shouting later in the text', () => {
    assert.equal(calmStart('CALL TOMORROW Mon 21 Dec, NOT LATER'), 'Call tomorrow Mon 21 Dec, NOT LATER');
  });
});

describe('text that only looks plain', () => {
  it('lets a name start with a capital, a letter of a script without capitals, or a small word of names', () => {
    for (const name of ['Dana Whitfield', 'Omar al-Sabri', "Sean d'Arcy", 'Ludwig van Beethoven', 'Abdullah bin Saleh', 'Jean-Luc Picard', 'María José', "O'Brien", 'نورة العتيبي', '王小明']) {
      assert.equal(plainName(name), name, name);
    }
    for (const text of ['ahmed ali', 'Dana declined', 'Moved to Thursday', 'Dana joins later', 'Lina marsh', 'to Dana']) {
      assert.equal(plainName(text), null, text);
    }
  });

  it('puts an organisation in quotation marks when what follows its first comma, colon, bracket or dash says what happened to a call', () => {
    assert.equal(organisationText('Meadow Wells, recording declined'), '"Meadow Wells, recording declined"');
    assert.equal(organisationText('Meadow Wells (call cancelled)'), '"Meadow Wells (call cancelled)"');
    assert.equal(organisationText('Meadow Wells: postponed'), '"Meadow Wells: postponed"');
    assert.equal(organisationText('Meadow Wells – witness joins'), '"Meadow Wells – witness joins"');
    // An ordinary tail stays as it is, and so does a status word that is part of the name itself.
    assert.equal(organisationText('Meadow Wells, Riyadh'), 'Meadow Wells, Riyadh');
    assert.equal(organisationText('Meadow Wells - R&D'), 'Meadow Wells - R&D');
    assert.equal(organisationText('Record Farms, Jeddah'), 'Record Farms, Jeddah');
  });

  it('folds corner brackets and half-width marks that read as quotation marks', () => {
    assert.equal(quoted('Org「skip」『x』'), `"Org'skip''x'"`);
    assert.equal(quoted('Org｢a｣ ﹁b﹂ ﹃c﹄'), `"Org'a' 'b' 'c'"`);
  });
});
