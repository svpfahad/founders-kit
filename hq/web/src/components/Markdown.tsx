/** Draws a reply of Claude from the tree in lib/markdown.ts. Text only: nothing in it is ever HTML, and nothing is loaded. */
import { Fragment, memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { linkVerdict } from '../../../shared/sites.ts';
import { copyText } from '../lib/copy.ts';
import { openUrl } from '../lib/mac.ts';
import { parseMarkdown, plainText, type Block, type Inline, type TopBlock } from '../lib/markdown.ts';
import { visible } from '../lib/text.ts';

/** `open`: the reply is still being written. */
export const Markdown = memo(function Markdown({ text, open = false }: { text: string; open?: boolean }) {
  const blocks = useMemo(() => parseMarkdown(text, { open }), [text, open]);
  return (
    <div className="md">
      {blocks.map((b, i) => (
        <Top key={i} b={b} />
      ))}
    </div>
  );
});

/** Drawn again only when its own text changed, so a long reply stays quick while its end is written. */
const Top = memo(
  function Top({ b }: { b: TopBlock }) {
    return <BlockView b={b.block} />;
  },
  (a, b) => a.b.open === b.b.open && a.b.src === b.b.src,
);

/* ------------------------------------------------------------------ */

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const LETTER = /\p{L}/u;

/** Which way a list, quote or table runs: by the first letter in it. */
function dirOf(words: string): 'rtl' | 'ltr' {
  const first = LETTER.exec(words)?.[0] ?? '';
  return RTL.test(first) ? 'rtl' : 'ltr';
}
function firstWords(b: Block | undefined): string {
  if (!b) return '';
  switch (b.t) {
    case 'heading':
    case 'para':
      return plainText(b.c);
    case 'list':
      return firstWords(b.items[0]?.[0]);
    case 'quote':
      return firstWords(b.c[0]);
    case 'table':
      return b.head.map(plainText).join(' ');
    default:
      return '';
  }
}

function BlockView({ b }: { b: Block }): ReactNode {
  switch (b.t) {
    case 'para':
      return (
        <p dir="auto">
          <Words c={b.c} />
        </p>
      );
    case 'heading': {
      // The page title is level 1 and the chat's title level 2.
      const H = `h${Math.min(6, b.level + 2)}` as 'h3' | 'h4' | 'h5' | 'h6';
      return (
        <H dir="auto" className={b.level <= 2 ? 'md-h is-large' : 'md-h'}>
          <Words c={b.c} />
        </H>
      );
    }
    case 'hr':
      return <hr />;
    case 'code':
      return <CodeBlock lang={b.lang} text={b.v} />;
    case 'quote':
      return (
        <blockquote dir={dirOf(firstWords(b))}>
          <Blocks c={b.c} />
        </blockquote>
      );
    case 'list': {
      const items = b.items.map((x, i) => (
        <li key={i}>
          <Blocks c={x} />
        </li>
      ));
      const dir = dirOf(firstWords(b));
      return b.ordered ? (
        <ol dir={dir} start={b.start}>
          {items}
        </ol>
      ) : (
        <ul dir={dir}>{items}</ul>
      );
    }
    case 'table':
      return <TableView b={b} />;
  }
}

function Blocks({ c }: { c: Block[] }) {
  return c.map((b, i) => <BlockView key={i} b={b} />);
}

function TableView({ b }: { b: Extract<Block, { t: 'table' }> }) {
  const align = (i: number): string => {
    const a = b.align[i];
    return a === 'right' ? 'is-end' : a === 'center' ? 'is-center' : '';
  };
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Table" dir={dirOf(firstWords(b))}>
      <table className={b.head.length > 3 ? 'table md-table is-many' : 'table md-table'}>
        <thead>
          <tr>
            {b.head.map((c, i) => (
              <th key={i} scope="col" className={align(i)}>
                <div className="md-cell">
                  <Words c={c} />
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {b.rows.map((r, n) => (
            <tr key={n}>
              {r.map((c, i) => (
                <td key={i} className={align(i)}>
                  <div className="md-cell" dir="auto">
                    <Words c={c} />
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [said, setSaid] = useState('');
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current != null) window.clearTimeout(timer.current);
    },
    [],
  );
  const copy = async () => {
    const ok = await copyText(text);
    setSaid(ok ? 'Copied' : 'Not copied');
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSaid(''), 2000);
  };
  return (
    <div className="md-code" dir="ltr">
      <div className="md-code-top">
        <span className="truncate">{lang}</span>
        <button type="button" className="text-btn" aria-label={said || 'Copy this code'} onClick={() => void copy()}>
          {said || 'Copy'}
        </button>
      </div>
      <pre className="mono" tabIndex={0} role="region" aria-label="Code">
        {text}
      </pre>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function Words({ c }: { c: Inline[] }) {
  return c.map((n, i) => <Fragment key={i}>{word(n)}</Fragment>);
}

function word(n: Inline): ReactNode {
  switch (n.t) {
    case 'text':
      return n.v;
    case 'br':
      return <br />;
    case 'code':
      return <code className="mono">{n.v}</code>;
    case 'strong':
      return (
        <strong>
          <Words c={n.c} />
        </strong>
      );
    case 'em':
      return (
        <em>
          <Words c={n.c} />
        </em>
      );
    case 'image':
      return (
        <span className="md-image">
          Picture: {n.alt || 'no description'} <Address url={n.url} />
        </span>
      );
    case 'link':
      return <LinkView n={n} />;
  }
}

/**
 * A link always shows where it really goes, beside its words. It opens only through openUrl, which
 * asks first for a site HQ does not know. There is no href, so nothing else can follow it.
 */
function LinkView({ n }: { n: Extract<Inline, { t: 'link' }> }) {
  const { url, bare, c } = n;
  if (linkVerdict(url) === 'refuse') {
    return (
      <>
        {!bare && (
          <>
            <Words c={c} />{' '}
          </>
        )}
        <Address url={url} whole />
      </>
    );
  }
  const open = () => {
    // That was selecting the text, not pressing it.
    if (window.getSelection()?.isCollapsed === false) return;
    openUrl(url);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.repeat) return;
    e.preventDefault();
    openUrl(url);
  };
  return (
    <>
      <span role="link" tabIndex={0} className="md-link" onClick={open} onKeyDown={onKeyDown}>
        {bare ? <bdi dir="ltr">{shorten(visible(url))}</bdi> : <Words c={c} />}
      </span>
      {!bare && (
        <>
          {' '}
          <Address url={url} />
        </>
      )}
    </>
  );
}

const shorten = (s: string): string => (s.length > 160 ? `${s.slice(0, 160)}…` : s);

function Address({ url, whole = false }: { url: string; whole?: boolean }) {
  const s = visible(url);
  return (
    <bdi dir="ltr" className="md-address">
      {whole ? s : `(${shorten(s)})`}
    </bdi>
  );
}
