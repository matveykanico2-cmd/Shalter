// Слияние ленты чата — как refreshMessages, loadOlder, applyLive и sendOne в
// public/js/views/chatView.js. Чистые функции над History: их вызывают запрос истории,
// события сокета и отправка.
import type { FeedMessage, History, HistoryPage, Message } from "../model/types";

export const emptyHistory = (): History => ({ messages: [], hasMore: false, firstUnreadId: null, replyTargets: {}, unconfirmed: [] });

/** Убирает повтор одного сообщения, оставляя его первое место и самые свежие данные. */
function uniqueMessages(messages: readonly FeedMessage[]): FeedMessage[] {
  const indexes = new Map<string, number>();
  const result: FeedMessage[] = [];
  for (const message of messages) {
    const index = indexes.get(message.id);
    if (index === undefined) {
      indexes.set(message.id, result.length);
      result.push(message);
    } else {
      result[index] = { ...result[index], ...message };
    }
  }
  return result;
}

/**
 * Свежая последняя страница поверх того, что уже было: история старше неё остаётся,
 * временные пузыри и ещё не подтверждённые сервером сообщения — тоже.
 */
export function mergeLatest(prev: History | undefined, page: HistoryPage): History {
  const fresh: FeedMessage[] = page.messages;
  const replyTargets = { ...prev?.replyTargets, ...page.replyTargets };
  if (!prev) return { messages: uniqueMessages(fresh), hasMore: page.hasMore, firstUnreadId: page.firstUnreadId, replyTargets, unconfirmed: [] };

  const freshIds = new Set(fresh.map((m) => m.id));
  const unconfirmed = prev.unconfirmed.filter((id) => !freshIds.has(id));
  // Пустой ответ — чат очищен; остаются только свои ещё не подтверждённые сообщения.
  if (!fresh.length && !unconfirmed.length && !prev.messages.some((m) => m.pending)) {
    return { messages: [], hasMore: page.hasMore, firstUnreadId: page.firstUnreadId, replyTargets, unconfirmed };
  }
  const waiting = new Set(unconfirmed);
  const cutoff = fresh[0]?.createdAt;
  // Без свежей страницы неподтверждённые встанут ниже, в notYetListed, — здесь их не берём.
  const older = prev.messages.filter((m) => !m.pending && (cutoff ? m.createdAt < cutoff : !freshIds.has(m.id) && !waiting.has(m.id)));
  const notYetListed = prev.messages.filter((m) => waiting.has(m.id) && !freshIds.has(m.id) && (!cutoff || m.createdAt >= cutoff));
  const stillPending = prev.messages.filter((m) => m.pending);
  return {
    messages: uniqueMessages([...older, ...fresh, ...notYetListed, ...stillPending]),
    hasMore: older.length ? prev.hasMore : page.hasMore,
    firstUnreadId: page.firstUnreadId,
    replyTargets,
    unconfirmed,
  };
}

/** Страница истории раньше первой загруженной. */
export function prependOlder(prev: History, page: HistoryPage): History {
  const known = new Set(prev.messages.map((m) => m.id));
  const older = page.messages.filter((m) => !known.has(m.id));
  // A non-advancing cursor can otherwise make the near-top auto-loader request
  // the exact same page forever (especially when the server returns overlaps).
  // Stop pagination when the page adds nothing; the current history stays usable.
  return {
    ...prev,
    messages: uniqueMessages([...older, ...prev.messages]),
    hasMore: page.hasMore && older.length > 0,
    replyTargets: { ...prev.replyTargets, ...page.replyTargets },
  };
}

/** Чужое сообщение из события сокета показываем сразу, не дожидаясь запроса. */
export function canApplyLive(m: Message, chatId: string, meId: string) {
  return !!m.id && !m.threadRootId && m.chatId === chatId && m.senderId !== meId;
}

/**
 * Сообщение из события: есть в ленте — заменяем, нет и insert — добавляем в конец
 * (если оно не старее последнего). null — применить нельзя, нужен перезапрос.
 */
