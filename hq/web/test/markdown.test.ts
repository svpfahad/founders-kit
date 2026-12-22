import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseInline, parseMarkdown, plainText, type Block, type Inline } from '../src/lib/markdown.ts';

const doc = (s: string, open = false): Block[] => parseMarkdown(s, { open }).map((b) => b.block);
const one = (s: string, open = false): Block => {
  const all = doc(s, open);
  assert.equal(all.length, 1, JSON.stringify(all).slice(0, 400));
  return all[0] as Block;
};
const text = (v: string): Inline => ({ t: 'text', v });

/** Every node of a tree, with how deep it sits. Walks without recursion, so a deep tree cannot hide by crashing it. */
function walk(root: unknown): { nodes: Array<Record<string, unknown>>; depth: number } {
  const nodes: Array<Record<string, unknown>> = [];
  let depth = 0;
  const todo: Array<[unknown, number]> = [[root, 0]];
  while (todo.length > 0) {
    const [v, d] = todo.pop() as [unknown, number];
    if (Array.isArray(v)) for (const x of v) todo.push([x, d]);
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.t === 'string') nodes.push(o);
      depth = Math.max(depth, d);
      for (const x of Object.values(o)) if (x && typeof x === 'object') todo.push([x, d + 1]);
    }
  }
  return { nodes, depth };
}
const links = (s: string, open = false) => walk(doc(s, open)).nodes.filter((n) => n.t === 'link');

/* Blocks ------------------------------------------------------------- */

test('headings, rules and paragraphs', () => {
  assert.deepEqual(doc('# One\n\n### Three ###\ntext\nmore\n\n---\n#nope'), [
    { t: 'heading', level: 1, c: [text('One')] },
    { t: 'heading', level: 3, c: [text('Three')] },
    { t: 'para', c: [text('text'), { t: 'br' }, text('more')] },
    { t: 'hr' },
    { t: 'para', c: [text('#nope')] },
  ]);
  assert.deepEqual(one('## C#'), { t: 'heading', level: 2, c: [text('C#')] });
  assert.deepEqual(doc(''), []);
  assert.deepEqual(doc('\n \n'), []);
});

test('code blocks keep their text exactly', () => {
  assert.deepEqual(one('```ts title\nconst a = `**x**`;\n\n  <b>\n```'), { t: 'code', lang: 'ts', v: 'const a = `**x**`;\n\n  <b>' });
  assert.deepEqual(one('````\n```\n````'), { t: 'code', lang: '', v: '```' });
  assert.deepEqual(one('~~~\na\n~~~'), { t: 'code', lang: '', v: 'a' });
  assert.deepEqual(one('```\nnever closed\n- x'), { t: 'code', lang: '', v: 'never closed\n- x' });
});

test('lists: nested, numbered, with code and with more than one paragraph', () => {
  const a = one('- a\n  - b\n    1. c\n    2. d\n- e');
  assert.ok(a.t === 'list' && !a.ordered && a.items.length === 2);
  const b = a.items[0]?.[1];
  assert.ok(b?.t === 'list' && b.items.length === 1);
  const c = b.items[0]?.[1];
  assert.ok(c?.t === 'list' && c.ordered && c.items.length === 2);

  const short = one('1. a\n  - b\n  - c\n2. d');
  assert.ok(short.t === 'list' && short.items.length === 2, 'two spaces under a number');
  assert.ok(short.items[0]?.[1]?.t === 'list' && short.items[0][1].items.length === 2);

  const code = one('1. run\n   ```\n   - not a list\n\n   end\n   ```\n\n   then\n2. next');
  assert.ok(code.t === 'list' && code.items.length === 2);
  assert.deepEqual(code.items[0]?.map((x) => x.t), ['para', 'code', 'para']);
  assert.deepEqual(code.items[0]?.[1], { t: 'code', lang: '', v: '- not a list\n\nend' });

  const start = doc('Steps:\n1. a\n\ntext\n\n4. b');
  assert.deepEqual(start.map((x) => x.t), ['para', 'list', 'para', 'list']);
  assert.ok(start[3]?.t === 'list' && start[3].start === 4);
  assert.equal(one('It was in\n2019. A good year').t, 'para');
  assert.deepEqual(doc('- a\n\nafter').map((x) => x.t), ['list', 'para']);
  assert.deepEqual(doc('- a\n1. b').map((x) => x.t), ['list', 'list']);
  assert.deepEqual(one('- a\nstill a'), { t: 'list', ordered: false, start: 0, items: [[{ t: 'para', c: [text('a'), { t: 'br' }, text('still a')] }]] });
});

