import type { ReactNode } from 'react';
import type { EngineSummary } from '../../../shared/types.ts';
import * as actions from '../lib/actions.ts';
import { href, type RouteName } from '../lib/route.ts';
import { useChats, useHome } from '../lib/store.ts';
import { num, useNow } from '../lib/time.ts';
import { autopilotNote } from './autopilot.tsx';
import { IconChats, IconHealth, IconHome, IconOutreach, IconTasks } from './Icons.tsx';

const LINKS: Array<{ name: RouteName; label: string; icon: ReactNode }> = [
  { name: 'home', label: 'Home', icon: <IconHome /> },
  { name: 'outreach', label: 'Outreach', icon: <IconOutreach /> },
  { name: 'chats', label: 'Chats', icon: <IconChats /> },
  { name: 'tasks', label: 'Tasks', icon: <IconTasks /> },
  { name: 'health', label: 'Health', icon: <IconHealth /> },
];

function EngineLine({ engine }: { engine: EngineSummary | null }) {
  if (!engine) return <p className="side-line">Engine state not read yet</p>;
  if (engine.state === 'stopped') {
    return (
      <p className="side-line is-red">
        <span aria-hidden="true" className="state-dot is-red" />
        Engine stopped ·{' '}
        <button type="button" className="side-fix" onClick={() => void actions.startEngine()}>
          Start
        </button>
      </p>
    );
  }
  if (engine.state === 'late') {
    return (
      <p className="side-line is-red">
        <span aria-hidden="true" className="state-dot is-red" />
        Autopilot late ·{' '}
        <a className="side-fix" href={href('health')}>
          See why
        </a>
      </p>
    );
  }
  return (
    <p className="side-line">
      <span aria-hidden="true" className="state-dot is-on" />
      Engine running
    </p>
  );
}

export function Sidebar({ current }: { current: RouteName }) {
  const home = useHome();
  const chats = useChats();
  const now = useNow();
  // The total, the next call included: the same number as the menu bar.
  const needs = home.data ? home.data.needs.filter((n) => n.attention).length : 0;
  const waiting = chats.data ? chats.data.chats.filter((c) => c.state === 'waiting').length : 0;
  const engine = home.data?.engine ?? null;
  const ap = engine?.autopilot ?? null;

  return (
    <nav aria-label="Screens" className="sidebar">
      <div className="brand">HQ</div>
      <ul className="nav">
        {LINKS.map((l) => {
          const active = l.name === current;
          let badge: ReactNode = null;
          let extra = '';
          if (l.name === 'home' && needs > 0) {
            badge = <span className="count-badge">{num(needs)}</span>;
            extra = `, ${num(needs)} need you`;
          } else if (l.name === 'chats' && waiting > 0) {
            badge = <span className="count">{num(waiting)}</span>;
            extra = `, ${num(waiting)} waiting for you`;
          }
          return (
            <li key={l.name}>
              <a
                className={active ? 'nav-item is-active' : 'nav-item'}
                href={href(l.name)}
                aria-current={active ? 'page' : undefined}
                aria-label={extra ? `${l.label}${extra}` : undefined}
              >
                {l.icon}
                <span className="nav-label">{l.label}</span>
                {badge}
              </a>
            </li>
          );
        })}
      </ul>
      <div className="side-foot">
        <EngineLine engine={engine} />
        {ap && (
          <p className="side-line is-quiet">
            Autopilot · {autopilotNote(ap, now)}
          </p>
        )}
      </div>
    </nav>
  );
}
