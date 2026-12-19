// Действия над строками списка без открытого меню: свайп, «Прочитать все», порядок
// закреплённых — patchChat, markReadLocally и reorderPinned в public/js/views/chatList.js.
import { useQueryClient } from "@tanstack/react-query";

import { chatCache, chatQueries, type ChatSummary, hasUnread, isChatMuted, sortChats } from "@/entities/chat";

import { errorText } from "@/shared/lib/error-text";
import { toast } from "@/shared/ui";

import { clearHistory, deleteChatForMe, markChatRead, setChatArchived, setPinnedOrder } from "../api/chat-actions";

import { muteOptimistic, toggleArchiveOptimistic } from "./optimistic";

export function useChatListActions() {
  const client = useQueryClient();

  /** Свайп «Без звука» / «Со звуком» — навсегда или снять. */
  const toggleMute = (chat: ChatSummary) => muteOptimistic(client, chat, isChatMuted(chat) ? { off: true } : { forever: true });

  /** Свайп «В архив» / «Из архива». */
  const toggleArchive = (chat: ChatSummary) => toggleArchiveOptimistic(client, chat);

  /** «Прочитать все» во вкладке: сразу в списке, запросы — в фоне. */
  const readAll = async (chats: readonly ChatSummary[]) => {
    const unread = chats.filter(hasUnread);
    for (const c of unread) chatCache.markRead(client, c.id);
    await Promise.all(unread.map((c) => markChatRead(c.id).catch(() => {})));
  };

  /** Перетащили закреплённый чат на место другого (до него или после). */
  const reorderPinned = async (movedId: string, targetId: string, after: boolean) => {
    const key = chatQueries.list().queryKey;
    const before = client.getQueryData(key);
    if (!before) return;
    const ids = sortChats(before.filter((c) => c.pinned))
      .map((c) => c.id)
      .filter((id) => id !== movedId);
    const at = ids.indexOf(targetId);
    if (at < 0) return;
    ids.splice(after ? at + 1 : at, 0, movedId);
    const order = new Map(ids.map((id, i) => [id, i]));
    client.setQueryData(key, before.map((c) => (order.has(c.id) ? { ...c, pinOrder: order.get(c.id) ?? null } : c)));
    try {
      await setPinnedOrder(ids);
    } catch (err) {
      client.setQueryData(key, before);
      toast(errorText(err, "Не удалось изменить порядок"), { error: true });
    }
  };

  /** Массовые действия выполняются независимо: один сбой не отменяет остальные чаты. */
  const bulkArchive = async (chats: readonly ChatSummary[], archived: boolean) => {
    const results = await Promise.allSettled(chats.map((chat) => setChatArchived(chat.id, archived)));
    results.forEach((result, index) => {
      if (result.status === "fulfilled") chatCache.patchChat(client, chats[index]!.id, { archived });
    });
    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed) toast(`Не удалось изменить ${failed} ч.`, { error: true });
    return results.length - failed;
  };

  const bulkDelete = async (chats: readonly ChatSummary[]) => {
    const results = await Promise.allSettled(chats.map((chat) => deleteChatForMe(chat.id)));
    results.forEach((result, index) => {
      if (result.status === "fulfilled") chatCache.removeChat(client, chats[index]!.id);
    });
    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed) toast(`Не удалось удалить ${failed} ч.`, { error: true });
    return results.length - failed;
  };

  const bulkClear = async (chats: readonly ChatSummary[]) => {
    const results = await Promise.allSettled(chats.map((chat) => clearHistory(chat.id, false)));
    void client.invalidateQueries({ queryKey: chatQueries.list().queryKey });
    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed) toast(`Не удалось очистить ${failed} ч.`, { error: true });
    return results.length - failed;
  };

  return { toggleMute, toggleArchive, readAll, reorderPinned, bulkArchive, bulkDelete, bulkClear };
}