test('quotes and tables', () => {
  const q = one('> a\n>\n> - b\n> > c');
  assert.ok(q.t === 'quote');
  assert.deepEqual(q.c.map((x) => x.t), ['para', 'list', 'quote']);

  const t = one('| A | B |\n|:--|--:|\n| `x` | a \\| b |\n| only |');
  assert.ok(t.t === 'table');
  assert.deepEqual(t.align, ['left', 'right']);
  assert.deepEqual(t.rows[0], [[{ t: 'code', v: 'x' }], [text('a | b')]]);
  assert.equal(t.rows.length, 2);
  assert.equal(one('a | b\nno table').t, 'para');
  assert.deepEqual(doc('Here:\n| A | B |\n|---|---|\n| 1 | 2 |\n\nafter').map((x) => x.t), ['para', 'table', 'para']);
});

/* Inline ------------------------------------------------------------- */

test('bold, italic and code', () => {
  assert.deepEqual(parseInline('a **b** *c* _d_ `e`'), [
    text('a '), { t: 'strong', c: [text('b')] }, text(' '), { t: 'em', c: [text('c')] }, text(' '), { t: 'em', c: [text('d')] }, text(' '), { t: 'code', v: 'e' },
  ]);
  assert.deepEqual(parseInline('***x***'), [{ t: 'em', c: [{ t: 'strong', c: [text('x')] }] }]);
  assert.deepEqual(parseInline('**a *b* c**'), [{ t: 'strong', c: [text('a '), { t: 'em', c: [text('b')] }, text(' c')] }]);
  assert.deepEqual(parseInline('**a *b***'), [{ t: 'strong', c: [text('a '), { t: 'em', c: [text('b')] }] }]);
  assert.deepEqual(parseInline('**نص عربي**، ثم'), [{ t: 'strong', c: [text('نص عربي')] }, text('، ثم')]);
  for (const plain of ['snake_case_name', '5 * 3 * 2', '**not closed', 'a * b', '2 ** 3', '****']) {
    assert.deepEqual(parseInline(plain), [text(plain)], plain);
  }
  assert.deepEqual(parseInline('\\*x\\*'), [text('*x*')]);
  assert.deepEqual(parseInline('`` a`b ``'), [{ t: 'code', v: 'a`b' }]);
  assert.deepEqual(parseInline('`**x**`'), [{ t: 'code', v: '**x**' }]);
  assert.deepEqual(parseInline('a ` b'), [text('a ` b')]);
});

test('links: http and https only', () => {
  assert.deepEqual(parseInline('[the **page**](https://example.org/a_(b) "t")'), [
    { t: 'link', url: 'https://example.org/a_(b)', bare: false, c: [text('the '), { t: 'strong', c: [text('page')] }] },
  ]);
  assert.deepEqual(parseInline('see https://example.org/x_y_z, ok'), [text('see '), { t: 'link', url: 'https://example.org/x_y_z', bare: true, c: [text('https://example.org/x_y_z')] }, text(', ok')]);
  assert.equal(links('**https://example.org**')[0]?.url, 'https://example.org');
  assert.deepEqual(parseInline('(<https://example.org/>)').map((n) => n.t), ['text', 'link', 'text']);
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>', 'file:///etc/passwd', 'vbscript:x', '//example.org', 'https://', 'java\tscript:x', '&#106;avascript:x']) {
    assert.equal(links(`[x](${bad})`).length, 0, bad);
    assert.equal(links(`[x](<${bad}>)`).length, 0, bad);
    assert.ok(JSON.stringify(doc(`[x](<${bad}>)`)).includes(JSON.stringify(bad).slice(1, -1)), `${bad} is shown`);
  }
  // The words of a link name another address: both come out, and only the real one is the link.
  const trick = links('[https://bank.example](https://other.example/login)');
  assert.equal(trick.length, 1);
  assert.equal(trick[0]?.url, 'https://other.example/login');
  assert.equal(trick[0]?.bare, false);
  assert.equal(links('[http://a.example](https://a.example)')[0]?.bare, false);
  assert.equal(links('[a.example](https://a.example/)')[0]?.bare, true);
  // No link inside a link: the inner one stays, the outer brackets are text and its address is a bare one.
  assert.deepEqual(links('[a [b](https://b.example) c](https://c.example)').map((l) => l.url).sort(), ['https://b.example', 'https://c.example']);
});

test('images are words and an address, never a link', () => {
  assert.deepEqual(parseInline('![a *cat*](https://example.org/x.png)'), [{ t: 'image', alt: 'a cat', url: 'https://example.org/x.png' }]);
});

