import { useEffect, useLayoutEffect, useRef } from 'react';
import { IS_DEMO } from './api.ts';
import { CommandBar } from './components/CommandBar.tsx';
import { ScreenBoundary } from './components/ScreenBoundary.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TITLES, behindBrief, placeToRestore, useRoute } from './lib/route.ts';
import { load, peek, useStored } from './lib/store.ts';
import { applyAppearance, themeParamSet } from './lib/theme.ts';
import { dismissToast, useToast } from './lib/toast.ts';
import { Brief } from './screens/Brief.tsx';
import { Chats } from './screens/Chats.tsx';
import { Health } from './screens/Health.tsx';
import { Home } from './screens/Home.tsx';
import { MenuBar } from './screens/MenuBar.tsx';
import { Outreach } from './screens/Outreach.tsx';
import { Tasks } from './screens/Tasks.tsx';
import { SetupGate } from './setup/Gate.tsx';

function Toast() {
  const t = useToast();
  if (!t) return <div className="sr-only" role="status" aria-live="polite" />;
  return (
    <div key={t.id} className={t.tone === 'error' ? 'toast is-error' : 'toast'} role={t.tone === 'error' ? 'alert' : 'status'} aria-live="polite">
      <span className="toast-text">{t.text}</span>
      <button type="button" className="text-btn" onClick={dismissToast}>
        Close
      </button>
    </div>
  );
}

/** Keeps the look in step with Settings.appearance, from whichever screen data has it first. */
function useAppearance(menubar: boolean): void {
  const health = useStored('health');
  const badge = useStored('badge');
  const choice = health?.settings.appearance ?? badge?.settings.appearance ?? null;
  useEffect(() => {
    if (!peek(menubar ? 'badge' : 'health')) void load(menubar ? 'badge' : 'health');
  }, [menubar]);
  useEffect(() => {
    if (!choice) return;
    if (IS_DEMO && themeParamSet()) return;
    applyAppearance(choice);
  }, [choice]);
}

export function App() {
  const route = useRoute();
  const main = useRef<HTMLElement>(null);
  useAppearance(route.name === 'menubar');

  // Back from a brief: the screen is where it was left.
  useLayoutEffect(() => {
    const top = placeToRestore();
    if (top > 0 && main.current) main.current.scrollTop = top;
  }, [route.name]);

  useEffect(() => {
    document.title = `HQ · ${TITLES[route.name]}`;
    document.body.classList.toggle('is-menubar', route.name === 'menubar');
  }, [route.name]);

  if (route.name === 'menubar') {
    return (
      <>
        <ScreenBoundary>
          <MenuBar />
        </ScreenBoundary>
        <Toast />
      </>
    );
  }

  let screen;
  switch (route.name) {
    case 'outreach':
      screen = <Outreach />;
      break;
    case 'chats':
      screen = <Chats chatId={route.chatId} />;
      break;
    case 'tasks':
      screen = <Tasks />;
      break;
    case 'health':
      screen = <Health />;
      break;
    case 'brief':
      screen = <Brief key={route.briefId} id={route.briefId ?? ''} />;
      break;
    default:
      screen = <Home />;
  }

  return (
    <>
      <SetupGate>
        <div className="app">
          <Sidebar current={route.name === 'brief' ? behindBrief() : route.name} />
          <main ref={main} className={route.name === 'chats' ? 'main is-chats' : 'main'} key={route.name}>
            <ScreenBoundary>{screen}</ScreenBoundary>
          </main>
          <CommandBar />
        </div>
      </SetupGate>
      <Toast />
    </>
  );
}
