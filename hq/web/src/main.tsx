import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './tokens.css';
import './base.css';
import './screens.css';
import './setup/setup.css';
import { App } from './App.tsx';
import { IS_DEMO } from './api.ts';
import { applyThemeParam } from './lib/theme.ts';

if (IS_DEMO) applyThemeParam();

if (!window.location.hash) {
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/home`);
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
