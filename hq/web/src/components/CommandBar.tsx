import { useEffect, useMemo, useRef, useState } from 'react';
import * as actions from '../lib/actions.ts';
import { formButton, newestToSend } from './forms.tsx';
import { isWebLink, joinSite, openBrief, openUrl } from '../lib/mac.ts';
import { go } from '../lib/route.ts';
import { openSetup } from '../setup/store.ts';
import { pauseChoices } from '../lib/autopilot.ts';
import { useChats, useHome } from '../lib/store.ts';
import { useNow } from '../lib/time.ts';
import { IconSearch } from './Icons.tsx';

interface Command {
  id: string;
  label: string;
  group: string;
  run: () => void;
}

function useCommands(): Command[] {
  const home = useHome().data;
  const chats = useChats().data;
  const morning = pauseChoices(useNow(60_000)).find((choice) => choice.mode === 'morning')?.label.replace('Until', 'until') ?? '';
  return useMemo(() => {
    const list: Command[] = [];
    const next = home?.nextUp ?? null;
    if (next && next.join.kind === 'link' && isWebLink(next.join.url)) {
      const url = next.join.url;
      list.push({ id: 'join', label: `Join the call with ${next.person} on ${joinSite(next.join)}`, group: 'Call', run: () => openUrl(url) });
    }
    const ap = home?.engine.autopilot;
    if (ap && ap.controllable && ap.enabled) {
      if (ap.paused && ap.startFirst) {
        list.push({ id: 'first-steps', label: 'Finish the first steps on Home', group: 'Autopilot', run: () => { go('home'); openSetup('checklist'); } });
      } else if (ap.paused) {
        list.push({ id: 'resume', label: 'Resume the autopilot', group: 'Autopilot', run: () => void actions.resume() });
      } else {
        list.push({ id: 'pause-hour', label: 'Pause autopilot for 1 hour', group: 'Autopilot', run: () => void actions.pause('hour') });
      }
    }
    const briefs = new Map<string, string>();
    if (next?.briefId) briefs.set(next.briefId, next.person);
    for (const c of home?.calls ?? []) if (c.briefId && !briefs.has(c.briefId)) briefs.set(c.briefId, c.person);
    for (const [id, person] of briefs) {
      list.push({ id: `brief-${id}`, label: `Open the brief for ${person}`, group: 'Brief', run: () => openBrief(id) });
    }
    list.push({ id: 'go-outreach', label: 'Go to Outreach', group: 'Go to', run: () => go('outreach') });
    // Never the first one: opening the bar and pressing Enter must not send anything to anyone.
    const form = home && newestToSend(home.forms);
    if (form) list.push({ id: 'form', label: formButton(form).label, group: 'Call', run: () => void actions.callClick(form, 'form', true) });
    if (ap && ap.controllable && ap.enabled && !ap.paused) {
      list.push({ id: 'pause-morning', label: `Pause autopilot ${morning}`, group: 'Autopilot', run: () => void actions.pause('morning') });
      list.push({ id: 'pause-open', label: 'Pause autopilot until I resume', group: 'Autopilot', run: () => void actions.pause('open') });
    }
    list.push({
      id: 'note',
      label: 'Send a note to the autopilot',
      group: 'Autopilot',
      run: () => {
        go('outreach');
        window.setTimeout(() => document.getElementById('note')?.focus(), 300);
      },
    });
    for (const c of chats?.chats ?? []) {
      if (c.archived) continue;
      list.push({ id: `chat-${c.id}`, label: `Open chat: ${c.title}`, group: 'Chat', run: () => go('chats', c.id) });
    }
    list.push({ id: 'go-home', label: 'Go to Home', group: 'Go to', run: () => go('home') });
    list.push({ id: 'go-chats', label: 'Go to Chats', group: 'Go to', run: () => go('chats') });
    list.push({ id: 'go-tasks', label: 'Go to Tasks', group: 'Go to', run: () => go('tasks') });
    list.push({ id: 'go-health', label: 'Go to Health', group: 'Go to', run: () => go('health') });
    if (home && home.engine.state === 'stopped') {
      list.push({ id: 'start', label: 'Start the engine', group: 'Health', run: () => void actions.startEngine() });
    }
    list.push({
      id: 'recheck',
      label: 'Check health again',
      group: 'Health',
      run: () => {
        go('health');
        void actions.recheck();
      },
    });
    return list;
  }, [home, chats, morning]);
}

export function CommandBar() {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onEvent = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('hq:command-bar', onEvent);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('hq:command-bar', onEvent);
    };
  }, []);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="dialog cmdbar"
      aria-label="Command bar"
      onClose={() => setOpen(false)}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      {open && <CommandBody close={() => setOpen(false)} />}
    </dialog>
  );
}

function CommandBody({ close }: { close: () => void }) {
  const commands = useCommands();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = commands.filter((c) => words.every((w) => c.label.toLowerCase().includes(w)));
  const results = hits.slice(0, 7);
  const idx = Math.min(active, Math.max(0, results.length - 1));

  const run = (c: Command | undefined) => {
    if (c) {
      close();
      c.run();
    }
  };

  return (
    <div className="cmd">
      <div className="cmd-input-row">
        <IconSearch width={18} height={18} className="cmd-icon" />
        <input
          type="text"
          className="cmd-input"
          aria-label="Command"
          role="combobox"
          aria-expanded="true"
          aria-controls="cmd-results"
          aria-activedescendant={results[idx] ? `cmd-${idx}` : undefined}
          placeholder="Search or run a command"
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive(results.length ? (idx + 1) % results.length : 0);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive(results.length ? (idx - 1 + results.length) % results.length : 0);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(results[idx]);
            }
          }}
        />
        <kbd className="keycap">esc</kbd>
      </div>
      <div className="cmd-results" id="cmd-results" role="listbox" aria-label="Commands">
        {results.map((c, i) => (
          <button
            key={c.id}
            id={`cmd-${i}`}
            type="button"
            role="option"
            aria-selected={i === idx}
            tabIndex={-1}
            className={i === idx ? 'cmd-item is-active' : 'cmd-item'}
            onMouseMove={() => setActive(i)}
            onClick={() => run(c)}
          >
            <span className="cmd-label">{c.label}</span>
            <span className="cmd-group">{c.group}</span>
          </button>
        ))}
        {hits.length === 0 && (
          <div className="cmd-empty">
            No command matches.
          </div>
        )}
      </div>
      <div className="cmd-foot">
        <span>{hits.length === 0 ? 'No match' : hits.length > results.length ? `${results.length} of ${hits.length}, type to narrow` : `${hits.length} ${hits.length === 1 ? 'command' : 'commands'}`}</span>
        <span className="cmd-keys">
          <kbd className="keycap">↑</kbd>
          <kbd className="keycap">↓</kbd> move <kbd className="keycap">↵</kbd> run
        </span>
      </div>
    </div>
  );
}
