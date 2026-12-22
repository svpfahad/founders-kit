/* The five screens, and the settings nobody is asked about. */
import { useState } from 'react';
import type { KitDay, KitLimits } from '../../../../scripts/kit-config.mjs';
import { IconCaution, IconPlus } from '../components/Icons.tsx';
import { num } from '../lib/time.ts';
import { asWords, DEFAULT_FOLDER, DERIVED, studyFrom } from './derive.ts';
import type { StepId } from './fields.ts';
import { limitKeys, presetOf, studyNeeded } from './form.ts';
import { Before, Choice, Group, idOf, LinesField, NumberField, SelectField, SwitchRow, TextField, TextInput, Under, useTools } from './parts.tsx';
import { letter, neverWriteTo, setIn, textAt } from './values.ts';
import { DAY_WORDS, linkedinState, presetInWords, SUBMIT_WORDS, TRANSCRIPT_WORDS, type Channel } from './words.ts';

export const LINKEDIN_FIRST =
  'LinkedIn does not allow automated use: it can warn you or restrict your account, even with small numbers. That risk is yours, and email works without LinkedIn.';
export const WHATSAPP_FIRST = 'WhatsApp does not allow automated messages and can block your number. Leave it off if you need this number.';
export const SUBMIT_FIRST =
  'If the autopilot submits, an entry goes in under your name before you have read it, and you answer for every word. Ask your programme whether it accepts AI-written text.';

/* ------------------------------------------------------------------ */
/* 1. You                                                              */
/* ------------------------------------------------------------------ */

const WORDING: Record<(typeof DERIVED)[number], { label: string; help: string }> = {
  'founder.firstName': { label: 'First name', help: 'The end of a LinkedIn message.' },
  'founder.signature': { label: 'Email signature', help: 'The end of every email.' },
  'founder.studentLine': { label: 'How you introduce yourself', help: 'Completes “I am …” in your messages.' },
  'founder.background': { label: 'Who you are', help: 'Completes “You are …”. Only the autopilot reads it.' },
  'email.subjectMarker': { label: 'Words in every email subject', help: 'So that you can find these emails, and people see what they are about.' },
};
const WORDING_ORDER = ['founder.firstName', 'founder.signature', 'founder.studentLine', 'founder.background', 'email.subjectMarker'] as const;

