/** The look: light, dark, or as the Mac is set. public/theme.js applies the saved choice before the first paint. */
import type { AppearanceChoice } from '../../../shared/types.ts';

const KEY = 'hq-appearance';

/** Sets html[data-theme] and remembers the choice for the next launch. */
export function applyAppearance(value: AppearanceChoice): void {
  const root = document.documentElement;
  if (value === 'auto') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', value);
  try {
    window.localStorage.setItem(KEY, value);
  } catch {
    /* the look still applies for this window */
  }
}

/** Demo only: ?theme=light|dark shows that look without saving it. */
export function applyThemeParam(): void {
  const v = new URLSearchParams(window.location.search).get('theme');
  if (v === 'light' || v === 'dark') document.documentElement.setAttribute('data-theme', v);
  else if (v === 'auto') document.documentElement.removeAttribute('data-theme');
}

export function themeParamSet(): boolean {
  return new URLSearchParams(window.location.search).has('theme');
}
