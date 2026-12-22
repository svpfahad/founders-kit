/* The fields of the setup screens. Each has a label, one line of help, and a place under it where a
   problem can appear without moving anything. */
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import type { KitConfig, KitRules } from '../../../../scripts/kit-config.mjs';
import { IconCaution } from '../components/Icons.tsx';
import { Switch } from '../components/ui.tsx';
import { lengthOf, maxOf } from './checks.ts';
import type { Form, Mode } from './form.ts';
import { getIn, textAt, tidy, wholeNumber } from './values.ts';

export interface FormTools {
  form: Form;
  mode: Mode;
  rules: KitRules;
  example: KitConfig;
  /** The settings as they are saved now. */
  saved: KitConfig;
  /** "YYYY-MM-DD" */
  today: string;
  errors: Record<string, string>;
  /** Worth a second look, by field. */
  notes: Record<string, string>;
  set: (field: string, value: unknown) => void;
  /** The person left the field: now it may be called wrong. */
  left: (field: string) => void;
  patch: (part: Partial<Form>) => void;
  /** Puts the keyboard on a field once what changed is drawn. */
  jump: (field: string) => void;
}

const Tools = createContext<FormTools | null>(null);
export const ToolsProvider = Tools.Provider;
export function useTools(): FormTools {
  const t = useContext(Tools);
  if (!t) throw new Error('A setup field outside the setup screens.');
  return t;
}

export const idOf = (field: string): string => `set-${field.replaceAll('.', '-')}`;

/** Puts the keyboard on a field, or on the first control of a group. */
export function focusField(field: string): boolean {
  const el = document.getElementById(idOf(field));
  if (!el) return false;
  const target = el.matches('input, textarea, select, button') ? el : el.querySelector<HTMLElement>('input:checked, input, button');
  (target ?? el).focus({ preventScroll: true });
  (el.closest('.set-field') ?? el).scrollIntoView({ block: 'center' });
  return true;
}

/* ------------------------------------------------------------------ */

/** Under a field: the problem, else a word of caution, else how far over the limit the text is. */
export function Under({ fields, quiet }: { fields: string[]; quiet?: string }) {
  const { errors, notes } = useTools();
  const wrong = fields.filter((f) => errors[f]);
  const note = fields.map((f) => notes[f]).find(Boolean);
  return (
    <div className="set-under" id={`${idOf(fields[0]!)}-under`} aria-live="polite">
      {wrong.length > 0 ? (
        <p className="set-error">{[...new Set(wrong.map((f) => errors[f]))].join(' ')}</p>
      ) : note ? (
        <p className="caution">
          <IconCaution />
          <span>{note}</span>
        </p>
      ) : quiet ? (
        <p className="set-over">{quiet}</p>
      ) : null}
    </div>
  );
}

const useOver = (field: string): string => {
  const { rules, form } = useTools();
  const max = maxOf(rules, field);
  const over = max === null ? 0 : lengthOf(field === 'founder.study' ? form.study : textAt(form.values, field)) - max;
  return over > 0 ? `${over} ${over === 1 ? 'character' : 'characters'} too long.` : '';
};

/** The bare input, for a field with its own layout. A long one grows, and takes no line breaks. */
export function TextInput(props: { field: string; long?: boolean; type?: 'text' | 'email'; placeholder?: string; label?: string; describedBy?: string; name?: string }) {
  const { field, long, type = 'text', placeholder, label, describedBy, name } = props;
  const { form, errors, set, left } = useTools();
  const value = field === 'founder.study' ? form.study : textAt(form.values, field);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [value]);
  const common = {
    id: idOf(field),
    name,
    value,
    placeholder,
    dir: 'auto' as const,
    'aria-label': label,
    'aria-invalid': errors[field] ? true : undefined,
    'aria-describedby': describedBy ?? `${idOf(field)}-help ${idOf(field)}-under`,
    onBlur: () => left(field),
  };
  if (long) {
    return (
      <textarea
        {...common}
        ref={area}
        rows={2}
        className="textarea set-long"
        onChange={(e) => set(field, tidy(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault();
        }}
      />
    );
  }
  return (
    <input
      {...common}
      type={type === 'email' ? 'email' : 'text'}
      autoCapitalize={type === 'email' ? 'none' : undefined}
      spellCheck={type === 'email' ? false : undefined}
      autoComplete="off"
      className="input"
      onChange={(e) => set(field, tidy(e.target.value))}
    />
  );
}

export function TextField(props: { field: string; label: string; help?: ReactNode; placeholder?: string; long?: boolean; type?: 'text' | 'email'; optional?: boolean }) {
  const { field, label, help, placeholder, long, type, optional } = props;
  const over = useOver(field);
  return (
    <div className="set-field">
      <label className="set-label" htmlFor={idOf(field)}>
        {label}
        {optional && <span className="set-optional"> (optional)</span>}
      </label>
      {help && (
        <p className="set-help" id={`${idOf(field)}-help`}>
          {help}
        </p>
      )}
      <TextInput field={field} long={long} type={type} placeholder={placeholder} />
      <Under fields={[field]} quiet={over} />
    </div>
  );
}

