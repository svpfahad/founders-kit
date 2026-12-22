/* Updates: news, nothing to do. Read it or skip it. Used on Home and Outreach. */
import { useState, type ReactNode } from 'react';
import type { UpdateItem, UpdateKind } from '../../../shared/types.ts';
import * as actions from '../lib/actions.ts';
import { dayName, hhmm, num } from '../lib/time.ts';
import { IconBooked, IconBrief, IconCaution, IconChanged, IconDot, IconReply, IconSent } from './Icons.tsx';
import { ActionButton } from './needs.tsx';
import { SectionHead, ShowAll } from './ui.tsx';

const GLYPH: Record<UpdateKind, ReactNode> = {
  reply: <IconReply />,
  booked: <IconBooked />,
  changed: <IconChanged />,
  brief: <IconBrief />,
  sent: <IconSent />,
  problem: <IconCaution />,
  info: <IconDot />,
};

const KIND_WORD: Record<UpdateKind, string> = {
  reply: 'Reply',
  booked: 'Booked',
  changed: 'Changed',
  brief: 'Brief',
  sent: 'Sent',
  problem: 'Problem',
  info: 'Note',
};

function UpdateRow({ u }: { u: UpdateItem }) {
  const [open, setOpen] = useState(false);
  const more = Boolean(u.detail || u.action);
  const line = (
    <>
      <span className="time-col">
        <span className="time">{hhmm(u.at)}</span>
      </span>
      <span className={`glyph is-${u.kind}`} title={KIND_WORD[u.kind]}>
        {GLYPH[u.kind]}
        <span className="sr-only">{KIND_WORD[u.kind]}:</span>
      </span>
      <span className="update-line">
        {u.person && <span className="update-person">{u.person}</span>}
        <span className="update-title">{u.title}</span>
      </span>
      <span className="unread-slot">{u.unread && <span className="unread-dot" title="New" />}</span>
      {u.unread && <span className="sr-only">, new</span>}
    </>
  );
  return (
    <li className={open ? 'update is-open' : 'update'}>
      {more ? (
        <button type="button" className="update-row" aria-expanded={open} onClick={() => setOpen(!open)}>
          {line}
        </button>
      ) : (
        <div className="update-row">{line}</div>
      )}
      {open && (
        <div className="update-more">
          {u.detail && <p className="update-detail">{u.detail}</p>}
          {u.action && <ActionButton action={u.action} />}
        </div>
      )}
    </li>
  );
}

export function Updates(props: { updates: UpdateItem[]; fresh: number; now: number; id: string; limit?: number }) {
  const { updates, fresh, now, id, limit = 8 } = props;
  const [all, setAll] = useState(false);
  // Newest first as the server sends them; an update without a time goes to the end.
  const sorted = [...updates].sort((a, b) => Number(!dayName(a.at, now)) - Number(!dayName(b.at, now)));
  const shown = all ? sorted : sorted.slice(0, limit);
  const groups: Array<{ day: string; items: UpdateItem[] }> = [];
  for (const u of shown) {
    const day = dayName(u.at, now) || 'No date';
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(u);
    else groups.push({ day, items: [u] });
  }
  return (
    <section aria-labelledby={`${id}-h`} className="section">
      <SectionHead id={`${id}-h`} title="Updates" count={fresh > 0 ? `${num(fresh)} new` : ''}>
        {fresh > 0 && (
          <button type="button" className="text-btn" onClick={() => void actions.seeUpdates()}>
            Mark all read
          </button>
        )}
      </SectionHead>
      {updates.length === 0 ? (
        <p className="empty">No news yet.</p>
      ) : (
        <div id={id}>
          {groups.map((g) => (
            <div key={g.day} className="day-group">
              <h3 className="day-label">{g.day}</h3>
              <ul className="rows">
                {g.items.map((u) => (
                  <UpdateRow key={u.id} u={u} />
                ))}
              </ul>
            </div>
          ))}
          <ShowAll total={updates.length} shown={limit} open={all} onToggle={() => setAll(!all)} controls={id} />
        </div>
      )}
    </section>
  );
}
