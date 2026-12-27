import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { chatQueries, type ChatSummary, useChats } from "@/entities/chat";
import { REACTION_STICKER_PREFIX, REACTION_STICKERS } from "@/entities/message";

import { ALL_EMOJI }
import { ALL_EMOJI } from "@/shared/lib/emoji-list";
import { errorText } from "@/shared/lib/error-text";
import { plural } from "@/shared/lib/presence";
import { askConfirm, Avatar, Button, Dialog, Icon, TextField, toast } from "@/shared/ui";

import { type CommentAllowedType, type DiscussionAction, editChatQueries, setAllowedReactions, setChatDiscussion, setChatSettings, setCommentPrice } from "../api/edit-chat";
import { describeAdminAction } from "../lib/admin-log";
import { allowedReactions } from "../lib/chat-fields";
import { useApplyChat } from "../model/use-apply-chat";

import { CreateChatDialog, createGroup, type NewChatFields } from "../../create-chat";

import styles from "./edit-chat.module.css";
import { Banner, Empty, RadioRows, Section } from "./parts";

type PageProps = { chat: ChatSummary };

const fail = (fallback: string) => (err: unknown) => toast(errorText(err, fallback), { error: true });

/** Реакции под постами канала: все или только выбранные (openReactionsTab). */
export function ReactionsPage({ chat }: PageProps) {
  const apply = useApplyChat(chat.id);
  const saved = allowedReactions(chat);
  const [restricted, setRestricted] = useState(!!saved);
  const [draft, setDraft] = useState<readonly string[]>(saved ?? []);
  const save = async (next: readonly string[] | null) => {
    try {
      apply((await setAllowedReactions(chat.id, next)).chat);
    } catch (err) {
      fail("Не удалось сохранить")(err);
    }
  };
  const toggle = (emoji: string) => {
    if (!draft.includes(emoji) && draft.length >= 20) return toast("Можно разрешить до 20 реакций", { error: true });
    const next = draft.includes(emoji) ? draft.filter((x) => x !== emoji) : [...draft, emoji];
    setDraft(next);
    void save(next);
  };
  return (
    <>
      <Section name={chat.type === "channel" ? "Реакции под постами" : "Реакции в группе"}>
        <RadioRows
          label="Разрешённые реакции"
          options={[
            { value: false, label: "Все реакции" },
            { value: true, label: "Только выбранные" },
          ]}
          value={restricted}
          onPick={(v) => {
            setRestricted(v);
            void save(v ? draft : null);
          }}
        />
      </Section>
      {restricted ? (
        <Section name={`Разрешено: ${draft.length}`}>
          <div className={styles.reactions}>
            {ALL_EMOJI.map((e) => (
              <button
                key={e}
                type="button"
                className={draft.includes(e) ? `${styles.reaction} ${styles.reactionOn}` : styles.reaction}
                aria-pressed={draft.includes(e)}
                onClick={() => toggle(e)}
              >
                {e}
              </button>
            ))}
          </div>
          <p>Реакции стикерами</p>
          <div className={styles.reactions}>
            {REACTION_STICKERS.map((sticker) => {
              const value = `${REACTION_STICKER_PREFIX}${sticker.id}`;
              return (
                <button key={value} type="button" className={draft.includes(value) ? `${styles.reaction} ${styles.reactionOn}` : styles.reaction}
                  aria-label={`Стикер ${sticker.name}`} title={sticker.name} aria-pressed={draft.includes(value)} onClick={() => toggle(value)}>
                  {sticker.emoji}
                </button>
              );
            })}
          </div>
        </Section>
      ) : null}
    </>
  );
}

