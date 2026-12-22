/* "Needs you": only what the founder has to do personally. Used on Home and Outreach. */
import { useState } from 'react';
import type { NeedAction, NeedItem } from '../../../shared/types.ts';
import * as actions from '../lib/actions.ts';
import { openBrief, openUrl } from '../lib/mac.ts';
import { go, href, type RouteName } from '../lib/route.ts';
import { dayTag, hhmm } from '../lib/time.ts';
import { IconCaution } from './Icons.tsx';
import { Expandable, ShowAll } from './ui.tsx';

const SCREENS: RouteName[] = ['home', 'outreach', 'chats', 'tasks', 'health'];

export function runNeedAction(a: NeedAction): void {
  switch (a.kind) {
    case 'url':
      openUrl(a.target);
      break;
    case 'brief':
      openBrief(a.target);
      break;
    case 'screen':
      if (SCREENS.includes(a.target as RouteName)) go(a.target as RouteName);
      break;
    case 'chat':
      go('chats', a.target);
      break;
    case 'start-engine':
      void actions.startEngine();
      break;
  }
}

/** A need's or update's button. Links to a screen or chat are real links. */
export function ActionButton({ action, className = 'btn btn-sm' }: { action: NeedAction; className?: string }) {
  if (action.kind === 'chat') {
    return (
      <a className={className} href={href('chats', action.target)}>
        {action.label}
      </a>
    );
  }
  if (action.kind === 'screen' && SCREENS.includes(action.target as RouteName)) {
    return (
      <a className={className} href={href(action.target as RouteName)}>
        {action.label}
      </a>
    );
  }
  return (
    <button type="button" className={className} onClick={() => runNeedAction(action)}>
      {action.label}
    </button>
  );
}

function NeedButtons({ need, lead }: { need: NeedItem; lead: boolean }) {
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<boolean>) => {
    setBusy(true);
    const ok = await fn();
    if (!ok) setBusy(false);
  };
  if (need.kind === 'decide' && need.answers.length > 0) {
    return (
      <div className="need-actions">
        {need.answers.map((a) => (
          <button
            key={a.id}
            type="button"
            className={a.id === 'yes' ? 'btn btn-sm btn-primary' : 'btn btn-sm'}
            disabled={busy}
            onClick={() => act(() => actions.answerNeed(need.id, a.id, need.version))}
          >
            {a.label}
          </button>
        ))}
      </div>
    );
  }
  if (!need.action && !need.second && !need.canTick) return null;
  return (
    <div className="need-actions">
      {need.action && <ActionButton action={need.action} className={lead && need.kind === 'engine' ? 'btn btn-sm btn-primary' : 'btn btn-sm'} />}
      {need.second && (
        // One word for the brief everywhere: the hero says "Brief", so rows do too.
        <ActionButton action={need.second.kind === 'brief' ? { ...need.second, label: 'Brief' } : need.second} className="btn btn-sm btn-quiet" />
      )}
      {need.canTick && (
        <button type="button" className="text-btn" aria-label={`Done: ${need.title}`} disabled={busy} onClick={() => act(() => actions.tickNeed(need.id))}>
          Done
        </button>
      )}
    </div>
  );
}

/** A button label this long (a site HQ does not know, named by its whole address) goes under the text, never cut. */
const LONG_LABEL = 28;

/** `lead`: the first row of its list. Only an engine need there gets the one filled button. */
export function NeedRow({ need, now, lead = false }: { need: NeedItem; now: number; lead?: boolean }) {
  const engine = need.kind === 'engine';
  const tag = dayTag(need.due, now);
  const longAction = (need.action?.label.length ?? 0) > LONG_LABEL;
  const cautions = need.cautions ?? [];
  return (
    <li className={`need${engine ? ' is-engine' : ''}${longAction ? ' is-stacked' : ''}`}>
      <div className="time-col">
        {engine ? (
          <span className="time-now">Now</span>
        ) : need.due ? (
          <>
            {tag && <span className="time-day">{tag}</span>}
            <span className="time">{hhmm(need.due)}</span>
          </>
        ) : null}
      </div>
      <div className="need-body">
        {need.kind === 'decide' ? (
          // A question is always shown whole: a Yes is given to every word of it, and one without
          // buttons says in full why it has none.
          <span className="need-text is-open">
            <span className="need-title">{need.title}</span>
            {need.detail && <span className="need-detail">{need.detail}</span>}
          </span>
        ) : (
          <Expandable className="need-text">
            <span className="need-title" data-clamp>
              {need.title}
            </span>
            {need.detail && (
              <span className="need-detail" data-clamp>
                {need.detail}
              </span>
            )}
          </Expandable>
        )}
        {/* HQ's own warnings, always whole and marked as warnings: the detail above may be text from a file, these never are. */}
        {cautions.length > 0 && (
          <div className="need-cautions">
            {cautions.map((c, i) => (
              <p key={i} className="caution">
                <IconCaution />
                <span>{c}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      <NeedButtons need={need} lead={lead} />
    </li>
  );
}

export function NeedsList(props: { needs: NeedItem[]; now: number; id: string; empty: string; limit?: number }) {
  const { needs, now, id, empty, limit = 5 } = props;
  const [all, setAll] = useState(false);
  if (needs.length === 0) return <p className="empty">{empty}</p>;
  const shown = all ? needs : needs.slice(0, limit);
  // The time column is kept only when a row of the whole list has a time, so it does not come and go with "Show all".
  const anyTime = needs.some((n) => n.kind === 'engine' || Boolean(n.due));
  return (
    <>
      <ul className={anyTime ? 'rows' : 'rows no-times'} id={id}>
        {shown.map((n, i) => (
          <NeedRow key={n.id} need={n} now={now} lead={i === 0} />
        ))}
      </ul>
      <ShowAll total={needs.length} shown={limit} open={all} onToggle={() => setAll(!all)} controls={id} />
    </>
  );
}
