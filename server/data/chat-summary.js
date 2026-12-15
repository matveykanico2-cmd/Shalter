const db = require("../db");
const { rowToMessage, readWatermarksFor } = require("./messages");
const { listUsersByIds } = require("./users");
const { publicUserFor } = require("../lib/privacyRules");
const { getSettings, updateSettings, mutedStateFor, isQuietNow } = require("./settings");

function jsonHas(id) {
  return `%"${id}"%`;
}

// Последнее видимое сообщение — точечно по индексу (chatId, createdAt), начиная с
// самого нового: оконная функция по всем сообщениям всех чатов (ROW_NUMBER … PARTITION
// BY chatId) на больших аккаунтах занимала больше секунды и держала весь процесс.
// clearedBefore — отметка очистки истории у этого пользователя ("" — не очищал).
// Сводки раньше выполняли два синхронных SQLite-запроса на каждый чат.
// На аккаунте с сотнями чатов это блокировало event loop и задерживало весь bootstrap.
// Пакетные CTE оставляют точечный поиск по (chatId, createdAt), но делают всего
// два запроса на 250 чатов вместо 500 запросов. Лимит параметров SQLite соблюдён.
const SUMMARY_CHUNK = 250;

function valuesSql(rows) {
  return rows.map(() => "(?, ?)").join(", ");
}

function readLastMessages(chats, notDeleted, chatClears) {
  const result = new Map();
  for (let i = 0; i < chats.length; i += SUMMARY_CHUNK) {
    const chunk = chats.slice(i, i + SUMMARY_CHUNK);
    const params = [];
    for (const chat of chunk) params.push(chat.id, chatClears[chat.id] ?? "");
    params.push(notDeleted);
    const rows = db.prepare(
      `WITH selected(chatId, clearedBefore) AS (VALUES ${valuesSql(chunk)})
       SELECT m.* FROM selected s
       JOIN messages m ON m.rowid = (
         SELECT latest.rowid FROM messages latest
          WHERE latest.chatId = s.chatId
            AND latest.threadRootId IS NULL
            AND latest.deletedForIds NOT LIKE ?
            AND latest.createdAt > s.clearedBefore
          ORDER BY latest.createdAt DESC, latest.rowid DESC
          LIMIT 1
       )`
    ).all(...params);
    for (const row of rows) result.set(row.chatId, row);
  }
  return result;
}

function readUnreadCounts(chats, userId, notDeleted, chatClears, watermarks) {
  const result = new Map();
  for (let i = 0; i < chats.length; i += SUMMARY_CHUNK) {
    const chunk = chats.slice(i, i + SUMMARY_CHUNK);
    const params = [];
    for (const chat of chunk) {
      const since = [watermarks.get(chat.id) ?? "", chatClears[chat.id] ?? ""].sort().pop();
      params.push(chat.id, since);
    }
    params.push(userId, notDeleted, notDeleted, notDeleted);
    const rows = db.prepare(
      `WITH selected(chatId, since) AS (VALUES ${valuesSql(chunk)})
       SELECT s.chatId, COUNT(m.id) AS unread,
              SUM(CASE WHEN m.mentionedUserIds LIKE ? THEN 1 ELSE 0 END) AS mentions
         FROM selected s
         LEFT JOIN messages m
           ON m.chatId = s.chatId
          AND m.threadRootId IS NULL
          AND m.senderId <> ?
          AND m.createdAt > s.since
          AND m.readByIds NOT LIKE ?
          AND m.deletedForIds NOT LIKE ?
        GROUP BY s.chatId`
    ).all(...params.slice(0, params.length - 4), params[params.length - 1], params[params.length - 4], params[params.length - 3], params[params.length - 2]);
    for (const row of rows) result.set(row.chatId, row);
  }
  return result;
}

