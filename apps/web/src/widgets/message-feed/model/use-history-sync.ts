// Лента открытого чата живёт событиями сокета, как public/js/views/chatView.js: чужое
// сообщение встаёт в ленту сразу, а сверка с сервером — одна на пачку событий. Опрос —
// подстраховка — только после reconnect/online/возврата во вкладку. Постоянный polling
// на мобильной сети отбирает канал у сообщений и будит приложение без необходимости.
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { canApplyLive, historyCache, messageQueries } from "@/entities/message";

import { ws } from "@/shared/api";
import { listOutgoingMessages } from "@/shared/lib/message-outbox";
import { scheduleReconciliation } from "@/shared/lib/schedule-reconciliation";

const LIVE_RECONCILE_MS = 1000;
const DEFAULT_REFRESH_MS = 200;

export function useHistorySync(chatId: string, meId: string) {
  const client = useQueryClient();

  useEffect(() => {
    const filters = { queryKey: messageQueries.chatHistories(chatId), type: "active" } as const;
    const sync = scheduleReconciliation(async () => {
      const alreadyFetching = client.isFetching(filters) > 0;
      await client.refetchQueries(filters, { cancelRefetch: false });
      if (alreadyFetching) sync.schedule(DEFAULT_REFRESH_MS);
    });
    const catchUp = () => sync.schedule(0);
    let disposed = false;

    // Если приложение было свернуто во время офлайн-отправки, UI-компонент мог
    // размонтироваться, хотя запись в outbox осталась. Показываем её сразу при
    // повторном открытии чата; SW позже заменит пузырь настоящим сообщением.
    void listOutgoingMessages(chatId).then((entries) => {
      if (disposed) return;
      for (const entry of entries) {
        if (historyCache.find(client, chatId, entry.id)) continue;
        const body = entry.body as { text?: string; attachments?: unknown[]; sticker?: unknown; replyToId?: string | null; topicId?: string | null; effect?: string; article?: unknown };
        const pending = {
          id: entry.id,
          chatId,
          senderId: meId,
          type: body.sticker ? "sticker" : body.article ? "article" : "text",
          text: body.text ?? "",
          createdAt: new Date(entry.createdAt).toISOString(),
          pinned: false,
          replyToId: body.replyToId ?? null,
          ...(body.topicId ? { topicId: body.topicId } : {}),
          ...(body.sticker ? { sticker: body.sticker } : {}),
          ...(body.effect ? { effect: body.effect } : {}),
          attachments: body.attachments ?? [],
          reactions: [],
          readByIds: [],
          deletedForIds: [],
          mentionedUserIds: [],
          views: null,
        } as never;
        historyCache.addPending(client, chatId, pending);
      }
    });
    document.addEventListener("visibilitychange", catchUp);
    window.addEventListener("online", catchUp);

    const offs = [
      ws.on("message:new", ({ chatId: id, message }) => {
        if (id !== chatId) return;
        // Свои сообщения показывает сама отправка; с другого устройства — сверка.
        if (canApplyLive(message, chatId, meId) && historyCache.applyLive(client, chatId, message, true)) sync.schedule(LIVE_RECONCILE_MS);
        else sync.schedule(DEFAULT_REFRESH_MS);
      }),
      ws.on("message:updated", ({ chatId: id, message, streaming }) => {
        if (id !== chatId) return;
        // Ответ бота дописывается: пропавший пузырь вставляем обратно, без сверки.
        if (streaming) {
          if (canApplyLive(message, chatId, meId)) historyCache.applyLive(client, chatId, message, true);
          return;
        }
        if (canApplyLive(message, chatId, meId) && historyCache.applyLive(client, chatId, message, false)) sync.schedule(LIVE_RECONCILE_MS);
        else sync.schedule(DEFAULT_REFRESH_MS);
      }),
      ws.on("message:deleted", ({ chatId: id, id: messageId }) => {
        if (id !== chatId) return;
        // Убираем сразу: сверка не трогает историю старше свежей страницы.
        historyCache.remove(client, chatId, messageId);
        sync.schedule(DEFAULT_REFRESH_MS);
      }),
      ws.on("message:read", ({ chatId: id, readerId, messageIds, readAt }) => {
        if (id !== chatId) return;
        historyCache.markRead(client, chatId, readerId, messageIds, readAt);
        // И сверка, как в chatView.js: своё, ушедшее не отсюда («Отправить сейчас» из запланированных,
        // другое устройство), сокет нам не присылает — его прочли, значит, оно уже в ленте сервера.
        sync.schedule(DEFAULT_REFRESH_MS);
      }),
      ws.on("ws:reconnected", catchUp),
    ];

    return () => {
      offs.forEach((off) => off());
      disposed = true;
      sync.dispose();
      document.removeEventListener("visibilitychange", catchUp);
      window.removeEventListener("online", catchUp);
    };
  }, [client, chatId, meId]);
}
