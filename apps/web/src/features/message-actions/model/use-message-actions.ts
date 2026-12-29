// Действия с сообщением — оптимистичные, как в public/js/views/chatView.js: лента меняется
// сразу, запрос идёт в фоне, отказ сервера откатывает правку и показывает его текст.
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useNavigate } from "react-router";

import { chatCache, chatQueries, type ChatSummary, openDm } from "@/entities/chat";
import {
  applyVote,
  type ChecklistMeta,
  historyCache,
  maxReactionsPerUser,
  type Message,
  messageQueries,
  noteReacted,
  paidMediaQuery,
  type PaidMediaState,
  type PollMeta,
  reactionsOf,
  toggleChecklistItem,
  toggleReaction,
  withAttachmentMeta,
} from "@/entities/message";
import type { SelfUser } from "@/entities/session";
import { openStarsDialog } from "@/entities/stars";

import { ApiError } from "@/shared/api";
import { showReactionBurst } from "@/shared/lib/anim";
import { errorText } from "@/shared/lib/error-text";
import { askConfirm, toast } from "@/shared/ui";

import {
  closePoll,
  deleteMessage,
  editMessage,
  forwardMessage,
  type ForwardOrigin,
  openPoll,
  paidDeleteMessage,
  pinMessage,
  reactToMessage,
  removeMessageAttachments,
  retractVote,
  saveDraft,
  starsInfo,
  unlockPaidMedia,
  updateChecklist,
  votePoll,
} from "../api/message-actions";

const fail = (err: unknown, fallback: string) => toast(errorText(err, fallback), { error: true });

const QUOTE_MAX = 500;

/** Быстрое рассыпание пузыря на мелкие частицы перед оптимистичным удалением. */
async function animateMessageRemoval(messageId: string) {
  if (typeof document === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const row = document.querySelector<HTMLElement>('[data-message-id="' + CSS.escape(messageId) + '"]');
  if (!row || typeof row.animate !== "function") return;
  const rect = row.getBoundingClientRect();
  const particles: HTMLElement[] = [];
  const animations: Animation[] = [];
  for (let index = 0; index < 10; index += 1) {
    const particle = document.createElement("span");
    const angle = (Math.PI * 2 * index) / 10 + Math.random() * 0.22;
    const distance = 18 + Math.random() * 24;
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance;
    Object.assign(particle.style, {
      position: "absolute", left: rect.width / 2 + "px", top: rect.height / 2 + "px",
      width: 3 + Math.random() * 3 + "px", height: 3 + Math.random() * 3 + "px",
      borderRadius: "50%", background: "var(--color-accent)", opacity: "0.95",
      pointerEvents: "none", zIndex: "20",
      boxShadow: "0 0 7px color-mix(in srgb, var(--color-accent) 45%, transparent)",
    });
    row.append(particle);
    particles.push(particle);
    animations.push(particle.animate(
      [{ transform: "translate(-50%, -50%) scale(1)", opacity: 0.95 },
       { transform: "translate(calc(-50% + " + dx + "px), calc(-50% + " + dy + "px)) scale(.15)", opacity: 0 }],
      { duration: 175, delay: index * 3, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" },
    ));
  }
  animations.push(row.animate(
    [{ opacity: 1, transform: "scale(1)", filter: "blur(0px)" },
     { opacity: 0, transform: "scale(.88)", filter: "blur(3px)" }],
    { duration: 185, easing: "cubic-bezier(.3,0,.7,1)", fill: "forwards" },
  ));
  try {
    await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)));
  } finally {
    particles.forEach((particle) => particle.remove());
  }
}

/** Цитата в начало черновика: каждая строка с «> ». */
const quoteLines = (text: string) => text.split("\n").map((line) => `> ${line}`).join("\n");

export type DmTarget = { id: string; name: string; avatarColor?: string | null };

// Реакции: пока нажатие летит на сервер, ответ на устаревшее не применяется — иначе
// снятая реакция «возвращалась» из ответа, ушедшего до снятия.
const reactOps = new Map<string, { seq: number; pending: number }>();