async function attachSummaries(chats, userId) {
  if (!chats.length) return [];
  const safeParse = (val, fallback) => {
    if (val === null || val === undefined || val === "") return fallback;
    if (typeof val === "object") return val;
    try { return JSON.parse(val); } catch { return fallback; }
  };
  let settings;
  try { settings = await getSettings(userId); } catch { settings = {}; }
  const chatClears = settings.chatClears ?? {};
  const drafts = settings.drafts ?? {};
  const chatFlags = settings.chatFlags ?? {};
  const pinnedOrder = settings.pinnedOrder ?? [];
  const ids = chats.map((c) => c.id);
  const notDeleted = jsonHas(userId);

  const lastByChat = readLastMessages(chats, notDeleted, chatClears);
  const watermarks = readWatermarksFor(userId);
  const unreadByChat = readUnreadCounts(chats, userId, notDeleted, chatClears, watermarks);

  const peerIds = new Set();
  for (const chat of chats) {
    if (chat.type === "dm" || chat.type === "bot") {
      const other = chat.memberIds.find((id) => id !== userId);
      if (other) peerIds.add(other);
    }
  }
  const peers = new Map();
  try {
    const peerUsers = await listUsersByIds([...peerIds]);
    await Promise.all(
      peerUsers.map(async (user) => {
        peers.set(user.id, await publicUserFor(user, userId));
      })
    );
  } catch { /* peers = empty */ }

  const unarchive = [];

  const result = chats.map((chat) => {
    try {
    let lastMessage = null;
    try {
      const row = lastByChat.get(chat.id);
      lastMessage = row ? rowToMessage(row) : null;
    } catch { lastMessage = null; }

    const u = unreadByChat.get(chat.id);
    const unreadCount = u?.unread ?? 0;
    const hasUnreadMention = (u?.mentions ?? 0) > 0;

    const otherUserId = (chat.type === "dm" || chat.type === "bot") && chat.memberIds.find((id) => id !== userId);
    const otherUser = otherUserId ? peers.get(otherUserId) ?? null : null;

    const isSaved = chat.type === "dm" && chat.memberIds.length === 1 && chat.memberIds[0] === userId;

    const flags = chatFlags[chat.id];
    let archived = typeof flags?.archived === "boolean" ? flags.archived : !!chat.archived;
    try {
      if (
        archived &&
        flags?.archivedAt &&
        lastMessage &&
        lastMessage.senderId !== userId &&
        lastMessage.type !== "system" &&
        lastMessage.createdAt > flags.archivedAt &&
        !isQuietNow(settings, chat.id) &&
        !(typeof flags.muted === "boolean" ? flags.muted : chat.muted)
      ) {
        archived = false;
        unarchive.push(chat.id);
      }
    } catch {}
    const pinIdx = pinnedOrder.indexOf(chat.id);

    return {
      ...chat,
      ...(mutedStateFor(settings, chat.id).muted || mutedStateFor(settings, chat.id).mutedUntil || typeof chatFlags[chat.id]?.muted === "boolean"
        ? mutedStateFor(settings, chat.id)
        : { muted: !!chat.muted, mutedUntil: chat.mutedUntil ?? null }),
      pinned: typeof chatFlags[chat.id]?.pinned === "boolean" ? chatFlags[chat.id].pinned : !!chat.pinned,
      archived,
      pinOrder: pinIdx >= 0 ? pinIdx : null,
      title: isSaved ? "Избранное" : chat.title,
      isSaved: isSaved || undefined,
      lastMessage,
      unreadCount,
      hasUnreadMention,
      unread: !!flags?.unread || undefined,
      otherUser: isSaved ? null : otherUser,
      draft: drafts[chat.id] ?? null,
    };
    } catch (err) {
      // Один повреждённый чат (битый JSON, потерянный ключ секретного чата) не
      // должен обнулять весь список: отдаём чат без последнего сообщения.
      console.error("chat summary failed:", chat?.id, err?.message || err);
      return { ...chat, lastMessage: null, unreadCount: 0, hasUnreadMention: false, otherUser: null, draft: null, pinOrder: null };
    }
  });

  if (unarchive.length) {
    try {
      const fresh = await getSettings(userId);
      const nextFlags = { ...(fresh.chatFlags ?? {}) };
      for (const id of unarchive) {
        const { archivedAt, ...rest } = nextFlags[id] ?? {};
        nextFlags[id] = { ...rest, archived: false };
      }
      await updateSettings(userId, { chatFlags: nextFlags });
    } catch {}
  }
  return result;
}

// «Удалённый у себя» чат не попадает в список, пока в нём не появится сообщение новее
// отметки удаления (история до неё скрыта той же отметкой в chatClears).
function withoutHidden(summaries, hiddenChats) {
  if (!hiddenChats || !Object.keys(hiddenChats).length) return summaries;
  return summaries.filter((c) => !hiddenChats[c.id] || c.lastMessage);
}

module.exports = { attachSummaries, withoutHidden };
