import { queryOptions } from "@tanstack/react-query";

import { http } from "@/shared/api";

import type { ChatCard, ChatFolder, ChatSummary } from "../model/types";

const baseKey = ["chats"] as const;

export const chatQueries = {
  baseKey,
  /** Чаты пользователя (GET /api/chats); при старте кэш заполняет /api/bootstrap. */
  list: () =>
    queryOptions({
      queryKey: [...baseKey, "list"],
      queryFn: async ({ signal, client }) => {
        const { chats } = await http.get<{ chats: ChatSummary[] }>("/api/chats", signal);
        // A reconciliation response can have been produced just before a newer WS
        // message arrived. Never let that older snapshot move a chat backwards in the list.
        const cached = client.getQueryData<ChatSummary[]>([...baseKey, "list"]);
        if (!cached?.length) return chats;
        const cachedById = new Map(cached.map((chat) => [chat.id, chat]));
        const incomingIds = new Set(chats.map((chat) => chat.id));
        const merged = chats.map((chat) => {
          const previous = cachedById.get(chat.id);
          const previousAt = previous?.lastMessage?.createdAt ?? "";
          const incomingAt = chat.lastMessage?.createdAt ?? "";
          return previous?.lastMessage && previousAt > incomingAt
            ? { ...chat, lastMessage: previous.lastMessage }
            : chat;
        });
        // A newly-created group/channel can become visible in the detail endpoint
        // before the list endpoint's membership/index snapshot catches up. Keep
        // that recent cached row discoverable during this short propagation window.
        // Deleted chats are removed from the cache by chat:deleted before this runs.
        const recentCutoff = Date.now() - 10 * 60_000;
        const pending = cached.filter((chat) => {
          if (incomingIds.has(chat.id)) return false;
          const createdAt = Date.parse(chat.createdAt);
          return Number.isFinite(createdAt) && createdAt >= recentCutoff;
        });
        return pending.length ? [...pending, ...merged] : merged;
      },
      staleTime: 60_000,
      gcTime: 15 * 60_000,
    }),
  /** Папки чатов (GET /api/folders) — вкладки над списком. */
  folders: () =>
    queryOptions({
      queryKey: [...baseKey, "folders"],
      gcTime: 15 * 60_000,
      staleTime: 60_000,
      queryFn: async ({ signal }) => (await http.get<{ folders: ChatFolder[] }>("/api/folders", signal)).folders,
    }),
  /** Открытый чат: сам чат, участники, команды бота (GET /api/chats/:id). */
  card: (chatId: string) =>
    queryOptions({
      queryKey: [...baseKey, "card", chatId],
      queryFn: ({ signal }) => http.get<ChatCard>(`/api/chats/${encodeURIComponent(chatId)}`, signal),
      // Шапка и участники уже обновляются по WS. Не дёргаем API при каждом
      // возврате в чат: это убирает видимые скачки имени/медиа на медленной сети.
      staleTime: 60_000,
      gcTime: 15 * 60_000,
      refetchOnWindowFocus: false,
    }),
};
