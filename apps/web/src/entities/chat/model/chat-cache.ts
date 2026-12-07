// Правки списка чатов в кэше по событиям сокета — до того, как перезапрос сверит счётчики
// (как public/js/lib/chatListSync.js и обработчики в public/js/app.js).
import type { QueryClient } from "@tanstack/react-query";

import type { Message } from "@/entities/message/@x/chat";

import { chatQueries } from "../api/chat-queries";

import type { ChatCard, ChatSummary } from "./types";

type OtherUser = NonNullable<ChatSummary["otherUser"]>;

function updateChats(client: QueryClient, fn: (chats: ChatSummary[]) => ChatSummary[]) {
  client.setQueryData(chatQueries.list().queryKey, (chats) => {
    if (!chats) return undefined;
    const updated = fn(chats);
    return updated === chats ? undefined : updated;
  });
}

function patchUser<T extends object>(user: T, patch: Partial<OtherUser>): T {
  return Object.entries(patch).some(([field, value]) => !Object.is(Reflect.get(user, field), value))
    ? { ...user, ...patch }
    : user;
}

function patchListUser(client: QueryClient, userId: string, patch: Partial<OtherUser>) {
  updateChats(client, (chats) => {
    let changed = false;
    const updated = chats.map((chat) => {
      if (chat.otherUser?.id !== userId) return chat;
      const otherUser = patchUser(chat.otherUser, patch);
      if (otherUser === chat.otherUser) return chat;
      changed = true;
      return { ...chat, otherUser };
    });
    return changed ? updated : chats;
  });
}

function patchCardUser(card: ChatCard | undefined, userId: string, patch: Partial<OtherUser>) {
  if (!card) return undefined;
  const other = card.chat.otherUser;
  const otherUser = other?.id === userId ? patchUser(other, patch) : other;
  const target = card.members.findIndex((member) => member.id === userId);
  const oldMember = card.members[target];
  const member = oldMember && patchUser(oldMember, patch);
  if (otherUser === other && member === oldMember) return undefined;
  const members = member && member !== oldMember ? card.members.map((user, i) => i === target ? member : user) : card.members;
  return { ...card, chat: otherUser === other ? card.chat : { ...card.chat, otherUser }, members };
}

export const chatCache = {
  /** Новое сообщение — сразу последним в превью (ответы в ветках и старые — нет). */
  noteMessage(client: QueryClient, chatId: string, message: Message) {
    if (!message.createdAt || message.threadRootId) return;
    updateChats(client, (chats) => {
      const target = chats.find((c) => c.id === chatId);
      if (!target || (target.lastMessage && target.lastMessage.createdAt > message.createdAt)) return chats;
      return chats.map((c) => (c.id === chatId ? { ...c, lastMessage: message } : c));
    });
  },

  /** Изменили последнее сообщение чата — превью тоже (правка, реакция). */
  patchLastMessage(client: QueryClient, chatId: string, id: string, patch: Partial<Message>) {
    updateChats(client, (chats) =>
      chats.some((c) => c.id === chatId && c.lastMessage?.id === id)
        ? chats.map((c) => (c.id === chatId && c.lastMessage ? { ...c, lastMessage: { ...c.lastMessage, ...patch } } : c))
        : chats
    );
  },

  /** Удалили последнее сообщение — в превью встаёт предыдущее (null — его не знаем, ждём сверку). */
  dropLastMessage(client: QueryClient, chatId: string, id: string, previous: Message | null) {
    updateChats(client, (chats) =>
      chats.some((c) => c.id === chatId && c.lastMessage?.id === id) ? chats.map((c) => (c.id === chatId ? { ...c, lastMessage: previous } : c)) : chats
    );
  },

  /** Чат открыт — его непрочитанные прочитаны (сервер отметил их запросом истории). */
  markRead(client: QueryClient, chatId: string) {
    updateChats(client, (chats) =>
      chats.some((c) => c.id === chatId && (c.unreadCount > 0 || c.unread || c.hasUnreadMention))
        ? chats.map((c) => (c.id === chatId ? { ...c, unreadCount: 0, unread: undefined, hasUnreadMention: false } : c))
        : chats
    );
  },

  /** Черновик поля ввода — «Черновик: …» в строке списка. */
  setDraft(client: QueryClient, chatId: string, draft: string) {
    updateChats(client, (chats) =>
      chats.some((c) => c.id === chatId && (c.draft ?? "") !== draft) ? chats.map((c) => (c.id === chatId ? { ...c, draft: draft || null } : c)) : chats
    );
    // И в карточке открытого чата: из неё поле ввода берёт черновик при следующем открытии.
    client.setQueryData(chatQueries.card(chatId).queryKey, (card) =>
      card && (card.chat.draft ?? "") !== draft ? { ...card, chat: { ...card.chat, draft: draft || null } } : card
    );
  },

  /** Изменили сам чат (звук, архив, запрет пересылки, темы) — в списке и в открытой карточке. */
  patchChat(client: QueryClient, chatId: string, patch: Partial<ChatSummary>) {
    updateChats(client, (chats) => (chats.some((c) => c.id === chatId) ? chats.map((c) => (c.id === chatId ? { ...c, ...patch } : c)) : chats));
    client.setQueryData(chatQueries.card(chatId).queryKey, (card) => (card ? { ...card, chat: { ...card.chat, ...patch } } : card));
  },

  /** Чат удалён или нас из него убрали. */
  removeChat(client: QueryClient, chatId: string) {
    updateChats(client, (chats) => (chats.some((c) => c.id === chatId) ? chats.filter((c) => c.id !== chatId) : chats));
  },

  /** Изменившийся профиль обновляем во всех карточках, в которых он встречается. */
  patchOtherUser(client: QueryClient, userId: string, patch: Partial<OtherUser>) {
    client.setQueriesData<ChatCard>({ queryKey: [...chatQueries.baseKey, "card"] }, (card) => patchCardUser(card, userId, patch));
    patchListUser(client, userId, patch);
  },

  /** Статус участника в карточке открытого чата. */
  patchCardUser(client: QueryClient, chatId: string, userId: string, patch: { online?: boolean; lastSeen?: string }) {
    client.setQueryData(chatQueries.card(chatId).queryKey, (card) => patchCardUser(card, userId, patch));
  },

  isKnown(client: QueryClient, chatId: string) {
    return !!client.getQueryData(chatQueries.list().queryKey)?.some((c) => c.id === chatId);
  },
};
