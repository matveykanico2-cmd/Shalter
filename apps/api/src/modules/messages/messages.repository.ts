import { Injectable } from "@nestjs/common";
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { textCrypto } from "../../legacy/legacy.js";
import { InjectDb, type Db } from "../db/db.module.js";
import { chatReads, chats, messages } from "../db/schema.js";
import { memoizeSecretKeyOf, sealAttachments, sealText, toMessage } from "./lib/message.mapper.js";
import type { DeletedMessageRefs, Message, MessageRow, MessagesPage, NewMessage, ReadMark } from "./model/domain.js";

/** topic: undefined — весь чат; null — тема «Общее» (без topicId); строка — одна тема. */
export interface PageQuery {
  limit: number;
  before: string | null;
  beforeId: string | null;
  topic?: string | null;
}

/** В JSON-массиве id есть этот (как `.includes(id)` после JSON.parse в server/). */
const listsId = (column: typeof messages.deletedForIds, id: string): SQL => sql`instr(${column}, ${JSON.stringify(id)}) > 0`;

function parseJson<T>(json: string | null, fallback: T): T {
  try {
    return json ? (JSON.parse(json) as T) : fallback;
  } catch {
    return fallback;
  }
}

// Сообщения — то же, что server/data/messages.js, на тех же таблицах: текст и расшифровки
// голосовых зашифрованы (lib/message.mapper.ts), отметки прочтения — в readByIds/readTimes
// и в chat_reads. Поисковый указатель messages_search ведут триггеры server/db.js.
@Injectable()
export class MessagesRepository {
  public constructor(@InjectDb() private readonly db: Db) {}

  private readonly secretKeyOf = (chatId: string): string | null => {
    const row = this.db.select({ secret: chats.secret, secretKey: chats.secretKey }).from(chats).where(eq(chats.id, chatId)).get();
    return row?.secret ? row.secretKey : null;
  };

  private toMessage(row: MessageRow | undefined): Message | undefined {
    return row ? toMessage(row, this.secretKeyOf) : undefined;
  }

  private toMessages(rows: MessageRow[]): Message[] {
    // Все строки страницы принадлежат одному чату. Для секретных сообщений
    // расшифровка текста и голосовых использует один и тот же ключ: читаем его
    // из chats один раз, а не выполняем отдельный SELECT для каждого сообщения.
    const secretKeyOf = memoizeSecretKeyOf(this.secretKeyOf);
    return rows.map((row) => toMessage(row, secretKeyOf));
  }

  public findById(id: string): Message | undefined {
    return this.toMessage(this.db.select().from(messages).where(eq(messages.id, id)).get());
  }

  /** Страница ленты (без ответов в ветках), скрытое у viewerId и очищенное до clearedBefore не входит. */
  public findPage(chatId: string, viewerId: string, clearedBefore: string | undefined, query: PageQuery): MessagesPage {
    const { limit, before, beforeId, topic } = query;
    const where: (SQL | undefined)[] = [eq(messages.chatId, chatId), isNull(messages.threadRootId)];
    if (topic === null) where.push(isNull(messages.topicId));
    else if (topic !== undefined) where.push(eq(messages.topicId, topic));
    if (clearedBefore) where.push(gt(messages.createdAt, clearedBefore));
    // Скрытое у зрителя отсекаем в самом запросе: фильтр после LIMIT съедал запасную строку,
    // hasMore становился false, и старая история переставала подгружаться.
    if (viewerId) {
      where.push(sql`instr(${messages.deletedForIds}, ${JSON.stringify(viewerId)}) = 0`);
      where.push(or(isNull(messages.visibleToId), eq(messages.visibleToId, viewerId), eq(messages.senderId, viewerId)));
    }
    if (before) {
      where.push(
        beforeId
          ? or(lt(messages.createdAt, before), and(eq(messages.createdAt, before), lt(messages.id, beforeId)))
          : lt(messages.createdAt, before)
      );
    }
    let rows = this.toMessages(
      this.db
        .select()
        .from(messages)
        .where(and(...where))
        .orderBy(desc(messages.createdAt), desc(messages.id))
        .limit(limit + 1)
        .all()
    );
    if (viewerId) rows = rows.filter((m) => !m.deletedForIds?.includes(viewerId));
    const hasMore = rows.length > limit;
    if (hasMore) rows = rows.slice(0, limit);
    rows.reverse();
    return { messages: rows, hasMore };
  }

