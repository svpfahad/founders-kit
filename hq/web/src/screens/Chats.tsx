import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  ChatBlock,
  ChatDetail,
  ChatMessage,
  ChatMode,
  ChatsData,
  ChatSummary,
  EffortChoice,
  ModelChoice,
} from '../../../shared/types.ts';
import { ApprovalCard, QuestionCard, cardWords } from '../components/ChatCards.tsx';
import { IconArrowUp, IconCheck, IconChevron, IconCross, IconInfo, IconProgress, IconStop } from '../components/Icons.tsx';
import { Markdown } from '../components/Markdown.tsx';
import { LoadError, Loading, PageHeader, RunDot, ShowAll, StaleNote, runWord, useDismiss } from '../components/ui.tsx';
import { chat as chatActions } from '../lib/actions.ts';
import { useChatDetail, type Streaming } from '../lib/chat.ts';
import { sendDraft, setDraft, setProblem, useDraft } from '../lib/drafts.ts';
import { go, href } from '../lib/route.ts';
import { useChats } from '../lib/store.ts';
import { hhmm, listStamp, num, plural, useNow } from '../lib/time.ts';

export const MODE_LABEL: Record<string, string> = { ask: 'Ask mode', edits: 'Accept edits', plan: 'Plan mode', auto: 'Auto mode' };
export const MODEL_LABEL: Record<ModelChoice, string> = { sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' };
export const EFFORT_LABEL: Record<EffortChoice, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
/** What each mode does without the founder, in one line. */
export const MODE_HINT: Record<ChatMode, string> = {
  ask: 'Asks you before it changes anything.',
  edits: 'Edits files in this folder without asking. Asks before commands.',
  plan: 'Only writes a plan. Changes nothing.',
  auto: 'Works without asking you. Risky steps are refused.',
};
export const MODE_CHOICE_LABEL: Record<ChatMode, string> = { ask: 'Ask first', edits: 'Accept edits', plan: 'Plan first', auto: 'Auto' };

export function Chats({ chatId }: { chatId: string | null }) {
  const { data, error, reload } = useChats();
  const now = useNow();
  const waiting = data?.chats.filter((c) => c.state === 'waiting').length ?? 0;
  const working = data?.chats.filter((c) => c.state === 'working').length ?? 0;
  const sub = data ? `${plural(data.chats.length, 'chat', 'chats')} · ${num(waiting)} waiting for you · ${num(working)} working` : '';
  // Without a chat in the address: the one that waits for the founder, else the newest. It stays that one
  // while this screen is open, so another chat that starts to wait never takes the place of what is being read.
  const pinned = useRef<string | null>(null);
  if (chatId) pinned.current = null;
  else if (data && !data.chats.some((c) => c.id === pinned.current)) {
    pinned.current = data.chats.find((c) => c.state === 'waiting')?.id ?? data.chats[0]?.id ?? null;
  }
  const selected = chatId ?? pinned.current;

  return (
    <div className="page is-chats">
      <PageHeader title="Chats" sub={sub} />
      {!data && error && <LoadError message={error} onRetry={reload} />}
      {!data && !error && <Loading what="chats" />}
      {data && error && <StaleNote message={error} onRetry={reload} />}
      {data && !data.can.run && (
        <div className="chats-why">
          <p className="quiet-line" role="status">
            {data.can.reason || 'Chats can be read here but not started or continued right now.'}
          </p>
        </div>
      )}
      {data && (
        <div className="chats-layout">
          <ChatList data={data} selected={selected} now={now} />
          {selected ? (
            <Conversation key={selected} id={selected} data={data} />
          ) : (
            <section className="chat-panel is-empty">
              <p className="empty">No chats yet. Chats you start in the Claude app show here.</p>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function rowSub(c: ChatSummary): string {
  const parts: string[] = [];
  if (c.state !== 'idle') parts.push(runWord(c.state));
  parts.push(c.project);
  if (c.origin === 'app') parts.push('started in the Claude app');
  else if (c.model) parts.push(c.model);
  return parts.filter(Boolean).join(' · ');
}

function ChatList({ data, selected, now }: { data: ChatsData; selected: string | null; now: number }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = data.chats.filter((c) => {
    if (c.archived) return false;
    const hay = `${c.title} ${c.project}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  let shown = all ? hits : hits.slice(0, 8);
  // Keep the open chat visible in the short list.
  if (!all && !shown.some((c) => c.id === selected)) {
    const sel = hits.find((c) => c.id === selected);
    if (sel) shown = [...shown.slice(0, 7), sel];
  }
  const nowGroup = shown.filter((c) => c.state !== 'idle');
  const earlier = shown.filter((c) => c.state === 'idle');

  const row = (c: ChatSummary) => {
    const active = c.id === selected;
    const stamp = listStamp(c.lastActivityAt, now);
    return (
      <a key={c.id} className={active ? 'chat-row is-active' : 'chat-row'} href={href('chats', c.id)} aria-current={active ? 'true' : undefined}>
        <RunDot state={c.state} />
        <span className="chat-row-body">
          <span className="chat-row-title truncate">{c.title}</span>
          <span className="chat-row-sub truncate">{rowSub(c)}</span>
        </span>
        <span className="chat-row-when">{stamp}</span>
      </a>
    );
  };

  return (
    <section aria-label="All chats" className="chat-list">
      <input
        type="search"
        className="input chat-search"
        aria-label="Search chats"
        placeholder={`Search ${plural(data.chats.length, 'chat', 'chats')}`}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {hits.length === 0 && <p className="empty chat-list-empty">{data.chats.length ? 'No chat matches.' : 'No chats yet.'}</p>}
      {nowGroup.length > 0 && (
        <div className="chat-group">
          <h2 className="chat-group-label">Now</h2>
          {nowGroup.map(row)}
        </div>
      )}
      {earlier.length > 0 && (
        <div className="chat-group">
          <h2 className="chat-group-label">Earlier</h2>
          {earlier.map(row)}
        </div>
      )}
      <div className="chat-list-more">
        <ShowAll total={hits.length} shown={8} open={all} onToggle={() => setAll(!all)} />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

/** What the chat is doing, in the words of its header. "" when nothing goes on. */
function stateWords(d: ChatDetail): string {
  if (d.chat.state === 'working') return 'Claude is working';
  if (d.chat.state !== 'waiting') return '';
  if (d.approval) return 'Waiting for you: Allow or Deny';
  if (d.question) return 'Waiting for your answer';
  return 'Waiting for your message';
}

/** One sentence for a screen reader when Claude has replied or needs the founder. Never the words as they come in. */
function useAnnouncement(d: ChatDetail | null): string {
  const [said, setSaid] = useState('');
  const before = useRef<{ card: string; state: string } | null>(null);
  useEffect(() => {
    if (!d) return;
    const card = d.approval?.id ?? d.question?.id ?? '';
    const was = before.current;
    before.current = { card, state: d.chat.state };
    if (!was) return;
    if (card && card !== was.card) setSaid(cardWords(d));
    else if (was.state === 'working' && d.chat.state !== 'working') {
      const last = d.messages[d.messages.length - 1]?.blocks.at(-1);
      setSaid(last?.type === 'notice' ? last.text : 'Claude replied.');
    } else if (d.chat.state === 'working') setSaid('');
  }, [d]);
  return said;
}

function Conversation({ id, data }: { id: string; data: ChatsData }) {
  const { data: d, error, streaming, reload, put } = useChatDetail(id);
  const [busy, setBusy] = useState(false);
  /** Counts the founder's own messages, so that the conversation goes to the end when one is sent. */
  const [sent, setSent] = useState(0);
  const said = useAnnouncement(d);
  const summary = data.chats.find((c) => c.id === id);
  const title = d?.chat.title ?? summary?.title ?? 'Chat';

  if (!d) {
    return (
      <section className="chat-panel" aria-label={title}>
        <div className="chat-pad">{error ? <LoadError message={error} onRetry={() => void reload()} /> : <Loading what="the chat" />}</div>
      </section>
    );
  }
  const canRun = data.can.run;
  const running = busyState(d);
  const words = stateWords(d);

  return (
    <section className="chat-panel" aria-label={title}>
      <div className="chat-top">
        <div className="chat-top-title">
          <h2 className="chat-title">{d.chat.title}</h2>
          <p className="chat-under">
            {words && (
              <span className={d.chat.state === 'waiting' ? 'chat-state is-waiting' : 'chat-state'}>
                <RunDot state={d.chat.state} />
                <span className="truncate">{words}</span>
              </span>
            )}
            <span className="chat-folder mono">{d.chat.folder}</span>
          </p>
        </div>
        {d.canWrite && running && (
          <button
            type="button"
            className="btn btn-sm chat-stop"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const fresh = await chatActions.stop(id);
              setBusy(false);
              put(fresh);
              // This button goes away with the stop. What comes next gets typed.
              document.getElementById('composer')?.focus({ preventScroll: true });
            }}
          >
            <IconStop />
            Stop
          </button>
        )}
        {d.canWrite && <SettingsMenu d={d} disabled={!canRun} onDone={put} />}
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {said}
      </p>
      {error && (
        <div className="chat-pad-x">
          <StaleNote message={error} onRetry={() => void reload()} />
        </div>
      )}
      <Messages d={d} streaming={streaming} sent={sent} canRun={canRun} put={put} />
      <div className="chat-bottom">
        {!d.canWrite ? (
          <div className="readonly">
            <span className="quiet-line">{d.readOnlyReason || 'This chat can be read here but not continued.'}</span>
            {canRun && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const copy = await chatActions.cont(id);
                  setBusy(false);
                  if (copy) go('chats', copy.chat.id);
                }}
              >
                Continue here
              </button>
            )}
          </div>
        ) : (
          <Composer
            id={id}
            canRun={canRun}
            reason={data.can.reason}
            onSent={(fresh) => {
              put(fresh);
              setSent((n) => n + 1);
            }}
          />
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

/** Closer to the end than this, the reader is following along. */
const NEAR_PX = 80;
const PAGE = 60;

function Messages(props: { d: ChatDetail; streaming: Streaming | null; sent: number; canRun: boolean; put: (d: ChatDetail | null) => void }) {
  const { d, streaming, sent, canRun, put } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  /** True while the reader is at the end. `gap` is how far from the end, `top` where the view was last seen. */
  const following = useRef(true);
  const gap = useRef(0);
  const top = useRef(0);
  /** Height before older messages were put on top, to stay on the same line. */
  const grownFrom = useRef<number | null>(null);
  const [fresh, setFresh] = useState<'reply' | 'card' | null>(null);
  const [answered, setAnswered] = useState(false);

  const msgs = d.messages;
  const live = streaming && !msgs.some((m) => m.id === streaming.messageId) ? streaming : null;

  // The first message shown stays the first one while new ones come in below.
  const [firstId, setFirstId] = useState(() => msgs[Math.max(0, msgs.length - PAGE)]?.id);
  const at = msgs.findIndex((m) => m.id === firstId);
  const hidden = at >= 0 ? at : Math.max(0, msgs.length - PAGE);
  // The reply being written has its place in the same list, so it stays the same block when it is saved.
  const shown = msgs.slice(hidden);
  if (live) shown.push({ id: live.messageId, role: 'assistant', at: null, blocks: [{ type: 'text', text: live.text }] });

  /** Any step up is the reader's own and stops the following; coming near the end again starts it. */
  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const was = top.current;
    top.current = el.scrollTop;
    gap.current = Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop);
    if (el.scrollTop < was - 1 && gap.current > 4) following.current = false;
    else if (gap.current < NEAR_PX) following.current = true;
    else if (el.scrollTop > was + 1) following.current = false;
    if (gap.current < NEAR_PX) setFresh(null);
  }, []);

  const toEnd = useCallback(
    (showCard: boolean) => {
      const el = scroller.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
      // A card taller than the window is read from its title. The line above it says no more than the
      // head of the chat does, and in a small window its place is what Allow and Deny need.
      const title = showCard ? el.querySelector('[data-card] .card-title') : null;
      const over = title ? title.getBoundingClientRect().top - el.getBoundingClientRect().top - 6 : 0;
      if (over < 0) el.scrollTop += over;
      top.current = el.scrollTop;
      gap.current = Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop);
      following.current = gap.current < NEAR_PX;
      setFresh(null);
    },
    [],
  );

  const cardId = `${d.approval?.id ?? ''}/${d.question?.id ?? ''}`;
  const hasCard = d.approval !== null || d.question !== null;
  const last = msgs[msgs.length - 1];
  const tail = live?.messageId ?? (last?.role === 'assistant' ? last.id : '');
  const seen = useRef<{ card: string; tail: string; sent: number } | null>(null);

  useLayoutEffect(() => {
    const was = seen.current;
    seen.current = { card: cardId, tail, sent };
    // The reader may have moved up in this very moment.
    const el = scroller.current;
    if (el && el.scrollTop < top.current - 1) measure();
    const newCard = hasCard && was?.card !== cardId;
    if (!was) toEnd(true);
    else if (was.sent !== sent) toEnd(false);
    else if (following.current) toEnd(newCard);
    else if (newCard) setFresh('card');
    else if (tail && tail !== was.tail) setFresh((f) => f ?? 'reply');
  }, [cardId, hasCard, tail, sent, live?.text, msgs.length, last?.blocks.length, d.queued.length, toEnd, measure]);

  useLayoutEffect(() => {
    const el = scroller.current;
    const from = grownFrom.current;
    grownFrom.current = null;
    if (el && from != null) el.scrollTop += el.scrollHeight - from;
  }, [hidden]);

  // A card that was answered is gone, and with it the place of the keyboard: go on from the conversation.
  const lastCard = useRef(cardId);
  useEffect(() => {
    const before = lastCard.current;
    lastCard.current = cardId;
    if (before !== '/' && before !== cardId && document.activeElement === document.body) flow.current?.focus({ preventScroll: true });
  }, [cardId]);

  // The window, the composer or a card changed height: the view stays where it was, at the end or not.
  useEffect(() => {
    const el = scroller.current;
    const inner = flow.current;
    if (!el || !inner) return;
    let height = el.scrollHeight;
    const ro = new ResizeObserver(() => {
      if (following.current) el.scrollTop = el.scrollHeight - el.clientHeight - gap.current;
      else {
        gap.current = Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop);
        // An answered card went away and left the view at the end.
        if (el.scrollHeight < height && gap.current < NEAR_PX) following.current = true;
      }
      height = el.scrollHeight;
      top.current = el.scrollTop;
    });
    ro.observe(el);
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);

  const halted = d.canWrite && d.chat.state === 'idle' && !live && last !== undefined && last.blocks.length > 0 && last.blocks.every((b) => b.type === 'notice' && b.tone !== 'good');

  return (
    <div className="chat-scroll">
      <div className="chat-messages" ref={scroller} onScroll={measure} tabIndex={0} role="region" aria-label="Messages">
        <div className="chat-flow" ref={flow} tabIndex={-1}>
          {d.hasOlder && hidden === 0 && (
            <p className="quiet-line chat-older">{d.chat.origin === 'app' ? 'Older messages are in the Claude app.' : 'Older messages of this chat are not shown.'}</p>
          )}
          {hidden > 0 && (
            <button
              type="button"
              className="show-all chat-older"
              onClick={() => {
                grownFrom.current = scroller.current?.scrollHeight ?? null;
                following.current = false;
                setFirstId(msgs[Math.max(0, hidden - PAGE)]?.id);
              }}
            >
              Show {plural(Math.min(PAGE, hidden), 'older message', 'older messages')}
            </button>
          )}
          {msgs.length === 0 && !live && <p className="empty">No messages yet.</p>}
          {shown.map((m) => (
            <Message key={m.id} m={m} writing={m.id === live?.messageId} />
          ))}
          {halted && <p className="quiet-line">This chat is not running. Send a message to go on.</p>}
          {d.approval && <ApprovalCard key={d.approval.id} a={d.approval} chatId={d.chat.id} disabled={!canRun} put={put} />}
          {d.question && (
            <QuestionCard
              key={d.question.id}
              q={d.question}
              chatId={d.chat.id}
              disabled={!canRun}
              primary={!d.approval}
              focus={answered && d.question.index > 1}
              onAnswer={() => setAnswered(true)}
              put={put}
            />
          )}
          {d.queued.length > 0 && (
            <ul className="queued" aria-label="Messages that are not sent yet">
              {d.queued.map((q, i) => (
                <li key={i}>
                  <p className="msg-meta">{busyState(d) ? 'Goes out when Claude is done' : 'Not sent yet'}</p>
                  <p className="queued-text" dir="auto">
                    {q}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {fresh && (
        <button
          type="button"
          className="btn btn-sm jump"
          onClick={() => {
            toEnd(true);
            flow.current?.focus({ preventScroll: true });
          }}
        >
          {fresh === 'card' && hasCard ? (
            <>
              <span aria-hidden="true" className="state-dot is-red" />
              Claude needs you
            </>
          ) : (
            'New reply'
          )}
          <IconChevron />
        </button>
      )}
    </div>
  );
}

const busyState = (d: ChatDetail): boolean => d.chat.state !== 'idle';

/** Two loads of the same chat hold the same messages as different objects: compare what they say. */
function sameMessage(a: ChatMessage, b: ChatMessage): boolean {
  if (a === b) return true;
  if (a.id !== b.id || a.role !== b.role || a.at !== b.at || a.blocks.length !== b.blocks.length) return false;
  return a.blocks.every((x, i) => {
    const y = b.blocks[i] as ChatBlock;
    if (x.type === 'text') return y.type === 'text' && x.text === y.text;
    if (x.type === 'tool') return y.type === 'tool' && x.summary === y.summary && x.ok === y.ok;
    return y.type === 'notice' && x.text === y.text && x.tone === y.tone;
  });
}

const Message = memo(
  function Message({ m, writing = false }: { m: ChatMessage; writing?: boolean }) {
    const onlyNotices = m.blocks.length > 0 && m.blocks.every((b) => b.type === 'notice');
    if (onlyNotices) {
      return (
        <div className="msg msg-notices">
          {m.blocks.map((b, i) => (b.type === 'notice' ? <Notice key={i} text={b.text} tone={b.tone} /> : null))}
        </div>
      );
    }
    const who = m.role === 'user' ? 'You' : 'Claude';
    const meta = writing ? 'Claude · writing' : m.at ? `${who} · ${hhmm(m.at)}` : who;
    if (m.role === 'user') {
      return (
        <div className="msg msg-user">
          <div className="msg-meta">{meta}</div>
          <div className="msg-bubble">
            {m.blocks.map((b, i) =>
              b.type === 'text' ? (
                <div key={i} className="msg-text" dir="auto">
                  {b.text}
                </div>
              ) : null,
            )}
          </div>
        </div>
      );
    }
    const tools = m.blocks.filter((b) => b.type === 'tool');
    return (
      <div className="msg msg-assistant">
        <div className="msg-meta">{meta}</div>
        {m.blocks.map((b, i) =>
          b.type === 'text' ? <Markdown key={i} text={b.text} open={writing} /> : b.type === 'notice' ? <Notice key={i} text={b.text} tone={b.tone} /> : null,
        )}
        {tools.length > 0 && (
          <ul className="tool-list">
            {tools.map((b, i) =>
              b.type === 'tool' ? (
                <li key={i} className="tool-step">
                  {b.ok === true ? <IconCheck className="tool-ok" /> : b.ok === false ? <IconCross className="tool-fail" /> : <IconProgress className="tool-run" />}
                  <span className="sr-only">{b.ok === true ? 'Done:' : b.ok === false ? 'Failed:' : 'Running:'}</span>
                  <span>{b.summary}</span>
                </li>
              ) : null,
            )}
          </ul>
        )}
      </div>
    );
  },
  (a, b) => a.writing === b.writing && sameMessage(a.m, b.m),
);

function Notice({ text, tone }: { text: string; tone: 'good' | 'warn' | 'plain' }) {
  return (
    <div className={`notice notice-${tone}`}>
      {tone === 'good' ? <IconCheck /> : tone === 'warn' ? <IconCross /> : <IconInfo />}
      <span dir="auto">{text}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */

/** Typing here always works, also while Claude works. The text leaves the box once the server has it. */
function Composer({ id, canRun, reason, onSent }: { id: string; canRun: boolean; reason: string; onSent: (d: ChatDetail) => void }) {
  const { text, sending, problem } = useDraft(id);
  const box = useRef<HTMLTextAreaElement>(null);
  // A chat that is opened or started takes the keyboard, so typing goes on. Not while typing somewhere else.
  // One step later, because the New chat form gives the keyboard back to its button when it closes.
  useEffect(() => {
    const later = setTimeout(() => {
      const at = document.activeElement;
      if (!at?.closest('input, textarea, select, dialog')) box.current?.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(later);
  }, []);
  const send = async () => {
    if (!text.trim() || sending) return;
    if (!canRun) {
      setProblem(id, reason || 'Chats cannot go on right now.');
      return;
    }
    const d = await sendDraft(id);
    if (d) onSent(d);
  };
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label htmlFor="composer" className="sr-only">
        Message to Claude
      </label>
      <div className="composer-box">
        <textarea
          id="composer"
          ref={box}
          className="textarea composer-input"
          rows={2}
          dir="auto"
          value={text}
          placeholder="Message Claude. ↵ sends, ⇧↵ starts a new line."
          aria-describedby={problem ? 'composer-problem' : undefined}
          onChange={(e) => setDraft(id, e.target.value)}
          onKeyDown={(e) => {
            // As in the Claude app. Not while a keyboard is still putting a word together.
            if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (!e.repeat) void send();
          }}
        />
        <button type="submit" className="btn btn-primary composer-send" aria-label="Send" disabled={!canRun || sending || !text.trim()}>
          <IconArrowUp />
        </button>
      </div>
      {problem && (
        <p id="composer-problem" className="send-problem" role="alert">
          Not sent. {problem}
        </p>
      )}
    </form>
  );
}

/* ------------------------------------------------------------------ */

function toModel(v: string): ModelChoice | null {
  const k = v.trim().toLowerCase();
  return k === 'sonnet' || k === 'opus' || k === 'fable' ? k : null;
}
function toEffort(v: string): EffortChoice | null {
  const k = v.trim().toLowerCase();
  return (['low', 'medium', 'high', 'xhigh', 'max'] as const).find((e) => e === k) ?? null;
}
function toMode(v: string): ChatMode | null {
  const k = v.trim().toLowerCase();
  return (['ask', 'edits', 'plan', 'auto'] as const).find((e) => e === k) ?? null;
}

export function settingsLabel(c: ChatSummary): string {
  const effort = toEffort(c.effort);
  const parts = [c.model, effort ? effort.replace('xhigh', 'extra high') : c.effort, MODE_LABEL[c.mode] ?? c.mode].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Model and mode';
}

function SettingsMenu({ d, disabled, onDone }: { d: ChatDetail; disabled: boolean; onDone: (d: ChatDetail | null) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const c = d.chat;
  const model = toModel(c.model);
  const effort = toEffort(c.effort);
  const mode = toMode(c.mode);

  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);

  const change = async (s: { model?: ModelChoice; effort?: EffortChoice; mode?: ChatMode }) => {
    onDone(await chatActions.settings(c.id, s));
  };

  const group = <T extends string>(legend: string, name: string, value: T | null, labels: Record<T, string>, pick: (v: T) => void) => (
    <fieldset className="menu-group">
      <legend>{legend}</legend>
      {(Object.keys(labels) as T[]).map((k) => (
        <label key={k} className="menu-radio">
          <input type="radio" name={`${c.id}-${name}`} checked={value === k} onChange={() => pick(k)} />
          {labels[k]}
        </label>
      ))}
    </fieldset>
  );

  const label = useMemo(() => settingsLabel(c), [c]);
  return (
    <div className="menu-anchor" ref={ref}>
      <button type="button" className="btn btn-sm settings-btn" aria-haspopup="true" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        <span className="truncate">{label}</span>
        <IconChevron />
      </button>
      {open && (
        <div className="menu settings-menu" role="dialog" aria-label="Model, effort and mode">
          {group('Model', 'model', model, MODEL_LABEL, (v) => void change({ model: v }))}
          {group('Effort', 'effort', effort, EFFORT_LABEL, (v) => void change({ effort: v }))}
          {group('Mode', 'mode', mode, MODE_CHOICE_LABEL, (v) => void change({ mode: v }))}
          {mode && <p className="quiet-line menu-hint">{MODE_HINT[mode]}</p>}
        </div>
      )}
    </div>
  );
}
