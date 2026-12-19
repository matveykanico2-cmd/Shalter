import { useQueryClient } from "@tanstack/react-query";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { useMatch, useNavigate } from "react-router";

import { hasMediaPreview, MediaPreview } from "@/entities/message/@x/chat";
import { SafetyBadge } from "@/entities/safety-label/@x/chat";
import { ProfileStatusBadge } from "@/entities/user/@x/chat";

import { isLowEndDevice } from "@/shared/lib/device-profile";
import { useLongPress } from "@/shared/lib/use-long-press";
import { Avatar, EmojiText, Icon } from "@/shared/ui";

import { chatPreview, chatTitle, isChatMuted, timeLabel } from "../lib/chat-list";
import { prefetchChat } from "../model/prefetch-chat";
import type { ChatSummary } from "../model/types";

import styles from "./chat-row.module.css";

type Point = { x: number; y: number };

type Props = {
  chat: ChatSummary;
  meId: string;
  /** Меню чата: правая кнопка, долгое нажатие пальцем или «⋮». */
  onMenu?: (at: Point) => void;
  /** Свайп влево пальцем: на 72 px — звук, на 144 px — архив. */
  onSwipe?: (action: "mute" | "archive") => void;
  /** Для системного чата сообщества: маршрут содержит подтверждение входа из профиля. */
  openPath?: string;
  /** Чат входит в сообщество — значок на аватаре открывает его панель (CommunityChildBadge). */
  community?: { title: string; onOpen: () => void } | null;
  /** Режим массового выбора: нажатие выбирает строку вместо открытия чата. */
  selected?: boolean;
  onSelect?: () => void;
};

const SWIPE_ACTION_PX = 72;
const SWIPE_MAX_PX = 140;