  /** Вся лента чата по времени (без ответов в ветках и скрытого у viewerId) — listMessages в server/. */
  public listFeed(chatId: string, viewerId: string): Message[] {
    return this.toMessages(
      this.db.select().from(messages).where(and(eq(messages.chatId, chatId), isNull(messages.threadRootId))).orderBy(asc(messages.createdAt)).all()
    ).filter((m) => !m.deletedForIds?.includes(viewerId));
  }

  /** Новые для бота сообщения его чатов, кроме его собственных, от старых к новым (Bot API updates). */
  public listNewForBot(botUserId: string, after: string, limit: number): Message[] {
    return this.toMessages(
      this.db.all<MessageRow>(sql`
        SELECT m.* FROM messages m
          JOIN chat_members cm ON cm.chatId = m.chatId AND cm.userId = ${botUserId}
         WHERE m.createdAt > ${after} AND m.senderId <> ${botUserId}
         ORDER BY m.createdAt ASC LIMIT ${limit}`)
    );
  }

  /** Сколько всего сообщений отправил пользователь (в server/ — listAllMessages().filter(…)). */
  public countBySender(senderId: string): number {
    return this.db.select({ n: count() }).from(messages).where(eq(messages.senderId, senderId)).get()?.n ?? 0;
  }

  public listThreadReplies(rootId: string, viewerId: string): Message[] {
    return this.toMessages(
      this.db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.threadRootId, rootId),
            or(isNull(messages.visibleToId), eq(messages.visibleToId, viewerId), eq(messages.senderId, viewerId)),
            sql`instr(${messages.deletedForIds}, ${JSON.stringify(viewerId)}) = 0`,
          ),
        )
        .orderBy(asc(messages.createdAt))
        .all(),
    );
  }

  /**
   * Время последнего сообщения userId в ленте чата, которое он у себя не скрыл (медленный
   * режим). В server/ — последнее из listMessages(chatId, userId) от него.
   */
  public lastSentAt(chatId: string, userId: string): string | undefined {
    return this.ownInFeed(chatId, userId)
      .orderBy(desc(messages.createdAt))
      .limit(1)
      .get()?.createdAt;
  }

  /** userId писал в ленту чата и не скрыл это у себя (в server/ — listMessages(chatId, userId).some(…)). */
  public hasSentIn(chatId: string, userId: string): boolean {
    return !!this.ownInFeed(chatId, userId).limit(1).get();
  }

  private ownInFeed(chatId: string, userId: string) {
    return this.db
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.chatId, chatId),
          eq(messages.senderId, userId),
          isNull(messages.threadRootId),
          sql`not ${listsId(messages.deletedForIds, userId)}`
        )
      );
  }

  /**
   * Поиск по указателю: match — FTS-запрос из textCrypto.searchQuery. Берутся limit самых
   * новых совпадений из этих чатов, отдаются от старых к новым. Неверный запрос — пусто.
   */
  public search(chatIds: string[], viewerId: string, match: string, limit: number): Message[] {
    if (!chatIds.length) return [];
    let rows: MessageRow[];
    try {
      rows = this.db.all<MessageRow>(sql`
        SELECT m.* FROM messages_search f
          JOIN messages m ON m.rowid = f.rowid
         WHERE messages_search MATCH ${match}
           AND m.chatId IN ${chatIds}
           AND (m.visibleToId IS NULL OR m.visibleToId = ${viewerId} OR m.senderId = ${viewerId})
         ORDER BY f.rowid DESC LIMIT ${limit}`);
    } catch {
      return [];
    }
    return this.toMessages(rows.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)));
  }

  public create(message: NewMessage): Message {
    const { chatId, id } = message;
    this.db
      .insert(messages)
      .values({
        id,
        chatId,
        senderId: message.senderId,
        paidStars: message.paidStars ?? 0,
        type: message.type ?? "text",
        text: sealText(chatId, id, message.text, this.secretKeyOf),
        hasLink: textCrypto().hasLink(message.text),
        createdAt: message.createdAt,
        editedAt: message.editedAt ?? null,
        pinned: message.pinned ? 1 : 0,
        replyToId: message.replyToId ?? null,
        forwardedFrom: message.forwardedFrom ? JSON.stringify(message.forwardedFrom) : null,
        attachments: sealAttachments(chatId, id, message.attachments, this.secretKeyOf),
        keyboard: message.keyboard ? JSON.stringify(message.keyboard) : null,
  gift: message.gift ? JSON.stringify(message.gift) : null,
        sticker: message.sticker ? JSON.stringify(message.sticker) : null,
        customEmoji: message.customEmoji ? JSON.stringify(message.customEmoji) : null,
        report: message.report ? JSON.stringify(message.report) : null,
        reactions: JSON.stringify(message.reactions ?? []),
        readByIds: JSON.stringify(message.readByIds ?? []),
        deletedForIds: JSON.stringify(message.deletedForIds ?? []),
        mentionedUserIds: JSON.stringify(message.mentionedUserIds ?? []),
        threadRootId: message.threadRootId ?? null,
        topicId: message.topicId ?? null,
        storyReply: message.storyReply ? JSON.stringify(message.storyReply) : null,
        anchorForPostId: message.anchorForPostId ?? null,
        discussionAnchorId: message.discussionAnchorId ?? null,
        signedBy: message.signedBy ?? null,
        views: message.views ?? 0,
        commentCount: message.commentCount ?? 0,
        anonymous: message.anonymous ? 1 : 0,
        effect: message.effect ?? null,
        visibleToId: message.visibleToId ?? null,
        photoSuggestion: message.photoSuggestion ? 1 : 0,
      })
      .run();
    return this.findById(id)!;
  }

  /**
   * Правка сообщения: fn получает его и возвращает новое (mutate в server/data/messages.js).
   * Текст без изменений не перешифровывается — шифротекст в базе остаётся прежним.
   */
  public mutate(id: string, fn: (message: Message) => Message): Message | undefined {
    this.db.transaction((tx) => {
      const row = tx.select().from(messages).where(eq(messages.id, id)).get();
      const existing = this.toMessage(row);
      if (!row || !existing) return;
      const updated = fn(existing);
      tx
        .update(messages)
        .set({
          text: (updated.text ?? "") === existing.text ? row.text : sealText(existing.chatId, id, updated.text, this.secretKeyOf),
          hasLink: textCrypto().hasLink(updated.text),
          editedAt: updated.editedAt ?? null,
          pinned: updated.pinned ? 1 : 0,
          forwardedFrom: updated.forwardedFrom ? JSON.stringify(updated.forwardedFrom) : null,
          attachments: sealAttachments(existing.chatId, id, updated.attachments, this.secretKeyOf),
          keyboard: updated.keyboard ? JSON.stringify(updated.keyboard) : null,
          reactions: JSON.stringify(updated.reactions ?? []),
          readByIds: JSON.stringify(updated.readByIds ?? []),
          deletedForIds: JSON.stringify(updated.deletedForIds ?? []),
          anchorForPostId: updated.anchorForPostId ?? null,
          discussionAnchorId: updated.discussionAnchorId ?? null,
          views: updated.views ?? 0,
          commentCount: updated.commentCount ?? 0,
          linkPreview: updated.linkPreview ? JSON.stringify(updated.linkPreview) : null,
          report: updated.report ? JSON.stringify(updated.report) : null,
        })
        .where(eq(messages.id, id))
        .run();
    });
    return this.findById(id);
  }

  /** Сообщения-жалобы с этим reportId: у каждого модератора своё. */
  public findIdsByReport(reportId: string): string[] {
    return this.db
      .select({ id: messages.id })
      .from(messages)
      .where(and(sql`${messages.report} IS NOT NULL`, sql`json_extract(${messages.report}, '$.reportId') = ${reportId}`))
      .all()
      .map((r) => r.id);
  }

  /** Буст за звёзды: сообщение выделено до until. */
  public setBoost(id: string, until: string, byId: string): Message | undefined {
    this.db.update(messages).set({ boostedUntil: until, boostedById: byId }).where(eq(messages.id, id)).run();
    return this.findById(id);
  }

  /** Удаляет сообщение; возвращает, на какие файлы оно ссылалось. */
  public delete(id: string): DeletedMessageRefs | undefined {
    const refs = this.db
      .select({ chatId: messages.chatId, attachments: messages.attachments, sticker: messages.sticker })
      .from(messages)
      .where(eq(messages.id, id))
      .get();
    this.db.delete(messages).where(eq(messages.id, id)).run();
    return refs;
  }

  /** Удаляет сообщения чата старше cutoff (автоудаление); возвращает их id и файлы, на которые они ссылались. */
  public deleteExpired(chatId: string, cutoffIso: string): { ids: string[]; refs: { url: string }[] } {
    const rows = this.db
      .select({ id: messages.id, attachments: messages.attachments, sticker: messages.sticker })
      .from(messages)
      .where(and(eq(messages.chatId, chatId), lt(messages.createdAt, cutoffIso)))
      .all();
    const ids = rows.map((r) => r.id);
    if (ids.length === 0) return { ids, refs: [] };
    this.db.delete(messages).where(inArray(messages.id, ids)).run();
    return { ids, refs: rows.flatMap((r) => [{ url: r.attachments ?? "" }, { url: r.sticker ?? "" }]) };
  }

  /**
   * Отмечает прочитанными чужие сообщения чата (и ответы в ветках); возвращает их id.
   * recordTime — записать readAt (личка, если читатель не скрывает время захода).
   */
  public markChatRead(chatId: string, viewerId: string, recordTime: boolean): string[] {
    const visible = and(
      sql`NOT ${listsId(messages.deletedForIds, viewerId)}`,
      or(isNull(messages.visibleToId), eq(messages.visibleToId, viewerId), eq(messages.senderId, viewerId))
    );
    const readNow = new Date().toISOString();
    const readTimePath = `$."${viewerId.replaceAll('"', '\\"')}"`;
    // A chat can contain thousands of unread messages. Updating them one by one kept the
    // SQLite connection busy for the whole loop and delayed the history response. SQLite's
    // JSON functions let us preserve each message's existing receipts in one atomic UPDATE.
    const changed = this.db
      .update(messages)
      .set({
        readByIds: sql`json_insert(COALESCE(${messages.readByIds}, '[]'), '$[#]', ${viewerId})`,
        readAt: sql`COALESCE(${messages.readAt}, ${recordTime ? readNow : null})`,
        readTimes: sql`json_set(COALESCE(${messages.readTimes}, '{}'), ${readTimePath}, ${readNow})`,
      })
      .where(
        and(
          eq(messages.chatId, chatId),
          visible,
          ne(messages.senderId, viewerId),
          sql`${messages.readByIds} NOT LIKE ${`%"${viewerId}"%`}`
        )
      )
      .returning({ id: messages.id })
      .all()
      .map((row) => row.id);
    const newest = this.db.select({ at: sql<string | null>`MAX(${messages.createdAt})` }).from(messages).where(and(eq(messages.chatId, chatId), visible)).get()?.at;
    if (newest) {
      this.db
        .insert(chatReads)
        .values({ chatId, userId: viewerId, lastReadAt: newest })
        .onConflictDoUpdate({
          target: [chatReads.chatId, chatReads.userId],
          set: { lastReadAt: sql`excluded.lastReadAt` },
          setWhere: sql`excluded.lastReadAt > ${chatReads.lastReadAt}`,
        })
        .run();
    }
    return changed;
  }

  public readersOf(messageId: string): ReadMark[] {
    const row = this.db.select({ readByIds: messages.readByIds, readTimes: messages.readTimes }).from(messages).where(eq(messages.id, messageId)).get();
    if (!row) return [];
    const times = parseJson<Record<string, string>>(row.readTimes, {});
    return parseJson<string[]>(row.readByIds, []).map((userId) => ({ userId, readAt: times[userId] ?? null }));
  }

  /**
   * Сообщения ленты с вложениями или ссылками, старые первыми: последние limit, кроме удалённых
   * у зрителя (listMediaMessages в server/data/messages.js).
   */
  public listMedia(chatId: string, viewerId: string, limit = 300): Message[] {
    const rows = this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.chatId, chatId),
          sql`NOT ${listsId(messages.deletedForIds, viewerId)}`,
          isNull(messages.threadRootId),
          or(sql`${messages.attachments} IS NOT NULL`, sql`${messages.linkPreview} IS NOT NULL`, eq(messages.hasLink, 1))
        )
      )
      .orderBy(desc(messages.createdAt))
      .limit(limit)
      .all();
    return this.toMessages(rows).reverse();
  }

  /** Последние медиа-сообщения сразу из нескольких чатов, с личной границей очистки каждого. */
  public listMediaForChats(chatIds: string[], viewerId: string, clearedBefore: Record<string, string | undefined>, limit = 300): Message[] {
    if (!chatIds.length) return [];
    const chatsVisible = or(
      ...chatIds.map((chatId) => {
        const cleared = clearedBefore[chatId];
        return and(eq(messages.chatId, chatId), cleared ? gt(messages.createdAt, cleared) : undefined)!;
      }),
    );
    return this.toMessages(
      this.db
        .select()
        .from(messages)
        .where(
          and(
            chatsVisible,
            sql`NOT ${listsId(messages.deletedForIds, viewerId)}`,
            or(isNull(messages.visibleToId), eq(messages.visibleToId, viewerId), eq(messages.senderId, viewerId)),
            isNull(messages.threadRootId),
            or(sql`${messages.attachments} IS NOT NULL`, sql`${messages.linkPreview} IS NOT NULL`, eq(messages.hasLink, 1)),
          ),
        )
        .orderBy(desc(messages.createdAt), desc(messages.id))
        .limit(limit)
        .all(),
    );
  }

  /** Дни месяца (ГГГГ-ММ) со сообщениями ленты; tz — сдвиг в минутах. */
  public listDays(chatId: string, month: string, tz: number): string[] {
    return this.db
      .all<{ day: string }>(sql`
        SELECT DISTINCT substr(datetime(createdAt, (${tz} || ' minutes')), 1, 10) AS day
          FROM messages
         WHERE chatId = ${chatId} AND threadRootId IS NULL
           AND substr(datetime(createdAt, (${tz} || ' minutes')), 1, 7) = ${month}
         ORDER BY day`)
      .map((r) => r.day);
  }

  /** Первое сообщение ленты с этой даты (ГГГГ-ММ-ДД) и позже; tz — сдвиг в минутах. */
  public firstOfDay(chatId: string, day: string, tz: number): { id: string; createdAt: string } | null {
    return (
      this.db.get<{ id: string; createdAt: string }>(sql`
        SELECT id, createdAt
          FROM messages
         WHERE chatId = ${chatId} AND threadRootId IS NULL
           AND substr(datetime(createdAt, (${tz} || ' minutes')), 1, 10) >= ${day}
         ORDER BY createdAt ASC
         LIMIT 1`) ?? null
    );
  }

  /** Байты вложений по видам (image, video, …) во всех сообщениях этих чатов: size или длина data-URL. */
  public attachmentBytesByKind(chatIds: string[]): Record<string, number> {
    if (!chatIds.length) return {};
    const rows = this.db.all<{ kind: string | null; bytes: number | null }>(sql`
      SELECT json_extract(a.value, '$.kind') AS kind,
             sum(
               CASE
                 WHEN json_extract(a.value, '$.size') IS NOT NULL THEN json_extract(a.value, '$.size')
                 WHEN json_extract(a.value, '$.url') LIKE 'data:%' THEN
                   (length(json_extract(a.value, '$.url')) - instr(json_extract(a.value, '$.url'), ',')) * 3 / 4
                 ELSE 0
               END
             ) AS bytes
        FROM messages m, json_each(m.attachments) a
       WHERE ${inArray(sql`m.chatId`, chatIds)} AND m.attachments IS NOT NULL AND m.attachments <> '[]'
       GROUP BY kind`);
    return Object.fromEntries(rows.filter((r) => r.kind).map((r) => [r.kind, r.bytes ?? 0]));
  }
}