export function useMessageActions(chat: ChatSummary, me: SelfUser) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const chatId = chat.id;
  const isPremium = !!me.isPremium;
  return useMemo(() => {
    const reconcile = () => void client.invalidateQueries({ queryKey: messageQueries.chatHistories(chatId) });
    const applyServer = async (request: Promise<{ message: Message }>, fallback: string) => {
      try {
        const { message } = await request;
        historyCache.replace(client, chatId, message);
      } catch (err) {
        fail(err, fallback);
        reconcile();
      }
    };

    return {
      async edit(m: Message, text: string) {
        const editedAt = new Date().toISOString();
        const before = historyCache.patch(client, chatId, m.id, (x) => ({ ...x, text, editedAt }));
        chatCache.patchLastMessage(client, chatId, m.id, { text, editedAt });
        // Pending-сообщение ещё не существует на сервере. Оставляем правку в
        // локальной очереди; повторная отправка использует актуальный текст.
        if ((m as Message & { pending?: boolean }).pending) return true;
        try {
          const { message } = await editMessage(chatId, m.id, text);
          historyCache.replace(client, chatId, message);
          chatCache.patchLastMessage(client, chatId, m.id, message);
        } catch (err) {
          if (before) {
            historyCache.restore(client, chatId, before);
            chatCache.patchLastMessage(client, chatId, m.id, { text: before.text, editedAt: before.editedAt });
          }
          fail(err, "Не удалось изменить сообщение");
          return false;
        }
        reconcile();
        return true;
      },

      async remove(m: Message, forEveryone: boolean) {
        const before = historyCache.find(client, chatId, m.id);
        await animateMessageRemoval(m.id);
        historyCache.remove(client, chatId, m.id);
        chatCache.dropLastMessage(client, chatId, m.id, lastSettled(client, chatId));
        if ((m as Message & { pending?: boolean }).pending) return;
        try {
          await deleteMessage(chatId, m.id, forEveryone);
        } catch (err) {
          if (before) historyCache.restore(client, chatId, before);
          void client.invalidateQueries({ queryKey: chatQueries.list().queryKey });
          fail(err, "Не удалось удалить сообщение");
          return;
        }
        reconcile();
      },

      async removeAttachments(m: Message, indexes: readonly number[]) {
        const before = historyCache.find(client, chatId, m.id);
        historyCache.patch(client, chatId, m.id, (current) => ({ ...current, attachments: current.attachments?.filter((_, index) => !indexes.includes(index)) }));
        try {
          const { message } = await removeMessageAttachments(chatId, m.id, indexes);
          historyCache.replace(client, chatId, message);
          chatCache.patchLastMessage(client, chatId, m.id, message);
        } catch (err) {
          if (before) historyCache.restore(client, chatId, before);
          fail(err, "Не удалось удалить выбранные файлы");
          return false;
        }
        reconcile();
        return true;
      },

      /** Чужое сообщение в личке — у обоих, за звёзды (POST /api/stars/delete/:id). */
      async paidDelete(m: Message) {
        const cost = await starsInfo().then(
          (info) => info.costs.delete,
          () => null
        );
        const ok = await askConfirm(cost === null ? "Удалить сообщение у обоих за звёзды?" : `Удалить сообщение у обоих за ${cost} ⭐?`, {
          okLabel: "Удалить",
          danger: true,
        });
        if (!ok) return;
        try {
          await paidDeleteMessage(m.id);
        } catch (err) {
          // Не хватает звёзд — предложить купить (runPaid в messageBubble.js).
          if (err instanceof ApiError && /не хватает/i.test(err.message)) {
            if (await askConfirm(`${err.message}. Открыть покупку звёзд?`)) openStarsDialog();
          } else fail(err, "Не удалось удалить сообщение");
          return;
        }
        await animateMessageRemoval(m.id);
        historyCache.remove(client, chatId, m.id);
        chatCache.dropLastMessage(client, chatId, m.id, lastSettled(client, chatId));
        reconcile();
      },

      /**
       * «Ответить лично» — как replyPrivately в messageBubble.js: личка с автором, в её
       * черновике цитата (выделенное или весь текст).
       */
      async replyPrivately(m: Message, author: DmTarget, quote?: string) {
        try {
          const { chat: dm } = await openDm(author.id, author.name, author.avatarColor);
          const source = (quote || m.text || "").trim().slice(0, QUOTE_MAX);
          const known = client.getQueryData(chatQueries.list().queryKey)?.find((c) => c.id === dm.id);
          const prev = typeof known?.draft === "string" ? known.draft : "";
          const draft = (source ? `${quoteLines(source)}\n` : "") + prev;
          chatCache.setDraft(client, dm.id, draft);
          // Черновик и на сервер: чат откроется со своим сохранённым черновиком.
          await saveDraft(dm.id, draft).catch(() => {});
          if (!known) await client.refetchQueries({ queryKey: chatQueries.list().queryKey }).catch(() => {});
          client.removeQueries({ queryKey: chatQueries.card(dm.id).queryKey });
          void navigate(`/chat/${dm.id}`);
        } catch (err) {
          fail(err, "Не удалось открыть чат");
        }
      },

      async react(m: Message, emoji: string) {
        const op = reactOps.get(m.id) ?? { seq: 0, pending: 0 };
        const mySeq = ++op.seq;
        op.pending += 1;
        reactOps.set(m.id, op);
        // Ставим (а не снимаем) — анимация реакции и крупная «вспышка» над сообщением.
        if (!reactionsOf(m).some((r) => r.emoji === emoji && r.userIds.includes(me.id))) {
          noteReacted(m.id, emoji);
          showReactionBurst(emoji, document.querySelector(`[data-message-id="${CSS.escape(m.id)}"]`));
        }
        const before = historyCache.patch(client, chatId, m.id, (x) => ({
          ...x,
          reactions: toggleReaction(reactionsOf(x), emoji, me.id, maxReactionsPerUser(isPremium)),
        }));
        try {
          const requestId = emoji === "⭐" ? crypto.randomUUID() : undefined;
          const { message } = await reactToMessage(chatId, m.id, emoji, requestId);
          op.pending -= 1;
          // Сервер мог поправить (лимит реакций) — его версию берём только от последнего нажатия.
          if (op.seq === mySeq && op.pending === 0) historyCache.replace(client, chatId, message);
        } catch (err) {
          op.pending -= 1;
          if (op.seq === mySeq && before) historyCache.patch(client, chatId, m.id, (x) => ({ ...x, reactions: before.reactions }));
          // Handle insufficient stars error
          if (err instanceof ApiError && /не хватает/i.test(err.message)) {
            if (await askConfirm(`${err.message}. Открыть покупку звёзд?`)) openStarsDialog();
            return;
          }
          // Handle other errors
          fail(err, "Не удалось поставить реакцию");
        } finally {
          if (op.pending === 0) reactOps.delete(m.id);
        }
      },

      async togglePin(m: Message) {
        const pinned = !m.pinned;
        const before = historyCache.patch(client, chatId, m.id, (x) => ({ ...x, pinned }));
        try {
          const { message } = await pinMessage(chatId, m.id, pinned);
          historyCache.replace(client, chatId, message);
        } catch (err) {
          if (before) historyCache.restore(client, chatId, before);
          fail(err, "Не удалось закрепить сообщение");
          return;
        }
        // В группе появится служебная строка «… закрепил(а) …».
        reconcile();
      },

      // Опрос и чек-лист — как handleVote/handlePollAction в chatView.js и run() чек-листа:
      // своё сразу, ответ сервера поверх, при ошибке — сверка с сервером.
      async vote(m: Message, optionIndex: number, questionIndex = 0) {
        historyCache.patch(client, chatId, m.id, (x) => withAttachmentMeta(x, "poll", (meta: PollMeta) => {
          if (!meta.questions?.length) return applyVote(meta, optionIndex, me.id);
          // Вопрос 1 тоже лежит в questions[0]. Раньше он ошибочно обновлял
          // только корневые options, поэтому нажатие принималось сервером, но
          // в интерфейсе сразу исчезало при переходе между вопросами.
          const questions = meta.questions.map((q) => ({ ...q }));
          const current = questions[questionIndex];
          if (!current) return meta;
          const next = applyVote({ ...meta, ...current, questions: undefined }, optionIndex, me.id);
          questions[questionIndex] = { ...current, voterIds: next.voterIds, votes: next.votes };
          return { ...meta, questions };
        }));
        await applyServer(votePoll(chatId, m.id, optionIndex, questionIndex), "Не удалось проголосовать");
      },

      async retractVote(m: Message, questionIndex = 0) {
        historyCache.patch(client, chatId, m.id, (x) => withAttachmentMeta(x, "poll", (meta: PollMeta) => {
          if (!meta.questions?.length) return applyVote(meta, null, me.id);
          const questions = meta.questions.map((q) => ({ ...q }));
          const current = questions[questionIndex];
          if (!current) return meta;
          const next = applyVote({ ...meta, ...current, questions: undefined }, null, me.id);
          questions[questionIndex] = { ...current, voterIds: next.voterIds, votes: next.votes };
          return { ...meta, questions };
        }));
        await applyServer(retractVote(chatId, m.id, questionIndex), "Не удалось отменить голос");
      },

      async closePoll(m: Message) {
        historyCache.patch(client, chatId, m.id, (x) => withAttachmentMeta(x, "poll", (meta: PollMeta) => ({ ...meta, closed: true })));
        await applyServer(closePoll(chatId, m.id), "Не удалось остановить опрос");
      },

      async openPoll(m: Message) {
        const before = historyCache.find(client, chatId, m.id);
        historyCache.patch(client, chatId, m.id, (x) => withAttachmentMeta(x, "poll", (meta) => {
          const poll = meta as PollMeta;
          const expired = typeof poll.closesAt === "string" && Date.parse(poll.closesAt) <= Date.now();
          return { ...poll, closed: false, ...(expired ? { closesAt: null } : {}) };
        }));
        try {
          const { message } = await openPoll(chatId, m.id);
          historyCache.replace(client, chatId, message);
        } catch (err) {
          if (before) historyCache.restore(client, chatId, before);
          fail(err, "Не удалось продолжить опрос");
        }
        reconcile();
      },

      async toggleChecklist(m: Message, itemId: number) {
        historyCache.patch(client, chatId, m.id, (x) => withAttachmentMeta(x, "checklist", (meta: ChecklistMeta) => toggleChecklistItem(meta, itemId, me.id)));
        await applyServer(updateChecklist(chatId, m.id, { itemId }), "Не удалось изменить чек-лист");
      },

      async addChecklistItems(m: Message, texts: string[]) {
        await applyServer(updateChecklist(chatId, m.id, { add: texts }), "Не удалось изменить чек-лист");
      },

      /** Платный пост: подтверждение, звёзды, содержимое — в кэш (paidMedia.js). */
      async unlockPaid(m: Message, { stars, label }: { stars: number; label: string }) {
        const ok = await askConfirm(`Открыть ${label.toLowerCase()} за ${stars} ⭐? Звёзды получит автор канала.`, { okLabel: `Открыть за ${stars} ⭐` });
        if (!ok) return;
        try {
          const { attachments } = await unlockPaidMedia(chatId, m.id);
          const open: PaidMediaState = { attachments };
          client.setQueryData(paidMediaQuery(chatId, m.id).queryKey, open);
          toast("Пост открыт");
        } catch (err) {
          // Не хватает звёзд — сразу окно покупки (paidMedia.js).
          if (err instanceof ApiError && err.status === 402) {
            toast(err.message || "Не хватает звёзд", { error: true });
            openStarsDialog();
          } else fail(err, "Не удалось открыть пост");
        }
      },

      /** Переслать в выбранные чаты по очереди; возвращает, сколько не ушло, и последнюю ошибку. */
      async forward(m: Message, targets: readonly string[], origin: ForwardOrigin, hideAuthor: boolean) {
        let failed = 0;
        let lastError: unknown = null;
        for (const target of targets) {
          try {
            const { message } = await forwardMessage(target, m, origin, hideAuthor);
            // message:new сервер шлёт только остальным — своё превью обновляем сами.
            chatCache.noteMessage(client, target, message);
            void client.invalidateQueries({ queryKey: messageQueries.chatHistories(target) });
          } catch (err) {
            failed += 1;
            lastError = err;
          }
        }
        return { failed, lastError };
      },
    };
  }, [client, chatId, me.id, isPremium, navigate]);
}

/** Последнее сообщение ленты после удаления — оно встанет в превью списка. */
function lastSettled(client: QueryClient, chatId: string) {
  const messages = client.getQueryData(messageQueries.history(chatId).queryKey)?.messages ?? [];
  return messages.findLast((x) => !x.pending && !x.threadRootId) ?? null;
}