/** A list, one entry on each line. */
export function LinesField({ field, label, help, placeholder, lines }: { field: string; label: string; help: ReactNode; placeholder?: string; lines: readonly string[] }) {
  const { set, left, errors } = useTools();
  return (
    <div className="set-field">
      <label className="set-label" htmlFor={idOf(field)}>
        {label}
      </label>
      <p className="set-help" id={`${idOf(field)}-help`}>
        {help}
      </p>
      <textarea
        id={idOf(field)}
        className="textarea"
        rows={3}
        dir="auto"
        spellCheck={false}
        autoCapitalize="none"
        placeholder={placeholder}
        value={lines.join('\n')}
        aria-invalid={errors[field] ? true : undefined}
        aria-describedby={`${idOf(field)}-help ${idOf(field)}-under`}
        onChange={(e) => set(field, e.target.value === '' ? [] : e.target.value.split(/\r?\n/))}
        onBlur={() => left(field)}
      />
      <Under fields={[field]} />
    </div>
  );
}

/** A whole number with its label beside it. A 0 where no 0 is possible is a number not typed yet: the box is empty. */
export function NumberField({ field, label, help, unit }: { field: string; label: string; help?: ReactNode; unit?: string }) {
  const { form, rules, errors, set, left } = useTools();
  const n = getIn(form.values, field);
  const typed = typeof n === 'number' && Number.isFinite(n) && (n !== 0 || (rules.numbers[field]?.min ?? 0) <= 0);
  return (
    <div className="set-field">
      <div className="set-number">
        <div>
          <label className="set-label" htmlFor={idOf(field)}>
            {label}
          </label>
          {help && (
            <p className="set-help" id={`${idOf(field)}-help`}>
              {help}
            </p>
          )}
        </div>
        <span className="set-number-box">
          <input
            id={idOf(field)}
            className="input"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={typed ? String(n) : ''}
            aria-invalid={errors[field] ? true : undefined}
            aria-describedby={`${idOf(field)}-help ${idOf(field)}-under`}
            onChange={(e) => set(field, wholeNumber(e.target.value))}
            onBlur={() => left(field)}
          />
          {unit && <span className="set-unit">{unit}</span>}
        </span>
      </div>
      <Under fields={[field]} />
    </div>
  );
}

export function SelectField(props: { field: string; label: string; help?: ReactNode; options: Array<{ value: string; label: string }>; onPick?: (value: string) => void; under?: boolean }) {
  const { field, label, help, options, onPick, under = true } = props;
  const { form, errors, set, left } = useTools();
  const value = String(getIn(form.values, field) ?? '');
  // A saved value that is not in the list stays, and can be kept.
  const all = options.some((o) => o.value === value) || value === '' ? options : [...options, { value, label: value }];
  return (
    <div className="set-field">
      <label className="set-label" htmlFor={idOf(field)}>
        {label}
      </label>
      {help && (
        <p className="set-help" id={`${idOf(field)}-help`}>
          {help}
        </p>
      )}
      <select
        id={idOf(field)}
        className="select"
        value={value}
        aria-invalid={errors[field] ? true : undefined}
        aria-describedby={`${idOf(field)}-help ${idOf(field)}-under`}
        onChange={(e) => (onPick ? onPick(e.target.value) : set(field, e.target.value))}
        onBlur={() => left(field)}
      >
        {all.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {under && <Under fields={[field]} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */

export interface Option {
  value: string;
  label: string;
  sub?: ReactNode;
}

/** One of a few, each with a line that says what it means. */
export function Choice(props: { field: string; legend: string; /** The heading above already says it. */ quietLegend?: boolean; help?: ReactNode; options: Option[]; value: string; onPick: (value: string) => void; children?: ReactNode }) {
  const { field, legend, quietLegend, help, options, value, onPick, children } = props;
  return (
    <fieldset className="set-choice" id={idOf(field)}>
      <legend className={quietLegend ? 'sr-only' : 'set-label'}>{legend}</legend>
      {help && <p className="set-help">{help}</p>}
      <div className="q-options">
        {options.map((o) => (
          <label key={o.value} className="q-option">
            <input type="radio" name={idOf(field)} checked={value === o.value} onChange={() => onPick(o.value)} />
            <span className="q-option-text">
              <span className="q-option-label">{o.label}</span>
              {o.sub && <span className="q-option-sub">{o.sub}</span>}
            </span>
          </label>
        ))}
      </div>
      {children}
      <Under fields={[field]} />
    </fieldset>
  );
}

/** Said before a choice takes effect. The keyboard goes to the text, so that it is read out first. */
export function Before(props: { text: string; yes: string; no: string; onYes: () => void; onNo: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div
      ref={box}
      className="set-before"
      role="group"
      aria-label="Read this first"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') props.onNo();
      }}
    >
      <p className="set-before-text">{props.text}</p>
      <div className="btn-row">
        <button type="button" className="btn btn-sm" onClick={props.onNo}>
          {props.no}
        </button>
        <button type="button" className="btn btn-sm" onClick={props.onYes}>
          {props.yes}
        </button>
      </div>
    </div>
  );
}

export function SwitchRow({ id, label, sub, on, onChange, children }: { id: string; label: string; sub: ReactNode; on: boolean; onChange: (on: boolean) => void; children?: ReactNode }) {
  return (
    <li id={idOf(id)}>
      <div className="setting-row">
        <span className="setting-label">
          {label}
          <span className="setting-sub">{sub}</span>
        </span>
        <Switch on={on} label={label} onChange={onChange} />
      </div>
      {children}
    </li>
  );
}

/** A group of fields with a heading. */
export function Group({ title, sub, children }: { title?: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <section className="set-group">
      {title && <h2 className="h2">{title}</h2>}
      {sub && <p className="set-group-sub">{sub}</p>}
      <div className="set-fields">{children}</div>
    </section>
  );
}
