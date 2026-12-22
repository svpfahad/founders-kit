/* "Check and save": every setting in plain words, each with a way back to its field. */
import type { ReactNode } from 'react';
import { IconCaution, IconChevron } from '../components/Icons.tsx';
import { plural } from '../lib/time.ts';
import { fieldOf, inOrder, screenOf } from './fields.ts';
import { useTools } from './parts.tsx';
import { neverWriteTo, textAt, toSend } from './values.ts';
import { AFTER_START, channelsInWords, dateInWords, daysInWords, limitsInWords, linkedinState, SUBMIT_WORDS, timetableInWords, TRANSCRIPT_WORDS } from './words.ts';

interface Row {
  label: string;
  /** Where "Change" leads. */
  field: string;
  /** Other fields that this row speaks for. */
  also?: string[];
  value: ReactNode;
}

function Rows({ title, rows, onChange }: { title: string; rows: Row[]; onChange: (field: string) => void }) {
  const { errors, notes } = useTools();
  return (
    <section className="sum-section">
      <h2 className="h2">{title}</h2>
      <dl className="sum">
        {rows.map((r) => {
          // A row speaks for its field, the ones named beside it, and everything below them ("limits" for "limits.emailsPerRun").
          const mine = (f: string) => [r.field, ...(r.also ?? [])].some((k) => f === k || f.startsWith(`${k}.`));
          const wrong = inOrder(Object.keys(errors).filter(mine));
          const note = Object.keys(notes).find(mine);
          return (
            <div key={r.label} className="sum-row">
              <dt>{r.label}</dt>
              <dd>
                <div dir="auto">{r.value === '' ? <span className="set-empty">Empty</span> : r.value}</div>
                {wrong.length > 0 ? (
                  <p className="set-error">{errors[wrong[0]!]}</p>
                ) : note ? (
                  <p className="caution">
                    <IconCaution />
                    <span>{notes[note]}</span>
                  </p>
                ) : null}
              </dd>
              <button type="button" className="text-btn" aria-label={`Change: ${r.label}`} onClick={() => onChange(wrong[0] ?? r.field)}>
                Change
              </button>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

const lines = (list: ReactNode[]) => (
  <ul className="sum-lines">
    {list.map((l, i) => (
      <li key={i} dir="auto">
        {l}
      </li>
    ))}
  </ul>
);

export function Check({ onChange }: { onChange: (field: string) => void }) {
  const { form, rules, errors, mode } = useTools();
  const v = toSend(form.values);
  const t = (field: string): string => textAt(v, field);
  const whole = errors[''];
  const elsewhere = Object.keys(errors).filter((f) => f !== '' && screenOf(f) === 'check');
  const notAsked = Object.keys(errors).some((f) => screenOf(fieldOf(f)) === 'more');

  const you: Row[] = [
    { label: 'Full name', field: 'founder.fullName', value: t('founder.fullName') },
    ...(form.study.trim() ? [{ label: 'What you study', field: 'founder.study', value: form.study.trim() }] : []),
    { label: 'Gmail address', field: 'email.gmail', value: t('email.gmail') },
    { label: 'University email', field: 'email.university', value: t('email.university') },
  ];
  const wording: Row[] = [
    { label: 'First name', field: 'founder.firstName', value: t('founder.firstName') },
    { label: 'Email signature', field: 'founder.signature', value: t('founder.signature') },
    { label: 'How you introduce yourself', field: 'founder.studentLine', value: t('founder.studentLine') },
    { label: 'Who you are', field: 'founder.background', value: t('founder.background') },
    { label: 'Words in every email subject', field: 'email.subjectMarker', value: t('email.subjectMarker') },
  ];
  const idea: Row[] = [
    { label: 'Project name', field: 'venture.name', value: t('venture.name') },
    { label: 'Your project in one line', field: 'venture.oneLiner', value: t('venture.oneLiner') },
    { label: 'Kept to yourself before a call', field: 'venture.doNotPitchBeforeCall', value: t('venture.doNotPitchBeforeCall') },
  ];
  const research: Row[] = [
    { label: 'What the interviews are about', field: 'venture.researchTopic', value: t('venture.researchTopic') },
    { label: 'The same in two or three words', field: 'venture.shortTopic', value: t('venture.shortTopic') },
    { label: 'Who is worth talking to', field: 'venture.whoCounts', value: t('venture.whoCounts') },
  ];
  const people: Row[] = [
    {
      label: 'Groups of people',
      field: 'venture.segments.0.label',
      also: ['venture.segments'],
      value: v.venture.segments.length
        ? lines(
            v.venture.segments.map((s) => (
              <>
                {s.code}: <bdi>{s.label}</bdi>
                {s.examples && (
                  <>
                    , such as <bdi>{s.examples}</bdi>
                  </>
                )}
              </>
            )),
          )
        : '',
    },
    { label: 'When someone says no, ask for', field: 'venture.declineAsk', value: t('venture.declineAsk') },
    { label: 'What you want to test', field: 'venture.assumptions.0', also: ['venture.assumptions'], value: v.venture.assumptions.length ? lines(v.venture.assumptions) : '' },
  ];
  const n = v.programme.interviewsNeeded;
  const programme: Row[] = [
    { label: 'Name of the programme', field: 'programme.name', value: t('programme.name') },
    { label: 'Interviews you need', field: 'programme.interviewsNeeded', value: Number.isFinite(n) && n > 0 ? String(n) : '' },
    { label: 'Due date', field: 'programme.dueDate', value: dateInWords(v.programme.dueDate) },
    { label: 'Address of the portal', field: 'programme.portalUrl', value: t('programme.portalUrl') },
    { label: 'Signed forms go to', field: 'programme.confirmationEmail', value: t('programme.confirmationEmail') },
    { label: 'Days for calls', field: 'calls.days', value: daysInWords(v.calls.days) },
    { label: 'Hours for calls', field: 'calls.start', also: ['calls.end', 'calls.minutes'], value: `${v.calls.start} to ${v.calls.end}, Riyadh time. ${v.calls.minutes} minutes each.` },
    {
      label: 'Witness',
      field: 'witness.name',
      also: ['witness.email', 'witness.org'],
      value: v.witness.name || v.witness.email ? <><bdi>{v.witness.name}</bdi>{v.witness.org && <>, <bdi>{v.witness.org}</bdi></>} {v.witness.email && <bdi>({v.witness.email})</bdi>}</> : 'Nobody yet. You are asked when one is needed.',
    },
  ];
  const closed = neverWriteTo(v);
  programme.push({ label: 'Interviews in writing', field: 'programme.writtenAnswers', value: v.programme.writtenAnswers ? 'Offered to people who can’t do a call' : 'Off: everybody is asked for a call' });
  programme.push({ label: 'Never write to', field: 'neverWriteTo', value: closed.length ? lines(closed) : 'Nobody added. The programme and your witness are always on this list.' });
  const running: Row[] = [
    ...(mode === 'edit'
      ? [{ label: 'Apollo', field: 'channels.apollo', value: v.channels.apollo ? 'On' : 'Off' }]
      : [{ label: 'Where it writes', field: 'channels.email', also: ['channels'], value: channelsInWords(v.channels) }]),
    { label: 'Sending limits', field: 'limits', value: limitsInWords(v, rules, linkedinState(v, mode)) },
    { label: 'Timetable', field: 'schedule.cron', value: timetableInWords(v, rules) },
    { label: 'After each call', field: 'afterCall.portalSubmit', also: ['afterCall.transcripts'], value: lines([`Portal: ${SUBMIT_WORDS[v.afterCall.portalSubmit]}`, `Text of the call: ${TRANSCRIPT_WORDS[v.afterCall.transcripts]}`]) },
    { label: 'Folder for your files', field: 'outreachFolder', value: <span className="mono">{v.outreachFolder}</span> },
  ];
  const more: Row[][] = [
    [
      { label: 'Stage', field: 'programme.stageName', value: t('programme.stageName') },
    ],
    [
      { label: 'Emails are sent from', field: 'email.sendFromUniversity', value: v.email.sendFromUniversity ? 'Gmail and the university address' : 'Gmail only' },
      { label: 'Free time around a call', field: 'calls.gapMinutes', value: plural(v.calls.gapMinutes, 'minute', 'minutes') },
      { label: 'Notice before a call', field: 'calls.minLeadHours', value: plural(v.calls.minLeadHours, 'hour', 'hours') },
      { label: 'Calls are offered', field: 'calls.windowDays', value: `Up to ${plural(v.calls.windowDays, 'day', 'days')} ahead` },
    ],
    [
      { label: 'Time between full runs', field: 'schedule.fullRunEveryHours', value: plural(v.schedule.fullRunEveryHours, 'hour', 'hours') },
      { label: 'Model for the autopilot', field: 'models.autopilot', value: t('models.autopilot') },
      { label: 'Model for call scripts', field: 'models.briefs', also: ['models.briefsEffort'], value: `${v.models.briefs}, thinking: ${v.models.briefsEffort}` },
      { label: 'Folders it never opens', field: 'neverRead', value: v.neverRead.length ? lines(v.neverRead.map((f) => <span className="mono">{f}</span>)) : 'None' },
    ],
  ];

  return (
    <>
      {(whole || elsewhere.length > 0) && (
        <p role="alert" className="set-alert">
          {[whole, ...elsewhere.map((f) => errors[f])].filter(Boolean).join(' ')}
        </p>
      )}
      {mode === 'first' && <p className="set-alert is-quiet">After you press “Start sending”, {AFTER_START}</p>}
      <Rows title="You" rows={you} onChange={onChange} />
      <Rows title="Wording" rows={wording} onChange={onChange} />
      <Rows title="Your idea" rows={idea} onChange={onChange} />
      <Rows title="Your research" rows={research} onChange={onChange} />
      <Rows title="Who you want to talk to" rows={people} onChange={onChange} />
      <Rows title="Programme and calls" rows={programme} onChange={onChange} />
      <Rows title="How it runs" rows={running} onChange={onChange} />
      <details className="disclosure sum-section" open={notAsked || undefined}>
        <summary>
          <h2 className="h2">Settings you were not asked about</h2>
          <IconChevron className="chev" />
        </summary>
        <p className="set-group-sub">They suit most people. You can leave them as they are.</p>
        <Rows title="Programme" rows={more[0]!} onChange={onChange} />
        <Rows title="Email and calls" rows={more[1]!} onChange={onChange} />
        <Rows title="The autopilot" rows={more[2]!} onChange={onChange} />
      </details>
    </>
  );
}