/** Группа обсуждения и цена комментария (openDiscussionTab). */
export function DiscussionPage({ chat }: PageProps) {
  const client = useQueryClient();
  const apply = useApplyChat(chat.id);
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [price, setPrice] = useState(String(chat.commentPriceStars ?? 0));
  const [allowedTypes, setAllowedTypes] = useState<readonly CommentAllowedType[]>(chat.commentAllowedTypes ?? []);
  const linked = !!chat.linkedDiscussionChatId;

  const discussion = async (action: DiscussionAction, groupId?: string) => {
    try {
      const res = await setChatDiscussion(chat.id, action, groupId);
      apply(res.chat);
      // Новая группа обсуждения — сразу в списке чатов.
      if (action === "create") void client.invalidateQueries({ queryKey: chatQueries.list().queryKey });
      toast(res.discussion ? `Обсуждение: «${res.discussion.title}»` : "Комментарии отключены");
    } catch (err) {
      fail("Не удалось изменить обсуждение")(err);
    }
  };
  const createDiscussion = async (fields: Omit<NewChatFields, "memberIds" | "adminIds">) => {
    // Группа обсуждения — полноценная группа: пользователь задаёт собственные
    // название, описание, аватар и видимость, а не получает пустую техническую группу.
    const { chat: group } = await createGroup({ ...fields, memberIds: [], adminIds: [] });
    await client.invalidateQueries({ queryKey: chatQueries.list().queryKey });
    try {
      const res = await setChatDiscussion(chat.id, "link", group.id);
      apply(res.chat);
      toast(`Обсуждение подключено: «${group.title}»`);
      setCreating(false);
    } catch (err) {
      toast(errorText(err, "Группа создана, но подключить её к каналу не удалось"), { error: true });
      throw err;
    }
  };
  const unlink = async () => {
    if (!(await askConfirm("Отключить комментарии? Группа обсуждения останется на месте со всей перепиской."))) return;
    await discussion("unlink");
  };
  const savePrice = async () => {
    try {
      const res = await setCommentPrice(chat.id, Number(price));
      apply(res.chat);
      setPrice(String(res.commentPriceStars));
      toast(res.commentPriceStars > 0 ? `Комментарии стоят ${res.commentPriceStars} ⭐` : "Комментарии бесплатны");
    } catch (err) {
      fail("Не удалось сохранить")(err);
    }
  };
  const toggleAllowedType = async (type: CommentAllowedType) => {
    const next = allowedTypes.includes(type) ? allowedTypes.filter((item) => item !== type) : [...allowedTypes, type];
    if (!next.length) return toast("Оставьте хотя бы один тип или выберите «Все»", { error: true });
    setAllowedTypes(next);
    try {
      apply((await setChatSettings(chat.id, { commentAllowedTypes: next })).chat);
    } catch (err) {
      setAllowedTypes(allowedTypes);
      fail("Не удалось сохранить ограничения комментариев")(err);
    }
  };

  return (
    <>
      <Banner icon="MessageSquare">
        {linked ? "Под постами есть комментарии — они пишутся в связанной группе." : "Свяжите канал с группой — и под каждым постом появятся комментарии."}
      </Banner>
      <Section>
        <button type="button" className={`${styles.row} ${styles.accentRow}`} onClick={() => setCreating(true)}>
          <Icon name="Plus" size={24} />
          {linked ? "Создать другую группу обсуждения" : "Создать группу обсуждения"}
        </button>
        <button type="button" className={`${styles.row} ${styles.accentRow}`} onClick={() => setPicking(true)}>
          <Icon name="Link" size={24} />
          {linked ? "Выбрать другую группу" : "Связать существующую"}
        </button>
        {linked ? (
          <button type="button" className={`${styles.row} ${styles.dangerRow}`} onClick={() => void unlink()}>
            <Icon name="X" size={24} />
            Отключить комментарии
          </button>
        ) : null}
      </Section>
      <Section name="Цена комментария" caption="С Premium читатели комментируют бесплатно.">
        <div className={styles.fields}>
          <label className={styles.field}>
            <span>Звёзд за комментарий (0 — бесплатно)</span>
            <TextField type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <Button className={styles.inlineButton} onClick={() => void savePrice()}>
            Сохранить цену
          </Button>
        </div>
      </Section>
      {linked ? (
        <Section name="Что можно отправлять в комментариях" caption="По умолчанию разрешены все типы.">
          <div className={styles.commentTypes}>
            {(["text", "media", "audio", "sticker", "file", "poll", "forward"] as const).map((type) => {
              const labels = { text: "Текст", media: "Фото и видео", audio: "Аудио", sticker: "Стикеры", file: "Файлы", poll: "Опросы", forward: "Пересылки" };
              const checked = chat.commentAllowedTypes == null ? true : allowedTypes.includes(type);
              return (
                <label key={type} className={styles.commentType}>
                  <input type="checkbox" checked={checked} onChange={() => void toggleAllowedType(type)} />
                  <span>{labels[type]}</span>
                </label>
              );
            })}
          </div>
          <Button
            variant="link"
            onClick={() => {
              setAllowedTypes([]);
              void setChatSettings(chat.id, { commentAllowedTypes: null })
                .then((res) => apply(res.chat))
                .catch(fail("Не удалось снять ограничения комментариев"));
            }}
          >
            Разрешить всё
          </Button>
        </Section>
      ) : null}
      {creating ? (
        <CreateChatDialog
          kind="group"
          members={[]}
          onClose={() => setCreating(false)}
          onSubmit={createDiscussion}
        />
      ) : null}
      {picking ? (
        <GroupPicker
          title="Какую группу связать с каналом"
          onPick={(id) => {
            setPicking(false);
            void discussion("link", id);
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  );
}

/** Выбор своей группы — как public/js/components/chatPickerDialog.js. */
function GroupPicker({ title, onPick, onClose }: { title: string; onPick: (chatId: string) => void; onClose: () => void }) {
  const groups = (useChats().data ?? []).filter((c) => c.type === "group" && !c.archived);
  return (
    <Dialog title={title} onClose={onClose}>
      {groups.length ? (
        <div className={styles.pickList}>
          {groups.map((c) => {
            const count = c.membersCount ?? c.memberIds.length;
            return (
              <button key={c.id} type="button" className={styles.person} onClick={() => onPick(c.id)}>
                <Avatar size={36} name={c.title ?? ""} color={c.avatarColor} image={c.avatarImage} emoji={c.avatarEmoji} />
                <span className={styles.rowBody}>
                  <span className={styles.rowTitle}>{c.title}</span>
                  <span className={styles.subtitle}>
                    {count} {plural(count, "участник", "участника", "участников")}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <Empty>У вас пока нет групп — создайте её, и она появится здесь</Empty>
      )}
      <Button variant="link" onClick={onClose}>
        Отмена
      </Button>
    </Dialog>
  );
}

const TIME = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Журнал администраторов за 30 дней (public/js/components/adminLogDialog.js): там — окно с «Закрыть». */
export function AdminLogPage({ chat, onBack }: PageProps & { onBack: () => void }) {
  return (
    <>
      <AdminLogList chat={chat} />
      <Button variant="link" onClick={onBack}>
        Закрыть
      </Button>
    </>
  );
}

function AdminLogList({ chat }: PageProps) {
  const log = useInfiniteQuery(editChatQueries.adminLog(chat.id));
  if (log.isError) return <Empty>{errorText(log.error, "Не удалось загрузить журнал")}</Empty>;
  if (!log.data) return <Empty>Загрузка…</Empty>;
  const users = new Map(log.data.pages.flatMap((p) => p.users).map((u) => [u.id, u]));
  const entries = log.data.pages.flatMap((p) => p.entries);
  if (!entries.length) return <Empty>За последние 30 дней администраторы ничего не меняли</Empty>;
  const name = (id: string) => users.get(id)?.name ?? "кто-то";
  return (
    <Section>
      <ul className={styles.log} aria-label="Недавние действия">
        {entries.map((e) => {
          const actor = users.get(e.actorId);
          return (
            <li key={e.id} className={styles.person}>
              <Avatar size={32} name={actor?.name ?? "?"} color={actor?.avatarColor} image={actor?.avatarImage} emoji={actor?.avatarEmoji} />
              <span className={styles.rowBody}>
                <span>
                  <b>{actor?.name ?? "Кто-то"}</b> {describeAdminAction(e, name)}
                </span>
                <span className={styles.subtitle}>{TIME.format(new Date(e.createdAt))}</span>
              </span>
            </li>
          );
        })}
      </ul>
      {log.hasNextPage ? (
        <Button variant="link" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
          Показать ещё
        </Button>
      ) : null}
    </Section>
  );
}
