import { type QueryClient, queryOptions } from "@tanstack/react-query";

import { ApiError, http } from "@/shared/api";
import { readCache, writeCache } from "@/shared/lib/local-cache";

import { mergeLatest, prependOlder } from "../lib/history";
import type { History, HistoryPage, Message } from "../model/types";

const baseKey = ["messages"] as const;

/** Страница истории; как в public/js/views/chatView.js — 60 сообщений. */
export const PAGE_SIZE = 60;

/**
 * Тема ленты группы: undefined — весь чат, "general" — «Общее» (без темы), иначе id темы.
 * У каждой темы своя лента в кэше; все ленты чата — под общим префиксом chatHistories.
 */
export type TopicFilter = string | undefined;

const chatHistories = (chatId: string) => [...baseKey, "history", chatId] as const;
const historyKey = (chatId: string, topic?: TopicFilter) => [...chatHistories(chatId), topic ?? "all"] as const;
const historyStorageKey = (chatId: string, topic?: TopicFilter) => `message-history.${encodeURIComponent(chatId)}.${encodeURIComponent(topic ?? "all")}`;

/** Offline snapshot is bounded to the newest page per chat/topic. */
export function persistHistorySnapshot(chatId: string, topic: TopicFilter, userId: string, history: History) {
  const messages = history.messages.slice(-PAGE_SIZE).filter((message) => !message.pending);
  writeCache(historyStorageKey(chatId, topic), userId, {
    ...history,
    messages,
    hasMore: history.hasMore || history.messages.length > messages.length,
    unconfirmed: history.unconfirmed.filter((id) => messages.some((message) => message.id === id)),
  } satisfies History);
}

/** Сообщение в ленте этой темы? */
export const inTopic = (m: Pick<Message, "topicId">, topic: TopicFilter) =>
  !topic || topic === "all" || (topic === "general" ? !m.topicId : m.topicId === topic);

function historyPath(chatId: string, topic?: TopicFilter, before?: Pick<Message, "id" | "createdAt">) {
  const q = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (topic) q.set("topic", topic);
  if (before) {
    q.set("before", before.createdAt);
    q.set("beforeId", before.id);
  }
  return `/api/chats/${encodeURIComponent(chatId)}/messages?${q}`;
}

export const messageQueries = {
  baseKey,
  /** Все ленты чата (весь чат и темы) — для сверки после события или своего действия. */
  chatHistories,
  /**
   * Лента чата (GET /api/chats/:id/messages). Каждый запрос берёт последнюю страницу и
   * сливает её с тем, что уже в кэше: подгруженная история и неподтверждённые остаются.
   * Сервер на этом запросе отмечает чужие сообщения прочитанными.
   */
  history: (chatId: string, topic?: TopicFilter, userId?: string) =>
    queryOptions({
      queryKey: historyKey(chatId, topic),
      queryFn: async ({ signal, client }): Promise<History> => {
        const page = await http.get<HistoryPage>(historyPath(chatId, topic), signal);
        const merged = mergeLatest(client.getQueryData<History>(historyKey(chatId, topic)), page);
        if (userId) persistHistorySnapshot(chatId, topic, userId, merged);
        return merged;
      },
      // WS обновляет активную ленту отдельно. Более длинное окно не даёт повторно
      // запрашивать ту же первую страницу при быстром переходе туда-обратно.
      // Hydrate from this account local snapshot immediately; mark it stale so network refresh runs.
      initialData: () => userId ? readCache<History>(historyStorageKey(chatId, topic), userId) ?? undefined : undefined,
      initialDataUpdatedAt: 0,
      staleTime: 30_000,
      // Keep recently visited chat histories warm when switching chats and returning
      // during a reading session; staleTime still controls when a refresh is needed.
      gcTime: 15 * 60_000,
      refetchOnWindowFocus: false,
      retry: (count, error) => count < 3 && !(error instanceof ApiError && error.status < 500 && error.status !== 408 && error.status !== 429),
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 10000),
    }),
};

/** Ещё страница раньше самого раннего загруженного сообщения. false — дальше истории нет. */
export async function loadOlderHistory(client: QueryClient, chatId: string, topic?: TopicFilter) {
  const key = messageQueries.history(chatId, topic).queryKey;
  const current = client.getQueryData(key);
  const first = current?.messages.find((m) => !m.pending);
  if (!current?.hasMore || !first) return false;
  const page = await http.get<HistoryPage>(historyPath(chatId, topic, first));
  client.setQueryData(key, (prev) => (prev ? prependOlder(prev, page) : prev));
  // true означает успешную загрузку страницы. Наличие следующей страницы хранится
  // отдельно в History.hasMore: последняя страница тоже может содержать искомое сообщение.
  return true;
}
