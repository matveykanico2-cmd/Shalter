// Список чатов живёт событиями сокета, как public/js/views/chatList.js: сообщение сразу
// встаёт в превью, а перезапрос (чаты и папки) сверяет счётчики — один на пачку событий.
// Редкая сверка страхует потерю событий. При разрыве сокета нужна чаще.
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";

import { chatCache, chatQueries } from "@/entities/chat";
import { type SelfUser, sessionQueries } from "@/entities/session";
import { userQueries } from "@/entities/user";

import { ws, type WsEvents } from "@/shared/api";
import { scheduleReconciliation } from "@/shared/lib/schedule-reconciliation";
import { toast } from "@/shared/ui";

/** Сверка после события сообщения: сразу пересчитывать нечего, превью уже обновлено. */
const EVENT_REFETCH_MS = 1200;
const DEFAULT_REFETCH_MS = 250;
const POLL_CHECK_MS = 5000;
const POLL_WS_OPEN_MS = 90_000;
const POLL_WS_DOWN_MS = 15_000;

export function useChatListSync(meId: string) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const path = useRef(pathname);
  useEffect(() => {
    path.current = pathname;
  }, [pathname]);

  useEffect(() => {
    const list = { queryKey: chatQueries.list().queryKey, exact: true } as const;
    const folders = { queryKey: chatQueries.folders().queryKey, exact: true } as const;
    const options = { cancelRefetch: false };
    const sync = scheduleReconciliation(async () => {
      const alreadyFetching = client.isFetching(list) > 0;
      await client.invalidateQueries(list, options);
      // Событие могло прийти после того, как сервер сформировал текущий ответ.
      if (alreadyFetching) sync.schedule(DEFAULT_REFETCH_MS);
    });
    const refreshFolders = () => void client.invalidateQueries(folders, options);
    let lastPoll = Date.now();
    const poll = setInterval(() => {
      const interval = ws.isOpen() ? POLL_WS_OPEN_MS : POLL_WS_DOWN_MS;
      if (document.hidden || !navigator.onLine || Date.now() - lastPoll < interval) return;
      lastPoll = Date.now();
      sync.schedule(0);
      refreshFolders();
    }, POLL_CHECK_MS);
    let lastCatchUp = -Infinity;
    const catchUp = () => {
      if (document.hidden || !navigator.onLine) return;
      const now = Date.now();
      if (now - lastCatchUp < 1000) return;
      lastCatchUp = now;
      lastPoll = now;
      sync.schedule(0);
      refreshFolders();
    };
    document.addEventListener("visibilitychange", catchUp);
    window.addEventListener("online", catchUp);

    const offs = [
      ws.on("message:new", ({ chatId, message }) => {
        const known = chatCache.isKnown(client, chatId);
        chatCache.noteMessage(client, chatId, message);
        sync.schedule(known ? EVENT_REFETCH_MS : 0);
      }),
      ws.on("message:updated", (e) => void (!e.streaming && sync.schedule(EVENT_REFETCH_MS))),
      ws.on("message:deleted", () => sync.schedule(EVENT_REFETCH_MS)),
      ws.on("chat:added", () => sync.schedule(DEFAULT_REFETCH_MS)),
      ws.on("chat:updated", () => sync.schedule(DEFAULT_REFETCH_MS)),
      ws.on("community:updated", () => sync.schedule(DEFAULT_REFETCH_MS)),
      ws.on("chat:deleted", ({ chatId }) => {
        chatCache.removeChat(client, chatId);
        if (path.current === `/chat/${chatId}`) void navigate("/");
      }),
      ws.on("presence:update", ({ userId, online, lastSeen }) => chatCache.patchOtherUser(client, userId, lastSeen ? { online, lastSeen } : { online })),
      ws.on("contact:updated", (e) => applyContactUpdate(client, meId, e)),
      ws.on("ws:reconnected", catchUp),
      ws.on("chat:join-declined", ({ title }) => toast(`Заявку в «${title ?? "чат"}» отклонили`)),
    ];

    return () => {
      offs.forEach((off) => off());
      sync.dispose();
      clearInterval(poll);
      document.removeEventListener("visibilitychange", catchUp);
      window.removeEventListener("online", catchUp);
    };
  }, [client, navigate, meId]);
}

function applyContactUpdate(client: QueryClient, meId: string, { user }: WsEvents["contact:updated"]) {
  // Без фото (удалено или скрыто приватностью) сервер поле не присылает — сбрасываем явно,
  // иначе при слиянии осталась бы старая аватарка.
  const patch = { avatarImage: undefined, avatarImages: [], avatarEmoji: undefined, lastSeen: undefined, ...user };
  if (user.id === meId) {
    client.setQueryData(sessionQueries.current().queryKey, (session) =>
      session?.user ? { ...session, user: { ...session.user, ...patch } as SelfUser } : session
    );
    return;
  }
  chatCache.patchOtherUser(client, user.id, patch);
  void client.invalidateQueries({ queryKey: userQueries.profile(user.id).queryKey });
}
