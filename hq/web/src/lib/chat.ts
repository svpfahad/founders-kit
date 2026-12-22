/** Loads one chat, follows its live events, and takes the fresh detail that change requests return. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatDetail } from '../../../shared/types.ts';
import { errorMessage, getChat, subscribeEvents } from '../api.ts';

export interface Streaming {
  messageId: string;
  text: string;
}

export function useChatDetail(id: string | null) {
  const [data, setData] = useState<ChatDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState<Streaming | null>(null);
  const idRef = useRef(id);
  idRef.current = id;
  /** Counts what was asked for, so an older answer never replaces a newer one. */
  const asked = useRef(0);
  const taken = useRef(0);

  const take = useCallback((d: ChatDetail) => {
    setData(d);
    setError(null);
    // The reply is saved, or nothing is being written any more.
    setStreaming((s) => (s && (d.chat.state === 'idle' || d.messages.some((m) => m.id === s.messageId)) ? null : s));
  }, []);

  const load = useCallback(async () => {
    const want = idRef.current;
    if (!want) return;
    const turn = ++asked.current;
    try {
      const d = await getChat(want);
      if (idRef.current !== want || turn < taken.current) return;
      taken.current = turn;
      take(d);
    } catch (e) {
      if (idRef.current === want && turn >= taken.current) setError(errorMessage(e));
    }
  }, [take]);

  useEffect(() => {
    setData((d) => (d && d.chat.id === id ? d : null));
    setError(null);
    setStreaming(null);
    if (!id) return;
    void load();
    return subscribeEvents((e) => {
      if (e.type === 'chat' && e.chatId === id) void load();
      else if (e.type === 'chat-text' && e.chatId === id) setStreaming({ messageId: e.messageId, text: e.text });
      else if (e.type === 'changed' && e.screens.includes('chats')) void load();
    });
  }, [id, load]);

  /**
   * Puts the detail a change request returned. Without one the request failed, most often because
   * the chat moved on: read it again. A read that was already on its way may be older than this
   * answer, so it is dropped and done again.
   */
  const put = useCallback(
    (d: ChatDetail | null) => {
      if (d && d.chat.id !== idRef.current) return;
      if (d) {
        const pending = asked.current > taken.current;
        taken.current = ++asked.current;
        take(d);
        if (!pending) return;
      }
      void load();
    },
    [load, take],
  );

  return { data: data && data.chat.id === id ? data : null, error, streaming, reload: load, put };
}
