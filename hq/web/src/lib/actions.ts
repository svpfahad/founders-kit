/** Change requests. Each one puts the fresh data it got back and reloads what else it touched. */
import type { AppearanceChoice, CallClick, CallForm, ChannelId, ChatDetail, ChatMode, EffortChoice, ModelChoice, NewChatRequest, PauseMode, Settings } from '../../../shared/types.ts';
import * as api from '../api.ts';
import { sendAppearance } from './mac.ts';
import { peek, put, refresh } from './store.ts';
import { applyAppearance } from './theme.ts';
import { hhmm } from './time.ts';
import { attempt, toast } from './toast.ts';

/** Takes a need off Home and Outreach at once, before the server answers. */
function hideNeed(id: string): void {
  const home = peek('home');
  if (home) put('home', { ...home, needs: home.needs.filter((n) => n.id !== id) });
  const out = peek('outreach');
  if (out) put('outreach', { ...out, asks: out.asks.filter((n) => n.id !== id) });
}

export async function tickNeed(id: string): Promise<boolean> {
  hideNeed(id);
  const home = await attempt('Marking it done', () => api.tickNeed(id));
  if (!home) {
    refresh('home', 'outreach');
    return false;
  }
  put('home', home);
  refresh('outreach', 'badge');
  return true;
}

/**
 * Answers a 'decide' need. The row goes at once; the autopilot acts at its next run.
 * `version` is the wording that was on screen: when the question changed meanwhile, the server
 * refuses the answer and the row comes back with the new words.
 */
export async function answerNeed(id: string, answer: 'yes' | 'no', version: string): Promise<boolean> {
  const next = peek('home')?.engine.autopilot.nextRunAt ?? peek('outreach')?.autopilot.nextRunAt ?? null;
  hideNeed(id);
  const home = await attempt('Sending your answer', () => api.answerNeed(id, answer, version));
  if (!home) {
    refresh('home', 'outreach');
    return false;
  }
  put('home', home);
  refresh('outreach', 'badge');
  toast(next ? `Sent to the autopilot. It acts at its next run, ${hhmm(next)}.` : 'Sent to the autopilot. It acts at its next run.');
  return true;
}

/** "Send the form", "Prepare the entry" or "Didn't come" for a call, or Undo while the autopilot has not read it. The row says the rest. */
export async function callClick(form: CallForm, kind: CallClick, send: boolean): Promise<boolean> {
  const what = !send ? 'Undo' : kind === 'missed' ? 'Telling the autopilot' : form.step === 'prepare' ? 'Asking for the entry' : 'Sending the form';
  const home = await attempt(what, () => api.callClick(form, kind, send));
  if (!home) {
    refresh('home', 'badge');
    return false;
  }
  put('home', home);
  // Outreach lists the booked calls, with the ones nobody came to.
  refresh('outreach', 'badge');
  return true;
}

/** Marks every update as read, on Home and Outreach. */
export async function seeUpdates(): Promise<void> {
  const clear = <T extends { updates: { unread: boolean }[]; updatesNew: number }>(d: T): T => ({
    ...d,
    updates: d.updates.map((u) => ({ ...u, unread: false })),
    updatesNew: 0,
  });
  const home = peek('home');
  if (home) put('home', clear(home));
  const out = peek('outreach');
  if (out) put('outreach', clear(out));
  const fresh = await attempt('Marking updates as read', () => api.seeUpdates());
  if (fresh) put('home', fresh);
  refresh('outreach', 'badge');
}

/** Light, dark or as the Mac is set: applied here at once, saved, and passed to the Mac app. */
export async function setAppearance(value: AppearanceChoice): Promise<void> {
  applyAppearance(value);
  sendAppearance(value);
  await saveSettings({ appearance: value });
}

export async function pause(mode: PauseMode): Promise<boolean> {
  const o = await attempt('Pausing the autopilot', () => api.pauseAutopilot(mode));
  if (!o) return false;
  put('outreach', o);
  refresh('home', 'badge', 'health', 'tasks');
  return true;
}

export async function resume(): Promise<boolean> {
  const o = await attempt('Resuming the autopilot', () => api.resumeAutopilot());
  if (!o) return false;
  put('outreach', o);
  refresh('home', 'badge', 'health', 'tasks');
  return true;
}

export async function setChannel(id: ChannelId, on: boolean): Promise<void> {
  const o = await attempt('Changing the channel switch', () => api.setChannel(id, on));
  if (o) put('outreach', o);
}

export async function sendNote(text: string): Promise<boolean> {
  const o = await attempt('Sending the note', () => api.sendNote(text));
  if (!o) return false;
  put('outreach', o);
  toast('Note sent. The autopilot reads it at its next run.');
  return true;
}

export async function startEngine(): Promise<boolean> {
  const h = await attempt('Starting the engine', () => api.startEngine());
  if (!h) return false;
  put('health', h);
  refresh('home', 'chats', 'badge', 'outreach');
  return true;
}

export async function recheck(): Promise<void> {
  const h = await attempt('Checking again', () => api.recheckHealth());
  if (h) {
    put('health', h);
    toast('Checked every source again.');
  }
}

export async function saveSettings(s: Partial<Settings>): Promise<void> {
  const h = await attempt('Saving the setting', () => api.putSettings(s));
  if (h) {
    put('health', h);
    refresh('badge');
  }
}

/** Scheduled tasks are switched on or off, and started, in the Claude app only. */
export async function showClaude(): Promise<void> {
  const r = await attempt('Opening the Claude app', () => api.showClaude());
  if (!r) return;
  toast(r.shown ? 'The Claude app is in front. Switch or start the task there.' : 'The Claude app did not open. Open it from the Dock.');
}

function afterChat(d: ChatDetail | null): ChatDetail | null {
  if (d) refresh('chats', 'home', 'badge');
  return d;
}

/** For the two requests that carry the founder's own text: the reason goes beside the box that still holds it. */
type Taken = { detail: ChatDetail } | { problem: string };
async function hand(p: () => Promise<ChatDetail>): Promise<Taken> {
  try {
    const detail = await p();
    afterChat(detail);
    return { detail };
  } catch (e) {
    return { problem: api.errorMessage(e) };
  }
}

export const chat = {
  create: (req: NewChatRequest) => hand(() => api.newChat(req)),
  send: (id: string, text: string) => hand(() => api.sendMessage(id, text)),
  stop: async (id: string) => afterChat(await attempt('Stopping the chat', () => api.stopChat(id))),
  cont: async (id: string) => afterChat(await attempt('Making a copy to continue here', () => api.continueChat(id))),
  approve: async (id: string, approvalId: string, decision: 'allow' | 'deny' | 'always') =>
    afterChat(await attempt('Sending your choice', () => api.answerApproval(id, approvalId, decision))),
  answer: async (id: string, questionId: string, picked: string[], other: string) =>
    afterChat(await attempt('Sending your answer', () => api.answerQuestion(id, questionId, picked, other))),
  settings: async (id: string, s: { model?: ModelChoice; effort?: EffortChoice; mode?: ChatMode }) =>
    afterChat(await attempt('Changing the chat settings', () => api.chatSettings(id, s))),
};