export function applyLive(prev: History, m: Message, insert: boolean): History | null {
  const i = prev.messages.findIndex((x) => x.id === m.id);
  if (i >= 0) {
    // Событие несёт сообщение целиком: нет keyboard — бот убрал клавиатуру.
    const merged: FeedMessage = { ...prev.messages[i], ...m };
    if (!("keyboard" in m)) delete merged.keyboard;
    return { ...prev, messages: uniqueMessages(prev.messages.map((x, j) => (j === i ? merged : x))) };
  }
  if (!insert) return null;
  const last = prev.messages.findLast((x) => !x.pending);
  if (last && m.createdAt < last.createdAt) return null;
  const pending = prev.messages.filter((x) => x.pending);
  const settled = prev.messages.filter((x) => !x.pending);
  return { ...prev, messages: uniqueMessages([...settled, m, ...pending]), unconfirmed: [...prev.unconfirmed, m.id] };
}

export function removeMessage(prev: History, id: string): History {
  if (!prev.messages.some((m) => m.id === id)) return prev;
  return { ...prev, messages: prev.messages.filter((m) => m.id !== id), unconfirmed: prev.unconfirmed.filter((x) => x !== id) };
}

/** message:read — читатель видел эти сообщения (в личке приходит и время). */
export function markRead(prev: History, readerId: string, ids: readonly string[], readAt?: string): History {
  const wanted = new Set(ids);
  let changed = false;
  const messages = prev.messages.map((m) => {
    if (!wanted.has(m.id) || m.readByIds.includes(readerId)) return m;
    changed = true;
    return { ...m, readByIds: [...m.readByIds, readerId], ...(readAt && !m.readAt ? { readAt } : {}) };
  });
  return changed ? { ...prev, messages } : prev;
}

export function addPending(prev: History, m: FeedMessage): History {
  return { ...prev, messages: [...prev.messages, { ...m, pending: true }] };
}

/**
 * Сервер принял отправку. Пока ждали ответа, сообщение могло прийти перезапросом —
 * тогда временный пузырь просто убираем, а не превращаем во второй такой же.
 */
export function confirmPending(prev: History, localId: string, m: Message): History {
  const unconfirmed = prev.unconfirmed.includes(m.id) ? prev.unconfirmed : [...prev.unconfirmed, m.id];
  if (prev.messages.some((x) => x.id === m.id)) return { ...prev, messages: prev.messages.filter((x) => x.id !== localId), unconfirmed };
  if (prev.messages.some((x) => x.id === localId)) return { ...prev, messages: prev.messages.map((x) => (x.id === localId ? m : x)), unconfirmed };
  return { ...prev, messages: [...prev.messages, m], unconfirmed };
}

export const dropPending = (prev: History, localId: string): History => removeMessage(prev, localId);

/** Правка одного сообщения на месте (своё действие до ответа сервера). */
export function patchMessage(prev: History, id: string, fn: (m: FeedMessage) => FeedMessage): History {
  const i = prev.messages.findIndex((m) => m.id === id);
  if (i < 0) return prev;
  return { ...prev, messages: prev.messages.map((m, j) => (j === i ? fn(m) : m)) };
}

/**
 * Вернуть сообщение, как было (сервер отказал): есть в ленте — заменяем, нет (удаляли) —
 * ставим на своё место по времени.
 */
export function restoreMessage(prev: History, m: FeedMessage): History {
  if (prev.messages.some((x) => x.id === m.id)) return patchMessage(prev, m.id, () => m);
  const settled = prev.messages.filter((x) => !x.pending);
  const at = settled.findIndex((x) => x.createdAt > m.createdAt || (x.createdAt === m.createdAt && x.id > m.id));
  // Старше всей загруженной истории — не наше дело, её покажет подгрузка.
  if (at === 0 && prev.hasMore) return prev;
  const next = at < 0 ? [...settled, m] : [...settled.slice(0, at), m, ...settled.slice(at)];
  return { ...prev, messages: [...next, ...prev.messages.filter((x) => x.pending)] };
}
