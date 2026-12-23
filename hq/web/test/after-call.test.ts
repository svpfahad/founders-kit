import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';
import type { CallForm } from '../../shared/types.ts';

// The rows are drawn as HQ draws them: Vite only reads the files here, and listens on no port.
let vite: ViteDevServer;
let draw: (forms: CallForm[], top?: CallForm) => string;
before(async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  vite = await createServer({ root, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, ws: false, watch: null } });
  const { AfterCall } = (await vite.ssrLoadModule('/src/components/forms.tsx')) as typeof import('../src/components/forms.tsx');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  draw = (forms, top) => renderToStaticMarkup(createElement(AfterCall, { forms, top: top ?? null, now: Date.parse('2027-03-01T13:00:00+03:00') }));
});
after(() => vite.close());

const row: CallForm = {
  no: '05', date: '2027-03-01', who: 'a-b', person: 'Dana Whitfield', organisation: 'Palm Grove Farms', callId: 'c1', start: '2027-03-01T12:00:00+03:00',
  step: 'send', state: 'ready', clicked: null, offers: ['form', 'missed'], newTimes: 'autopilot', portalUrl: '', askedAt: null, line: '',
};
/** Each button of the rows: its words, and the mark by which the keyboard finds it again after a click. */
const marks = (html: string): Array<[string, string]> => [...html.matchAll(/<button[^>]*data-click="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[2] as string, m[1] as string]);

test('each button has a mark of its own, so that the keyboard never goes on from the other one', () => {
  assert.deepEqual(marks(draw([row])), [['Send the form', '05-2027-03-01-form'], ['Didn’t come', '05-2027-03-01-missed']]);
  // "Didn't come" stands on the card at the top: it is not repeated in the row, and the other button does not get its mark.
  assert.deepEqual(marks(draw([row], row)), [['Send the form', '05-2027-03-01-form']]);
});

test('Undo has the mark of the click it takes back', () => {
  for (const clicked of ['form', 'missed'] as const) {
    assert.deepEqual(marks(draw([{ ...row, state: 'asked', clicked, offers: [], askedAt: row.start }])), [['Undo', `05-2027-03-01-${clicked}`]]);
  }
});