function Wording() {
  const { form, errors, jump } = useTools();
  const [open, setOpen] = useState(false);
  const show = open || WORDING_ORDER.some((k) => errors[k]);
  return (
    <section className="set-group">
      <div className="section-head">
        <h2 className="h2">Wording</h2>
        {!show && (
          <div className="section-tools">
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                setOpen(true);
                jump(WORDING_ORDER[0]);
              }}
            >
              Change the wording
            </button>
          </div>
        )}
      </div>
      <p className="set-group-sub">
        {show
          ? 'Written from your answers above. A line you change stays as you wrote it. Empty a line and HQ writes it again.'
          : 'Written from your answers above. The autopilot uses these lines word for word.'}
      </p>
      {show ? (
        <div className="set-fields">
          {WORDING_ORDER.map((k) => (
            <TextField key={k} field={k} label={WORDING[k].label} help={WORDING[k].help} />
          ))}
        </div>
      ) : (
        <dl className="sum">
          {WORDING_ORDER.map((k) => (
            <div key={k} className="sum-row">
              <dt>{WORDING[k].label}</dt>
              <dd dir="auto">{textAt(form.values, k) || <span className="set-empty">Comes from your answers above</span>}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function You() {
  const { example, form } = useTools();
  // Settings that were written by hand need no subject, and there is nowhere to read it from.
  const askStudy = studyNeeded(form) || form.study !== '';
  return (
    <>
      <Group>
        <TextField field="founder.fullName" label="Full name" help="The name people see under your emails." placeholder={example.founder.fullName} />
        {askStudy && <TextField field="founder.study" label="What you study" help="Only the subject, for example electrical engineering." placeholder={asWords(studyFrom(example))} />}
        <TextField field="email.gmail" type="email" label="Gmail address" help="Emails go out from here, and answers are read here." placeholder={example.email.gmail} />
        <TextField field="email.university" type="email" label="University email" help="Every email also names this address, so people can see you are a student." placeholder={example.email.university} />
      </Group>
      <Wording />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 2. Your project                                                     */
/* ------------------------------------------------------------------ */

function Project() {
  const { example, form } = useTools();
  const v = example.venture;
  const marker = form.values.email.subjectMarker || example.email.subjectMarker;
  return (
    <>
      <Group title="Your idea" sub="For the portal and for preparing your calls. The autopilot does not pitch it.">
        <TextField field="venture.name" label="Project name" help="A working name is fine, for example Fresh Table." placeholder={v.name} />
        <TextField field="venture.oneLiner" long label="Your project in one line" help="What you are building. For example: an app that helps small restaurants throw away less food." placeholder={v.oneLiner} />
        <TextField
          field="venture.doNotPitchBeforeCall"
          long
          label="What to keep to yourself before a call"
          help="People answer more honestly when they do not know your idea yet. For example: the app and how it works."
          placeholder={v.doNotPitchBeforeCall}
        />
      </Group>
      <Group title="Your research" sub="This is what people are told.">
        <TextField field="venture.researchTopic" long label="What the interviews are about" help="The subject without your idea. For example: how small restaurants decide what to buy each day." placeholder={v.researchTopic} />
        <TextField field="venture.shortTopic" label="The same in two or three words" help={`For email subjects, for example “${marker}: 15 minutes on restaurant buying”.`} placeholder={v.shortTopic} />
        <TextField field="venture.whoCounts" long label="Who is worth talking to" help="For example: anyone who owns, runs or supplies a small restaurant in Saudi Arabia." placeholder={v.whoCounts} />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 3. Who you want to talk to                                          */
/* ------------------------------------------------------------------ */

const MOST_GROUPS = 4;

function People() {
  const { form, example, rules, set, jump } = useTools();
  const groups = form.values.venture.segments;
  const lines = form.values.venture.assumptions;
  const most = Math.min(MOST_GROUPS, rules.items['venture.segments']?.max ?? MOST_GROUPS);
  const sample = (i: number) => example.venture.segments[i % example.venture.segments.length]!;
  const drop = (i: number) => {
    const rest = groups.filter((_, at) => at !== i).map((s, at) => ({ ...s, code: letter(at) }));
    set('venture.segments', rest);
    jump(`venture.segments.${Math.max(0, i - 1)}.label`);
  };
  return (
    <>
      <Group title="Groups of people" sub="Start with two. For example “restaurant owners”, such as cafés, bakeries. A row you leave empty is not used.">
        {groups.map((_, i) => {
          const key = `venture.segments.${i}`;
          const under = `${idOf(`${key}.label`)}-under`;
          return (
            <fieldset key={i} className="set-field set-pair">
              <legend className="sr-only">Group {letter(i)}</legend>
              <span aria-hidden="true" className="set-letter">
                {letter(i)}
              </span>
              <div className="set-pair-part">
                <label className="label" htmlFor={idOf(`${key}.label`)}>
                  Who they are
                </label>
                <TextInput field={`${key}.label`} placeholder={sample(i).label} describedBy={under} />
              </div>
              <div className="set-pair-part">
                <label className="label" htmlFor={idOf(`${key}.examples`)}>
                  Such as
                </label>
                <TextInput field={`${key}.examples`} placeholder={sample(i).examples} describedBy={under} />
              </div>
              {groups.length > 2 && (
                <button type="button" className="text-btn set-remove" aria-label={`Remove group ${letter(i)}`} onClick={() => drop(i)}>
                  Remove
                </button>
              )}
              <Under fields={[`${key}.label`, `${key}.examples`]} />
            </fieldset>
          );
        })}
        {groups.length < most && (
          <button
            type="button"
            className="btn btn-sm set-add"
            onClick={() => {
              set('venture.segments', [...groups, { code: letter(groups.length), label: '', examples: '' }]);
              jump(`venture.segments.${groups.length}.label`);
            }}
          >
            <IconPlus />
            Add a group
          </button>
        )}
      </Group>
      <Group title="When someone says no">
        <TextField
          field="venture.declineAsk"
          long
          label="Who to ask for instead"
          help="The autopilot thanks them and asks whether this person would talk. For example: a colleague who does the buying."
          placeholder={example.venture.declineAsk}
        />
      </Group>
      <Group title="What you want to test" sub="What has to be true for your project to work. For example: Small restaurants throw food away every day because they guess what to buy. One is enough to start.">
        {lines.map((_, i) => (
          <div key={i} className="set-field">
            <label className="label" htmlFor={idOf(`venture.assumptions.${i}`)}>
              Guess {i + 1}
            </label>
            <TextInput field={`venture.assumptions.${i}`} long placeholder={example.venture.assumptions[i % example.venture.assumptions.length]} describedBy={`${idOf(`venture.assumptions.${i}`)}-under`} />
            <Under fields={[`venture.assumptions.${i}`]} />
          </div>
        ))}
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 4. Programme and calls                                              */
/* ------------------------------------------------------------------ */

const HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`).map((t) => ({ value: t, label: t }));
const LENGTHS = [15, 20, 30, 45, 60].map((n) => ({ value: String(n), label: `${n} minutes` }));

function Days() {
  const { form, rules, set } = useTools();
  const days = form.values.calls.days;
  const toggle = (d: KitDay) => set('calls.days', rules.days.filter((x) => (x === d ? !days.includes(d) : days.includes(x))));
  return (
    <fieldset className="set-choice" id={idOf('calls.days')}>
      <legend className="set-label">Days for calls</legend>
      <p className="set-help">The autopilot offers no other day.</p>
      <div className="set-days">
        {rules.days.map((d) => (
          <label key={d} className="q-option">
            <input type="checkbox" checked={days.includes(d)} aria-label={DAY_WORDS[d]} onChange={() => toggle(d)} />
            <span aria-hidden="true">{d}</span>
          </label>
        ))}
      </div>
      <Under fields={['calls.days']} />
    </fieldset>
  );
}

function Programme() {
  const { form, today, errors, set, left } = useTools();
  const minutes = form.values.calls.minutes;
  const date = 'programme.dueDate';
  return (
    <>
      <Group title="Programme">
        <TextField field="programme.name" label="Name of the programme" help="People are told that your research is for this programme." />
        <NumberField field="programme.interviewsNeeded" label="Interviews you need" help="The number your programme asks for." />
        <div className="set-field">
          <label className="set-label" htmlFor={idOf(date)}>
            Due date
          </label>
          <p className="set-help" id={`${idOf(date)}-help`}>
            The day all of them must be in the portal.
          </p>
          <input
            id={idOf(date)}
            type="date"
            className="input set-short"
            min={today}
            value={form.values.programme.dueDate}
            aria-invalid={errors[date] ? true : undefined}
            aria-describedby={`${idOf(date)}-help ${idOf(date)}-under`}
            onChange={(e) => set(date, e.target.value)}
            onBlur={() => left(date)}
          />
          <Under fields={[date]} />
        </div>
        <TextField field="programme.portalUrl" label="Address of the portal" help="Where the interviews are entered. Open it in Chrome and copy the address from the top." placeholder="https://portal.example.com/" />
        <TextField field="programme.confirmationEmail" type="email" label="Where signed confirmation forms go" help="The people you interview are asked to email the signed form here, so check every letter." placeholder="programme@example.com" />
      </Group>
      <Group title="Calls" sub="The autopilot books Google Meet calls by itself, in any free gap in these hours. All times are Riyadh time.">
        <p className="caution set-calendar">
          <IconCaution />
          <span>It sees only the Google Calendar of your Gmail address. Put your lectures and exams in there first.</span>
        </p>
        <Days />
        <div className="set-three">
          <SelectField field="calls.start" label="Not before" options={HOURS} under={false} />
          <SelectField field="calls.end" label="Over by" options={HOURS} under={false} />
          <SelectField field="calls.minutes" label="Length" options={LENGTHS.some((l) => l.value === String(minutes)) ? LENGTHS : [...LENGTHS, { value: String(minutes), label: `${minutes} minutes` }]} onPick={(v) => set('calls.minutes', Number(v))} under={false} />
          <Under fields={['calls.end', 'calls.start', 'calls.minutes']} />
        </div>
      </Group>
      <Group title="Interviews in writing (optional)" sub="Some people would help but never find time for a call. The autopilot can send them a few questions, and they answer by email or on LinkedIn.">
        <ul className="rows">
          <SwitchRow
            id="programme.writtenAnswers"
            label="Offer questions in writing"
            sub="Ask your programme first whether such an interview counts, and what to enter in the portal for it. Off: everybody is asked for a call."
            on={form.values.programme.writtenAnswers}
            onChange={(v) => set('programme.writtenAnswers', v)}
          />
        </ul>
      </Group>
      <Group
        title="A witness (optional)"
        sub="Some people do not want to be recorded. If your programme accepts a witness instead, name one here: the autopilot invites them to such a call. If you leave this empty, you are asked for a name then."
      >
        <TextField field="witness.name" label="Name of the witness" placeholder="Omar Example" />
        <TextField field="witness.email" type="email" label="Email of the witness" placeholder="omar@example.com" />
        <TextField field="witness.org" label="Where the witness is from" help="The person you interview is told this." placeholder="Example Hub" />
      </Group>
      <Group title="Never write to (optional)" sub="Your supervisor, your teachers, friends. The autopilot never writes to them, even if they answer an email you forwarded.">
        <LinesField
          field="neverWriteTo"
          label="Addresses, one on each line"
          help="For everyone at one place, write @ and the domain. The programme’s own address and your witness are always on this list."
          placeholder={'supervisor@example.edu\n@example.org'}
          lines={neverWriteTo(form.values)}
        />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 5. How it runs                                                      */
/* ------------------------------------------------------------------ */

const CHANNEL_SUB: Record<Channel, string> = {
  email: 'Writes and answers from your Gmail address.',
  linkedin: 'Writes from your own LinkedIn account. Read the warning first.',
  whatsapp: 'Two short first messages to people who gave you their number, then you write. Read the warning first.',
  apollo: 'A website with work addresses of people in companies. Leave it off if you have no account there.',
};

function Channels() {
  const { form, mode, set, jump } = useTools();
  const [asking, setAsking] = useState<Channel | null>(null);
  const on = form.values.channels;
  const row = (c: Channel, label: string) => <SwitchRow key={c} id={`channels.${c}`} label={label} sub={CHANNEL_SUB[c]} on={on[c]} onChange={(next) => set(`channels.${c}`, next)} />;
  if (mode === 'edit') {
    return (
      <Group title="Where it writes to people" sub="LinkedIn, email and WhatsApp are switched on and off in Outreach.">
        <ul className="rows">{row('apollo', 'Apollo')}</ul>
      </Group>
    );
  }
  const none = !on.email && !on.linkedin && !on.whatsapp;
  const askFirst = (c: Channel, label: string, text: string) => {
    const back = () => {
      setAsking(null);
      jump(`channels.${c}`);
    };
    return (
      <SwitchRow
        id={`channels.${c}`}
        label={label}
        sub={CHANNEL_SUB[c]}
        on={on[c]}
        onChange={(next) => {
          setAsking(next ? c : null);
          if (!next) set(`channels.${c}`, false);
        }}
      >
        {asking === c && (
          <Before
            text={text}
            no="Leave it off"
            yes={`Turn ${label} on`}
            onNo={back}
            onYes={() => {
              set(`channels.${c}`, true);
              back();
            }}
          />
        )}
      </SwitchRow>
    );
  };
  return (
    <Group title="Where it writes to people" sub="You can switch each one on or off at any time later.">
      <ul className="rows">
        {row('email', 'Email')}
        {askFirst('linkedin', 'LinkedIn', LINKEDIN_FIRST)}
        {askFirst('whatsapp', 'WhatsApp', WHATSAPP_FIRST)}
        {row('apollo', 'Apollo')}
      </ul>
      <div className="set-under">
        {none && (
          <p className="caution">
            <IconCaution />
            <span>Email, LinkedIn and WhatsApp are all off, so nothing will be sent.</span>
          </p>
        )}
      </div>
    </Group>
  );
}

const LIMIT_WORDS: Record<keyof KitLimits, string> = {
  emailsPer24h: 'Emails a day',
  emailsPerRun: 'Emails each time it runs',
  linkedinNewPerDay: 'New people on LinkedIn a day',
  linkedinNewPerRun: 'New people on LinkedIn each time it runs',
  bookingsPer24h: 'Calls booked a day',
};

export function raisedNote(key: keyof KitLimits, value: number, normal: number): string | null {
  if (!(value > normal)) return null;
  if (key === 'emailsPer24h') return `More than the normal ${num(normal)}. Gmail stops an account at about 500 emails a day, and your own emails count too.`;
  if (key === 'linkedinNewPerDay') return `More than the normal ${num(normal)}. The more it sends, the more likely LinkedIn is to warn you or restrict your account.`;
  return `More than the normal ${num(normal)}.`;
}

function Limits() {
  const { form, mode, rules, patch } = useTools();
  const linkedin = linkedinState(form.values, mode);
  const limits = form.values.limits;
  const preset = form.ownLimits ? null : presetOf(limits, rules);
  const pick = (id: string) => {
    const found = rules.limitPresets.find((p) => p.id === id);
    patch(found ? { ownLimits: false, values: setIn(form.values, 'limits', { ...found.limits }) } : { ownLimits: true });
  };
  return (
    <Group title="How much it sends">
      <Choice
        field="limits"
        legend="Sending limits"
        quietLegend
        help="First emails and reminders stop a little below this. Answers and confirmations still go out."
        value={preset ?? 'own'}
        onPick={pick}
        options={[...rules.limitPresets.map((p) => ({ value: p.id, label: p.label, sub: presetInWords(p, linkedin) })), { value: 'own', label: 'My own numbers', sub: 'Lower is always fine.' }]}
      />
      {preset === null && (
        <div className="set-inset">
          {limitKeys.map((k) => (
            <NumberField key={k} field={`limits.${k}`} label={LIMIT_WORDS[k]} help={`${k.startsWith('linkedin') && linkedin !== 'on' ? 'Counts only while LinkedIn is on. ' : ''}Normal is ${num(rules.limitPresets.find((p) => p.id === 'normal')!.limits[k])}. The most HQ allows is ${num(rules.caps[k])}.`} />
          ))}
        </div>
      )}
    </Group>
  );
}

const TIMETABLE_SUB: Record<string, string> = {
  'half-hour': 'Answers people fastest. Uses the most of your Claude plan.',
  hour: 'A good choice if you also use Claude for other work.',
  'two-hours': 'Uses the least of your Claude plan. An answer can take two hours, and in the evening until the next morning.',
};

function Timetable() {
  const { form, rules, set } = useTools();
  const cron = form.values.schedule.cron;
  const known = rules.timetablePresets.some((p) => p.cron === cron);
  return (
    <Group title="How often it runs">
      <Choice
        field="schedule.cron"
        legend="Timetable"
        quietLegend
        help="It runs only while this Mac is awake and the Claude app is open."
        value={cron}
        onPick={(v) => set('schedule.cron', v)}
        options={[...rules.timetablePresets.map((p) => ({ value: p.cron, label: p.label, sub: TIMETABLE_SUB[p.id] })), ...(known ? [] : [{ value: cron, label: 'The timetable you have now', sub: 'It was set outside these screens.' }])]}
      />
    </Group>
  );
}

function AfterCalls() {
  const { form, set, jump } = useTools();
  const [asking, setAsking] = useState(false);
  const { portalSubmit, transcripts } = form.values.afterCall;
  const back = () => {
    setAsking(false);
    jump('afterCall.portalSubmit');
  };
  return (
    <Group title="After each call">
      <Choice
        field="afterCall.portalSubmit"
        legend="Who submits the interview in the portal"
        value={portalSubmit}
        onPick={(v) => {
          if (v === 'autopilot') setAsking(true);
          else {
            setAsking(false);
            set('afterCall.portalSubmit', 'founder');
          }
        }}
        options={[
          { value: 'founder', label: SUBMIT_WORDS.founder, sub: 'The autopilot fills in the entry and stops. You read it and press Submit.' },
          { value: 'autopilot', label: SUBMIT_WORDS.autopilot, sub: 'It fills in the entry and presses Submit. Read the warning first.' },
        ]}
      >
        {asking && (
          <Before
            text={SUBMIT_FIRST}
            no="I submit myself"
            yes="Let the autopilot submit"
            onNo={back}
            onYes={() => {
              set('afterCall.portalSubmit', 'autopilot');
              back();
            }}
          />
        )}
      </Choice>
      <Choice
        field="afterCall.transcripts"
        legend="Where the text of a call comes from"
        value={transcripts}
        onPick={(v) => set('afterCall.transcripts', v)}
        options={[
          { value: 'manual', label: TRANSCRIPT_WORDS.manual, sub: 'You record the call and put its text into the interviews folder. A sound file alone is not enough, and a free Google account cannot record in Meet.' },
          { value: 'wispr-flow', label: TRANSCRIPT_WORDS['wispr-flow'], sub: 'Choose this only if you record with Wispr Flow and it is connected in your Claude app.' },
        ]}
      />
    </Group>
  );
}

function Running() {
  return (
    <>
      <Channels />
      <Limits />
      <Timetable />
      <AfterCalls />
      <Group title="Your files">
        <TextField field="outreachFolder" label="Folder for your lists, notes and call scripts" help="HQ makes this folder if it is not there. “~” is your home folder." placeholder={DEFAULT_FOLDER} />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Not asked                                                           */
/* ------------------------------------------------------------------ */

const EFFORTS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Very high', max: 'Highest' } as const;

function More() {
  const { form, rules, set } = useTools();
  return (
    <>
      <Group title="Programme">
        <TextField field="programme.stageName" label="Stage" help="The part of the programme these interviews belong to." />
      </Group>
      <Group title="Email and calls">
        <ul className="rows">
          <SwitchRow
            id="email.sendFromUniversity"
            label="Also send from the university address"
            sub="Off: everything goes out from Gmail. On: you must also be signed in to Outlook in Chrome."
            on={form.values.email.sendFromUniversity}
            onChange={(v) => set('email.sendFromUniversity', v)}
          />
        </ul>
        <NumberField field="calls.gapMinutes" label="Free time around a call" help="Before and after each call." unit="minutes" />
        <NumberField field="calls.minLeadHours" label="Notice before a call" help="No call is offered sooner than this." unit="hours" />
        <NumberField field="calls.windowDays" label="How far ahead to offer calls" help="Counted from today." unit="days" />
      </Group>
      <Group title="The autopilot">
        <NumberField field="schedule.fullRunEveryHours" label="Time between full runs" help="A full run also looks for new people. The runs between only read and answer." unit="hours" />
        <TextField field="models.autopilot" label="Claude model for the autopilot" help="A bigger model uses up your Claude plan sooner." />
        <TextField field="models.briefs" label="Claude model for call scripts" help="For example opus or sonnet." />
        <SelectField field="models.briefsEffort" label="How long it thinks about a call script" options={rules.efforts.map((e) => ({ value: e, label: EFFORTS[e] }))} />
        <LinesField field="neverRead" label="Folders the autopilot never opens" help="One folder on each line. Empty is fine." lines={form.values.neverRead} />
      </Group>
    </>
  );
}

export function StepFields({ step }: { step: StepId }) {
  switch (step) {
    case 'you':
      return <You />;
    case 'project':
      return <Project />;
    case 'people':
      return <People />;
    case 'programme':
      return <Programme />;
    case 'running':
      return <Running />;
    case 'more':
      return <More />;
    default:
      return null;
  }
}
