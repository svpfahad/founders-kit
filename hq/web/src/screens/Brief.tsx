/* One brief, inside HQ: a Back button that is always on screen, and its web page (or its PDF) under it. Esc goes back too. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { IS_DEMO, briefUrl, checkBrief, errorMessage } from '../api.ts';
import { JoinButton } from '../components/calls.tsx';
import { IconBack } from '../components/Icons.tsx';
import { LoadError } from '../components/ui.tsx';
import { briefHash, keepPlace, keyIn, placeIn, type Place } from '../lib/brief.ts';
import { TITLES, behindBrief, closeBrief } from '../lib/route.ts';
import { useHome, useOutreach } from '../lib/store.ts';
import { countdown, dayTag, hhmm, useNow } from '../lib/time.ts';

export function Brief({ id }: { id: string }) {
  const home = useHome().data;
  const outreach = useOutreach().data;
  const now = useNow(15_000);
  const [problem, setProblem] = useState<string | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  // Read once: another address would load the page again.
  const [address] = useState(() => briefUrl(id) + briefHash(id, Date.now()));
  const call = [home?.nextUp, ...(home?.calls ?? []), ...(outreach?.calls ?? [])].find((c) => c?.briefId === id) ?? null;

  const check = useCallback(() => {
    setProblem(null);
    checkBrief(id).catch((e: unknown) => setProblem(errorMessage(e)));
  }, [id]);
  useEffect(check, [check]);

  useEffect(() => {
    back.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      // An open dialog, such as the command bar, takes Esc for itself.
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      closeBrief();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The space bar means Next, so the web page has the keyboard: when it opens, after a dialog,
  // and when the founder comes back from Meet. A PDF never writes, and keeps the focus on the Back button.
  useEffect(() => {
    let place: Place | null = null;
    const giveKeys = () => {
      if (place && !document.querySelector('dialog[open]')) frame.current?.focus({ preventScroll: true });
    };
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const key = keyIn(e.data);
      if (key) {
        // Under an open dialog the page has no keyboard, so it has no key to pass on.
        if (!document.querySelector('dialog[open]')) window.dispatchEvent(new KeyboardEvent('keydown', key));
        return;
      }
      const next = placeIn(e.data);
      if (!next) return;
      const opened = !place;
      place = next;
      keepPlace(id, place, Date.now());
      if (opened) giveKeys();
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('focus', giveKeys);
    document.addEventListener('close', giveKeys, true);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('focus', giveKeys);
      document.removeEventListener('close', giveKeys, true);
      if (place) keepPlace(id, place, Date.now());
    };
  }, [id]);

  const day = call?.start ? dayTag(call.start, now) || 'Today' : '';
  const when = call?.start ? `${day} ${hhmm(call.start)}` : '';
  const left = call && call.status === 'upcoming' ? countdown(call.start, call.end, now) : '';
  const title = call ? `Brief for ${call.person}` : 'Brief';
  return (
    <div className="page is-brief">
      <header className="brief-head">
        <button ref={back} type="button" className="btn" onClick={closeBrief}>
          <IconBack />
          Back to {TITLES[behindBrief()]}
        </button>
        <div className="brief-title">
          <h1 className="h2">{title}</h1>
          {call && <p className="brief-sub">{[call.organisation, when, left].filter(Boolean).join(' · ')}</p>}
        </div>
        {call?.status === 'upcoming' && <JoinButton call={call} />}
      </header>
      {problem ? (
        <LoadError message={problem} onRetry={check} />
      ) : IS_DEMO ? (
        <p className="brief-frame is-demo">Demo: the brief is shown here.</p>
      ) : (
        <iframe ref={frame} className="brief-frame" title={title} src={address} />
      )}
    </div>
  );
}