test('HTML in a reply is text', () => {
  const s = '<script>alert(1)</script> <img src=x onerror=alert(1)> &lt;b&gt;';
  assert.deepEqual(one(s), { t: 'para', c: [text(s)] });
  assert.deepEqual(one('<div>\n<b>x</b>'), { t: 'para', c: [text('<div>'), { t: 'br' }, text('<b>x</b>')] });
});

/* A reply that is still being written -------------------------------- */

test('an unfinished end is closed or held back', () => {
  assert.deepEqual(one('**bo', true), { t: 'para', c: [{ t: 'strong', c: [text('bo')] }] });
  assert.deepEqual(one('**bold*', true), { t: 'para', c: [{ t: 'strong', c: [text('bold')] }] });
  assert.deepEqual(one('**a *b', true), { t: 'para', c: [{ t: 'strong', c: [text('a '), { t: 'em', c: [text('b')] }] }] });
  assert.deepEqual(one('see `co', true), { t: 'para', c: [text('see '), { t: 'code', v: 'co' }] });
  for (const part of ['[the', '[the]', '[the](', '[the](https://exam', '[the](https://example.org "t']) {
    assert.deepEqual(one(part, true), { t: 'para', c: [text('the')] }, part);
  }
  assert.equal(links('go to https://exam', true).length, 0);
  assert.equal(links('go to https://example.org now', true).length, 1);
  assert.deepEqual(doc('a\n\n#', true).length, 1);
  assert.deepEqual(doc('a\n\n-', true).length, 1);
  assert.deepEqual(doc('a\n\n| A | B |', true).map((x) => x.t), ['para']);
  assert.deepEqual(doc('a\n\n| A | B |\n|--', true).map((x) => x.t), ['para']);
  assert.deepEqual(doc('a\n\n| A | B |\n|--|--|', true).map((x) => x.t), ['para', 'table']);
  assert.deepEqual(one('```js\nx\n``', true), { t: 'code', lang: 'js', v: 'x' });
});

const SAMPLE =
  '# Plan\n\nI read **12 files** and *one* `log`. See [the page](https://example.org/a) or https://example.org/b.\n\n1. First\n   - inner **x**\n2. Second\n   ```sh\n   npm test\n   ```\n\n| A | B |\n|---|:-:|\n| 1 | **2** |\n\n> quote\n\n---\n\nنص **عربي** هنا.\n\n![alt](https://example.org/i.png)\n';

test('at every length a reply parses, and finished blocks do not change any more', () => {
  const whole = parseMarkdown(SAMPLE);
  let before: string[] = [];
  for (let n = 0; n <= SAMPLE.length; n++) {
    const now = parseMarkdown(SAMPLE.slice(0, n), { open: true });
    const done = now.slice(0, -1).map((b) => JSON.stringify(b.block));
    // What was finished one letter ago is still there, the same.
    assert.deepEqual(done.slice(0, before.length), before.slice(0, done.length), `at ${n}`);
    assert.ok(done.length >= before.length - 1, `at ${n}`);
    before = done;
    // No bare marks flash past in the words.
    const words = now.map((b) => (b.block.t === 'para' ? plainText(b.block.c) : '')).join('');
    assert.ok(!/\*\*|\]\(/.test(words), `at ${n}: ${words}`);
  }
  assert.deepEqual(parseMarkdown(SAMPLE, { open: true }).map((b) => b.block.t), whole.map((b) => b.block.t));
});

test('the same text gives the same source, so the screen can keep what it drew', () => {
  const a = parseMarkdown('one\n\ntwo\n\nthr', { open: true });
  const b = parseMarkdown('one\n\ntwo\n\nthree', { open: true });
  assert.deepEqual(a.map((x) => [x.src, x.open]).slice(0, 2), b.map((x) => [x.src, x.open]).slice(0, 2));
  assert.equal(b[2]?.open, true);
});

/* Hostile and very long ---------------------------------------------- */