/** Строка списка чатов — public/js/components/chatListItem.js. */
export function ChatRow({ chat, meId, onMenu, onSwipe, community, openPath, selected, onSelect }: Props) {
  const title = chatTitle(chat);
  const muted = isChatMuted(chat);
  const preview = chatPreview(chat, meId);
  const verified = chat.type === "dm" ? chat.otherUser?.isVerified : chat.isVerified;
  // Вся строка — <button>, поэтому "button" здесь отключал удержание целиком (на iPhone меню
  // чата не открывалось вовсе): пропускаем только внутренние кнопки.
  const hold = useLongPress((at) => onMenu?.(at), "[data-no-hold]");
  const swipe = useRef<{ x: number; y: number; active: boolean | null } | null>(null);
  const rowButton = useRef<HTMLButtonElement>(null);
  const suppressSwipeClick = useRef(false);
  const [swiping, setSwiping] = useState(false);
  const endSwipe = () => {
    swipe.current = null;
    if (rowButton.current) rowButton.current.style.transform = "";
    setSwiping(false);
  };
  const client = useQueryClient();
  const hoverPrefetch = useRef<number | null>(null);
  const cancelHoverPrefetch = () => {
    if (hoverPrefetch.current !== null) {
      window.clearTimeout(hoverPrefetch.current);
      hoverPrefetch.current = null;
    }
  };
  useEffect(() => () => {
    if (hoverPrefetch.current !== null) window.clearTimeout(hoverPrefetch.current);
  }, []);
  const prefetchNow = () => {
    cancelHoverPrefetch();
    return prefetchChat(client, chat.id);
  };
  const onPointerDown = (e: PointerEvent) => {
    // Если браузер не прислал click после предыдущего жеста, не блокируем следующий тап.
    suppressSwipeClick.current = false;
    // Touch pointerdown — это часто начало вертикального свайпа. Сетевой prefetch
    // в этот момент конкурировал с жестом за главный поток на слабых WebView.
    if (onMenu) hold.onPointerDown(e);
    swipe.current = e.pointerType !== "mouse" && onSwipe ? { x: e.clientX, y: e.clientY, active: null } : null;
  };
  const onPointerMove = (e: PointerEvent) => {
    if (onMenu) hold.onPointerMove(e);
    const s = swipe.current;
    if (!s || s.active === false) return;
    const dx = e.clientX - s.x;
    if (s.active === null) {
      if (Math.abs(dx) < 12 && Math.abs(e.clientY - s.y) < 12) return;
      s.active = Math.abs(dx) > Math.abs(e.clientY - s.y) && dx < 0;
      if (!s.active) return;
      hold.onPointerCancel();
      setSwiping(true);
    }
    // Не запускаем React render на каждый пиксель жеста: меняем только transform строки.
    if (rowButton.current) rowButton.current.style.transform = `translateX(${Math.max(-SWIPE_MAX_PX, Math.min(0, dx))}px)`;
  };
  const onPointerUp = (e: PointerEvent) => {
    hold.onPointerUp();
    const s = swipe.current;
    if (s?.active) suppressSwipeClick.current = true;
    endSwipe();
    if (!s?.active) return;
    const dx = e.clientX - s.x;
    if (dx <= -SWIPE_ACTION_PX * 2) onSwipe?.("archive");
    else if (dx <= -SWIPE_ACTION_PX) onSwipe?.("mute");
  };
  // Строка — кнопка, как в chatListItem.js: превью в ней не путается с текстом сообщений в чате.
  const navigate = useNavigate();
  const active = !!useMatch(`/chat/${chat.id}`);

  return (
    <div
      className={swiping ? `${styles.wrap} ${styles.swiping}` : styles.wrap}
      // Группа с именем чата связывает кнопку «Действия с чатом» со своей строкой.
      role="group"
      aria-label={title}
      onContextMenu={(e) => {
        if (!onMenu || hold.swallow(e)) return;
        e.preventDefault();
        onMenu({ x: e.clientX, y: e.clientY });
      }}
      onPointerEnter={(e) => {
        // Короткое движение указателя мимо строки не запускает сетевой запрос.
        if (e.pointerType === "mouse" && navigator.onLine && !isLowEndDevice()) {
          cancelHoverPrefetch();
          hoverPrefetch.current = window.setTimeout(() => {
            hoverPrefetch.current = null;
            void prefetchChat(client, chat.id);
          }, 120);
        }
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        hold.onPointerCancel();
        endSwipe();
      }}
      onPointerLeave={() => {
        cancelHoverPrefetch();
        hold.onPointerLeave();
      }}
      onClickCapture={(e) => {
        if (suppressSwipeClick.current) {
          suppressSwipeClick.current = false;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        hold.swallow(e);
      }}
    >
      {onSwipe ? (
        <div className={styles.swipeActions} aria-hidden="true">
          <span className={`${styles.swipeAction} ${styles.swipeMute}`}>{muted ? "Со звуком" : "Без звука"}</span>
          <span className={`${styles.swipeAction} ${styles.swipeArchive}`}>{chat.archived ? "Из архива" : "В архив"}</span>
        </div>
      ) : null}
    <button
      type="button"
      onClick={() => {
        if (onSelect) {
          onSelect();
          return;
        }
        // Предзагрузка ускоряет первый кадр, но не должна блокировать переход:
        // при медленной сети пользователь всё равно сразу видит выбранный чат.
        void prefetchNow();
        void navigate(openPath ?? `/chat/${chat.id}`);
      }}
      aria-current={active && !onSelect ? "page" : undefined}
      aria-pressed={onSelect ? !!selected : undefined}
      ref={rowButton}
      className={[styles.row, active && !onSelect ? styles.active : "", selected ? styles.selected : "", onMenu ? styles.withMore : ""].filter(Boolean).join(" ")}
      draggable={false}
    >
      {onSelect ? <span className={styles.selectionMark} aria-hidden="true"><Icon name={selected ? "CheckCircle2" : "Circle"} size={22} /></span> : null}
      {chat.isSaved ? (
        <span className={styles.saved}>
          <Icon name="Bookmark" size={24} />
        </span>
      ) : (
        <span className={styles.avatarWrap}>
          <Avatar
            size={54}
            quiet={isLowEndDevice()}
            eager
            name={chat.otherUser?.name ?? title}
            color={chat.otherUser?.avatarColor ?? chat.avatarColor}
            image={chat.otherUser?.avatarImage ?? chat.avatarImage}
            emoji={chat.otherUser ? chat.otherUser.avatarEmoji : !chat.avatarType || chat.avatarType === "emoji" ? chat.avatarEmoji : undefined}
            sticker={!chat.otherUser && chat.avatarType === "sticker"}
            online={chat.type === "dm" && !!chat.otherUser?.online}
          />
          {community ? (
            <span
              className={styles.communityBadge}
              role="button"
              tabIndex={-1}
              title={`Сообщество «${community.title}»`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                community.onOpen();
              }}
            >
              <Icon name="ChevronDown" size={11} />
            </span>
          ) : null}
        </span>
      )}
      <span className={styles.body}>
        <span className={styles.line}>
          {chat.secret ? (
            <span className={styles.lock} title="Секретный чат">
              <Icon name="Lock" size={13} />
            </span>
          ) : null}
          <span className={chat.secret ? `${styles.title} ${styles.secret}` : styles.title} translate="no">
            <EmojiText text={title} />
          </span>
          <span className={styles.titleBadges}>
            {verified ? (
              <span className={styles.verified} title="Аккаунт подтверждён администрацией Shalter">
                <Icon name="Verified" size={13} />
              </span>
            ) : null}
            {chat.otherUser?.isDeveloper ? (
              <span className={styles.verified} title="Разработчик Shalter">
                <Icon name="Code" size={13} />
              </span>
            ) : null}
            {chat.otherUser?.isPremium ? (
              <span className={styles.premium} title="Shalter Premium">
                <Icon name="Star" size={14} />
              </span>
            ) : null}
            <ProfileStatusBadge user={statusOf(chat)} size={15} />
            {chat.type === "dm" && chat.otherUser?.safetyLabel ? <SafetyBadge label={chat.otherUser.safetyLabel} mini /> : null}
          </span>
          <span className={styles.time}>{chat.lastMessage ? timeLabel(chat.lastMessage.createdAt) : ""}</span>
        </span>
        <span className={styles.line}>
          {/* Последнее сообщение с медиа — миниатюрой (кружок, фото, видео, голосовое, подарок). */}
          {!preview.draft && chat.lastMessage && chat.lastMessage.type !== "system" && chat.lastMessage.type !== "call" && hasMediaPreview(chat.lastMessage) ? (
            <MediaPreview className={styles.preview} message={chat.lastMessage} who={preview.who} />
          ) : (
            <span className={styles.preview} translate="no">
              {preview.draft ? <span className={styles.draft}>Черновик: </span> : null}
              {preview.who}
              <EmojiText text={preview.text} />
            </span>
          )}
          <span className={styles.badges}>
            {chat.pinned ? <Icon name="Pin" size={12} /> : null}
            {/* Как в Telegram: перечёркнутый динамик только у чатов без звука. */}
            {muted ? <Icon name="VolumeOff" size={12} className={styles.sound} /> : null}
            {chat.hasUnreadMention ? <span className={styles.mention}>@</span> : null}
            {chat.unreadCount > 0 ? (
              <span className={styles.unread}>{chat.unreadCount > 99 ? "99+" : String(chat.unreadCount)}</span>
            ) : chat.unread ? (
              <span className={`${styles.unread} ${styles.unreadMark}`} aria-label="Отмечен как непрочитанный" />
            ) : null}
          </span>
        </span>
      </span>
    </button>
      {onMenu ? (
        <button
          type="button"
          data-no-hold
          className={styles.more}
          title="Действия с чатом"
          aria-label="Действия с чатом"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            onMenu({ x: r.right - 8, y: r.bottom + 2 });
          }}
        >
          <Icon name="MoreVertical" size={18} />
        </button>
      ) : null}
    </div>
  );
}

/** Статус после имени — у собеседника в личке, у группы и канала свой (ProfileStatusBadge в chatListItem.js). */
function statusOf(chat: ChatSummary) {
  const who = (chat.type === "dm" ? chat.otherUser : chat) as { statusIcon?: unknown; statusName?: unknown; statusItems?: unknown } | null | undefined;
  return {
    statusIcon: typeof who?.statusIcon === "string" ? who.statusIcon : null,
    statusName: typeof who?.statusName === "string" ? who.statusName : null,
    statusItems: Array.isArray(who?.statusItems) ? who.statusItems as { id?: string; image: string; name?: string; active?: boolean }[] : undefined,
  };
}
