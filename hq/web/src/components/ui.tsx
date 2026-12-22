/* Small pieces every screen uses. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { RunState } from '../../../shared/types.ts';
import { IconSearch } from './Icons.tsx';

/* ------------------------------------------------------------------ */

export function Switch(props: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  const { on, label, onChange, disabled } = props;
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" disabled={disabled} onClick={() => onChange(!on)}>
      <span aria-hidden="true" className="switch-knob" />
    </button>
  );
}

/* ------------------------------------------------------------------ */

/**
 * Text that is cut to its CSS clamp until clicked. When nothing is cut it is plain text;
 * when something is, the whole block becomes a button that opens and closes it.
 */
export function Expandable({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => {
      const parts = el.querySelectorAll<HTMLElement>('[data-clamp]');
      let over = false;
      parts.forEach((p) => {
        if (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1) over = true;
      });
      setCut(over);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [children, open]);

  const cls = `expandable${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`;
  if (!cut && !open) {
    return (
      <span ref={ref} className={cls}>
        {children}
      </span>
    );
  }
  return (
    <button type="button" className={`${cls} is-cut`} aria-expanded={open} onClick={() => setOpen(!open)}>
      <span ref={ref} className="expandable-inner">
        {children}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */

/** Filled dot: working. Red dot: waiting for you. Ring: idle. */
export function RunDot({ state }: { state: RunState }) {
  return <span aria-hidden="true" className={`run-dot is-${state}`} />;
}

export function runWord(state: RunState): string {
  return state === 'working' ? 'Working' : state === 'waiting' ? 'Waiting for you' : 'Finished';
}

/* ------------------------------------------------------------------ */

export function SectionHead(props: { id: string; title: string; count?: ReactNode; red?: boolean; children?: ReactNode }) {
  const { id, title, count, red, children } = props;
  return (
    <div className="section-head">
      <h2 id={id} className="h2">
        {title}
      </h2>
      {count != null && count !== '' && count !== 0 && <span className={red ? 'count-badge' : 'count'}>{count}</span>}
      {children && <div className="section-tools">{children}</div>}
    </div>
  );
}

/** "Show all 12" under a list cut to its first rows. */
export function ShowAll(props: { total: number; shown: number; open: boolean; onToggle: () => void; controls?: string }) {
  const { total, shown, open, onToggle, controls } = props;
  if (total <= shown && !open) return null;
  return (
    <button type="button" className="show-all" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
      {open ? 'Show fewer' : `Show ${(total - shown).toLocaleString('en-US')} more`}
    </button>
  );
}

/* ------------------------------------------------------------------ */

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="load-error" role="alert">
      <div>
        <p className="load-error-title">This screen could not load</p>
        <p className="load-error-text">{message}</p>
      </div>
      <button type="button" className="btn" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

/** Shown above a screen that has old data and failed to reload. */
export function StaleNote({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <p className="stale-note" role="status">
      <span>Showing the last data HQ had. {message}</span>{' '}
      <button type="button" className="text-btn" onClick={onRetry}>
        Retry
      </button>
    </p>
  );
}

export function Loading({ what }: { what: string }) {
  return (
    <p className="loading" role="status">
      Loading {what}…
    </p>
  );
}

/* ------------------------------------------------------------------ */

export function openCommandBar(): void {
  window.dispatchEvent(new CustomEvent('hq:command-bar'));
}

export function PageHeader(props: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <div className="page-title">
        <h1 className="h1">{props.title}</h1>
        {props.sub && <p className="page-sub">{props.sub}</p>}
      </div>
      <div className="page-tools">
        {props.children}
        <button type="button" className="command-field" aria-label="Search or run a command" onClick={openCommandBar}>
          <IconSearch />
          <span className="command-field-text">Search or run a command</span>
          <kbd className="keycap">⌘K</kbd>
        </button>
      </div>
    </header>
  );
}

/* ------------------------------------------------------------------ */

/** Closes a popover on a click outside it or on Escape. */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [ref, open, close]);
}