const SIZE = 200_000;
const fill = (s: string): string => s.repeat(Math.ceil(SIZE / s.length)).slice(0, SIZE);
const HOSTILE: Record<string, string> = {
  stars: fill('*'), brackets: fill('['), ticks: fill('`'), bars: fill('|'), underscores: fill('_'), hashes: fill('#'), quotes: fill('>'),
  dashes: fill('-'), closers: fill(']'), backslashes: fill('\\'), spaces: fill(' '), newlines: fill('\n'), tabs: fill('\t'), parens: fill('('),
  'open stars': fill('*a '), 'close stars': fill('a* '), 'both stars': fill('a*b'), 'double and single': fill('**a *b '), 'three stars': fill('***a'),
  'mixed marks': fill('*a _b '), 'star then under': fill('*_'), 'images': fill('!['), 'link starts': fill('[a]('), 'empty links': fill('[]('),
  'links': fill('[a](https://a.example) '), 'nested links': fill('['.repeat(1000) + '[a](https://b.example)'), 'link titles': fill('[a](b "'), 'angle links': fill('[a](<'),
  'long url': '[a](' + fill('x'), 'addresses': fill('https://'), 'one address': 'https://a.example/' + fill('('), 'address brackets': 'https://a.example/' + fill(')'),
  'tick runs': Array.from({ length: 630 }, (_, i) => '`'.repeat(i + 1)).join(' '), 'ticks apart': fill('` `` '),
  'list in list': fill('- '), 'list letters': fill('- a '), 'deep list': Array.from({ length: 600 }, (_, i) => `${' '.repeat(i * 2)}- x`).join('\n').slice(0, SIZE),
  'numbers': fill('1. '), 'quote lines': fill('> > > > a\n'), 'quote list': fill('> - '), 'items': fill('- a\n'), 'items apart': fill('- a\n\n'),
  'bar lines': fill('|\n'), 'delimiters': fill('|-'), 'delimiter lines': fill('|-|\n'), 'wide and long table': `${'|a'.repeat(20_000)}\n${'|-'.repeat(20_000)}\n${fill('|\n').slice(0, 100_000)}`,
  'fences': fill('```\n'), 'open fence': '```\n' + fill('x\n'), 'words': fill('word '), 'one word': fill('x'), 'lines': fill('a\n'), 'arabic': fill('نص **عربي** '),
  'reply': fill(SAMPLE), 'escapes': fill('\\*'), 'angles': fill('<a '), 'http': fill('h'), 'surrogates': fill('🚀*'),
};

/**
 * Quick is under 100 ms of the processor's own time, the best of several tries: the time in which a busy
 * Mac does something else does not count. A slow or busy Mac may still need longer for any text, so
 * then the growth decides: four times the text may take about four times as long. A parser that looks
 * at the same text again and again takes sixteen times as long, however fast the Mac is.
 */
function speed(s: string, open: boolean): { quick: boolean; said: string } {
  const time = (text: string): number => {
    const before = process.cpuUsage();
    parseMarkdown(text, { open });
    const used = process.cpuUsage(before);
    return (used.user + used.system) / 1000;
  };
  const quarter = s.slice(0, s.length / 4);
  let whole = Infinity;
  let part = Infinity;
  for (let k = 0; k < 8 && whole >= 100; k++) {
    whole = Math.min(whole, time(s));
    if (whole >= 5000) break;
    part = Math.min(part, time(quarter));
  }
  return { quick: whole < 100 || (whole < 1000 && whole < part * 8), said: `${whole.toFixed(0)} ms, and ${part.toFixed(0)} ms for a quarter of it` };
}

for (const [name, s] of Object.entries(HOSTILE)) {
  test(`200 KB of ${name} is quick and stays shallow`, () => {
    for (const open of [false, true]) {
      const out = parseMarkdown(s, { open });
      const { quick, said } = speed(s, open);
      assert.ok(quick, `${name}: ${said}`);
      const { depth } = walk(out);
      assert.ok(depth < 90, `${name}: ${depth} deep`);
      // What React and structuredClone do with it, by recursion.
      JSON.stringify(out);
    }
  });
}

test('no letter is lost from plain writing', () => {
  const words = 'Ali & Mona <met> at 5 * 3, "yes" [maybe] (no) #1 a_b_c ~ | ^ 100% \u{1F680} نعم';
  assert.equal(plainText((one(words) as { c: Inline[] }).c), words);
});

test('random marks never throw', () => {
  const bits = ['*', '**', '_', '`', '```', '\n', '\n\n', '[', ']', '(', ')', '![', '](https://a.example)', '- ', '1. ', '> ', '|', '|-|', '# ', ' ', 'a', '\\', '<', '>', 'https://a.example', 'ع', '  ', '\t'];
  let seed = 7;
  const rnd = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  for (let k = 0; k < 20_000; k++) {
    let s = '';
    for (let j = rnd(24); j >= 0; j--) s += bits[rnd(bits.length)];
    for (const open of [false, true]) {
      const { nodes } = walk(parseMarkdown(s, { open }));
      for (const n of nodes) if (n.t === 'link') assert.match(String(n.url), /^https?:\/\//);
    }
  }
});
