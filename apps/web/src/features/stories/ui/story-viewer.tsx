import { useQueryClient } from "@tanstack/react-query";
import { type CSSProperties, type PointerEvent, useCallback, useEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";

import { parseText } from "@/entities/message";
import { isServerModerator, type SelfUser } from "@/entities/session";
import { closeStoryViewer, framesOf, storyApi, type StoryAuthor, type StoryComment, storyQueries, type StoryViewerRequest } from "@/entities/story";
import { getAvatarImage, openUserProfile, ProfileStatusBadge } from "@/entities/user";

import { useWsEvent } from "@/shared/api";
import { errorText } from "@/shared/lib/error-text";
import { askConfirm, Avatar, Icon, toast } from "@/shared/ui";

import { sendStoryReply } from "../api/story-reply";
import { initViewer, viewerReducer } from "../model/viewer-state";

import styles from "./story-viewer.module.css";

const IMAGE_DURATION_MS = 5000;
const HOLD_MS = 220;
const SWIPE_MIN = 60;

function timeAgo(iso: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин`;
  return `${Math.floor(min / 60)} ч`;
}

/** «Палец вверх» лайка истории (THUMB_SVG в storyViewer.js). */
function Thumb() {
  return (
    <svg className={styles.thumb} viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d="M7 10.5V20H5a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1h2zm2.2-.3l3.6-5.4a1.4 1.4 0 0 1 2.5 1l-.7 3.7a.7.7 0 0 0 .7.8H19a2 2 0 0 1 2 2.3l-1 6A2 2 0 0 1 18 20H9.2z" />
    </svg>
  );
}

/** Просмотр историй поверх приложения — как openStoryViewer в public/js/components/storyViewer.js. */
export function StoryViewer({ request, me, onHashtag, onClose }: { request: StoryViewerRequest; me: SelfUser; onHashtag?: (tag: string) => void; onClose?: () => void }) {
  const [s, dispatch] = useReducer(viewerReducer, request, initViewer);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const overlayRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const gesture = useRef<{ id: number; x: number; y: number; started: number; action: "prev" | "next" } | null>(null);
  const [pressing, setPressing] = useState(false);
  const fillRef = useRef<HTMLDivElement>(null);
  const progressElapsed = useRef(0);
  const progressStartedAt = useRef<number | null>(null);
  const commentInputRef = useRef<HTMLInputElement>(null);
  const dismiss = useCallback(() => (onClose ? onClose() : closeStoryViewer()), [onClose]);

  // held — пауза удержанием или пробелом (шапка и подвал прячутся); typing — фокус в поле ответа или комментария.
  const [held, setHeld] = useState(false);
  const [controlsHovered, setControlsHovered] = useState(false);
  const [typing, setTyping] = useState(false);
  const [muted, setMuted] = useState(false);
  const [reply, setReply] = useState("");
  const [replyNote, setReplyNote] = useState<string | null>(null);
  const [commentText, setCommentText] = useState("");
  const [mediaFailed, setMediaFailed] = useState(false);
  const [mediaAttempt, setMediaAttempt] = useState(0);
  const [mediaReady, setMediaReady] = useState(false);
  const [burst, setBurst] = useState(0);

  const group = s.groups[s.gi];
  const frames = framesOf(group);
  const frame = frames[s.si];
  const story = frame?.story;
  const frameKey = frame ? `${frame.story.id}:${frame.index}` : "";
  const author = group?.user;
  const mine = !!story && (story.userId === me.id || author?.id === me.id || !!(author && "canManage" in author && author.canManage));
  const moderator = isServerModerator(me);
  const paneOpen = s.commentsOpen || s.viewersOpen;
  const isVideo = frame?.item.kind === "video";
  const isAttachment = !!frame && !["image", "video"].includes(frame.item.kind);
  // Не оставляем историю пустой навсегда, если WebView завис на загрузке медиа.
  useEffect(() => {
    if (!frame || isAttachment || mediaReady || mediaFailed) return;
    const timer = window.setTimeout(() => setMediaFailed(true), 20_000);
    return () => window.clearTimeout(timer);
  }, [frameKey, isAttachment, mediaAttempt, mediaFailed, mediaReady, frame]);
  // Не запускаем таймер до загрузки кадра; автору оставляем время на просмотр статистики,
  // а на компьютере кнопки можно спокойно нажать, не теряя историю из-за автоперехода.
  const playbackPaused = held || pressing || paneOpen || typing || controlsHovered;
  const running = !mine && !playbackPaused && (mediaReady || isAttachment);

  const changed = () => {
    void queryClient.invalidateQueries({ queryKey: storyQueries.baseKey });
    request.onChanged?.();
  };
  const attachmentAction = async (action: "vote" | "toggle", optionIndex: number) => {
    if (!story || !frame) return;
    try {
      const { story: updated } = await storyApi.attachmentAction(story.id, frame.index, action, optionIndex);
      dispatch({ type: "patchStory", storyId: story.id, patch: updated });
    } catch (err) {
      toast(errorText(err, "Не удалось изменить вложение"), { error: true });
    }
  };

  const gone = s.done || !frame;
  useEffect(() => {
    if (gone) dismiss();
  }, [dismiss, gone]);

  // Таймер истории не зависит от CSS animationend: энергосбережение и reduced-motion
  // могут сокращать CSS-анимации до 0.001 ms. При паузе сохраняем оставшееся время.
  useEffect(() => {
    progressElapsed.current = 0;
    progressStartedAt.current = null;
  }, [frameKey]);

  useEffect(() => {
    if (!running || isVideo) return;
    const startedAt = performance.now();
    progressStartedAt.current = startedAt;
    const remaining = Math.max(0, IMAGE_DURATION_MS - progressElapsed.current);
    const timer = window.setTimeout(() => {
      progressElapsed.current = IMAGE_DURATION_MS;
      progressStartedAt.current = null;
      dispatch({ type: "next" });
    }, remaining);
    return () => {
      window.clearTimeout(timer);
      if (progressStartedAt.current !== null) {
        progressElapsed.current = Math.min(IMAGE_DURATION_MS, progressElapsed.current + performance.now() - progressStartedAt.current);
        progressStartedAt.current = null;
      }
    };
  }, [frameKey, isVideo, running]);

  // Фокус — в просмотр: иначе он оставался на кружке в полосе, и пробел открыл бы второй просмотр.
  useEffect(() => overlayRef.current?.focus(), []);

  // Новый кадр — поля и пауза с чистого листа.
  const [shownKey, setShownKey] = useState(frameKey);
  if (shownKey !== frameKey) {
    setShownKey(frameKey);
    setHeld(false);
    setPressing(false);
    setTyping(false);
    setMediaReady(false);
    setMediaFailed(false);
    setMediaAttempt(0);
    setReply("");
    setReplyNote(null);
    setCommentText("");
  }

  // Просмотрено: отмечаем у себя сразу, на сервере — следом (markViewedIfNeeded).
  const storyId = story?.id;
  useEffect(() => {
    if (!story || story.expired || story.viewed || mine) return;
    dispatch({ type: "patchStory", storyId: story.id, patch: { viewed: true } });
    storyApi.view(story.id).then(changed, () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- один раз на историю
  }, [storyId]);

  useEffect(() => {
    const video = videoRef.current;
    const audio = audioRef.current;
    for (const media of [video, audio]) {
      if (!media) continue;
      if (playbackPaused || !mediaReady) {
        media.pause();
      } else {
        // Не пытаемся запускать ещё не декодированный файл: на мобильных браузерах
        // такой play() часто отклоняется и видео остаётся на постере до ручного тапа.
        void media.play()?.catch(() => {
          if (media === video && videoRef.current === video && !video.muted) setMuted(true);
        });
      }
    }
  }, [frameKey, mediaAttempt, mediaReady, playbackPaused, muted]);

  // Клавиатура телефона поднимает подвал (--kb), как onViewport в storyViewer.js.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onViewport = () => overlayRef.current?.style.setProperty("--kb", `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
    onViewport();
    vv.addEventListener("resize", onViewport);
    vv.addEventListener("scroll", onViewport);
    return () => {
      vv.removeEventListener("resize", onViewport);
      vv.removeEventListener("scroll", onViewport);
    };
  }, []);

  // Клавиши — как onKey: Esc, стрелки, пробел. Поля ввода и окна поверх (подтверждение) — свои.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t !== document.body && !overlayRef.current?.contains(t)) return;
      // В поле ответа Esc сначала уводит фокус (история снова идёт), второй Esc — закрывает.
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") {
        if (e.key === "Escape") t.blur();
        return;
      }
      if (e.key === "Escape") dismiss();
      else if (e.key === "ArrowRight") dispatch({ type: "next" });
      else if (e.key === "ArrowLeft") dispatch({ type: "prev" });
      else if (e.key === " " && !e.repeat && !t.closest("button, audio")) {
        e.preventDefault();
        setHeld((h) => !h);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [dismiss]);

  useWsEvent("story:deleted", ({ storyId: id }) => {
    if (!s.groups.some((g) => g.stories.some((st) => st.id === id))) return;
    dispatch({ type: "drop", storyId: id });
    request.onChanged?.();
  });
  useWsEvent("story:liked", ({ storyId: id, likeCount }) => dispatch({ type: "patchStory", storyId: id, patch: { likeCount } }));
  useWsEvent("story:commented", ({ storyId: id, comment }) => dispatch({ type: "comment", storyId: id, comment }));
  useWsEvent("story:comment-updated", ({ storyId: id, comment }) => dispatch({ type: "commentPatch", storyId: id, commentId: comment.id, patch: comment }));
  useWsEvent("story:comment-deleted", ({ storyId: id, commentId }) => dispatch({ type: "commentRemoved", storyId: id, commentId }));
  useWsEvent("story:comment-liked", ({ storyId: id, commentId, likeCount, likedByIds }) => dispatch({ type: "commentPatch", storyId: id, commentId, patch: { likeCount, likedByIds } }));

  if (!group || !frame || !story || !author) return null;

  const openAuthor = (who: { id: string; isChannel?: boolean } | null | undefined) => {
    if (!who?.id) return;
    dismiss();
    if (who.isChannel || who.id.startsWith("c_")) navigate(`/chat/${who.id}`);
    else openUserProfile(who.id);
  };

  const toggleComments = () => {
    if (!s.commentsOpen && s.comments === null) {
      const id = story.id;
      storyApi.comments(id).then(
        ({ comments }) => dispatch({ type: "comments", storyId: id, comments }),
        () => dispatch({ type: "comments", storyId: id, comments: [] })
      );
    }
    dispatch({ type: "toggleComments" });
  };

  const toggleViewers = () => {
    if (!s.viewersOpen && s.viewers === null) {
      const id = story.id;
      storyApi.viewers(id).then(
        ({ viewers }) => dispatch({ type: "viewers", storyId: id, viewers }),
        () => dispatch({ type: "viewers", storyId: id, viewers: [] })
      );
    }
    dispatch({ type: "toggleViewers" });
  };

  const toggleLike = async () => {
    if (story.expired) return;
    const before = { liked: !!story.liked, likeCount: story.likeCount ?? 0 };
    const liked = !before.liked;
    dispatch({ type: "patchStory", storyId: story.id, patch: { liked, likeCount: before.likeCount + (liked ? 1 : -1) } });
    if (liked) setBurst((n) => n + 1);
    try {
      const res = await storyApi.like(story.id);
      dispatch({ type: "patchStory", storyId: story.id, patch: { liked: res.liked, likeCount: res.likeCount } });
    } catch {
      dispatch({ type: "patchStory", storyId: story.id, patch: before });
    }
  };

  const editing = s.editingCommentId ? s.comments?.find((c) => c.id === s.editingCommentId) : null;

  const sendComment = async () => {
    const clean = commentText.trim();
    if (!clean) return;
    const id = story.id;
    if (editing) {
      try {
        const { comment } = await storyApi.editComment(id, editing.id, clean);
        dispatch({ type: "commentPatch", storyId: id, commentId: comment.id, patch: comment });
        dispatch({ type: "editComment", commentId: null });
        setCommentText("");
      } catch (err) {
        toast(errorText(err, "Не удалось сохранить комментарий"), { error: true });
      }
      return;
    }
    setCommentText("");
    try {
      const { comment } = await storyApi.addComment(id, clean, s.replyTo?.id ?? null);
      dispatch({ type: "comment", storyId: id, comment });
      dispatch({ type: "replyTo", to: null });
    } catch (err) {
      setCommentText(clean);
      toast(errorText(err, "Не удалось отправить комментарий"), { error: true });
    }
  };

  const toggleCommentLike = async (c: StoryComment) => {
    const id = story.id;
    const liked = (c.likedByIds ?? []).includes(me.id);
    const apply = (val: boolean) => {
      const ids = new Set(c.likedByIds ?? []);
      if (val) ids.add(me.id);
      else ids.delete(me.id);
      dispatch({ type: "commentPatch", storyId: id, commentId: c.id, patch: { likedByIds: [...ids], likeCount: ids.size } });
    };
    apply(!liked);
    try {
      const res = await storyApi.likeComment(id, c.id);
      dispatch({ type: "commentPatch", storyId: id, commentId: c.id, patch: { likedByIds: res.comment.likedByIds, likeCount: res.comment.likeCount } });
    } catch {
      apply(liked);
    }
  };

  const removeComment = async (c: StoryComment) => {
    const id = story.id;
    const question = c.userId === me.id ? "Удалить комментарий?" : `Удалить комментарий ${c.author?.name ?? "пользователя"}?`;
    if (!(await askConfirm(question, { okLabel: "Удалить", danger: true }))) return;
    try {
      await storyApi.removeComment(id, c.id);
      dispatch({ type: "commentRemoved", storyId: id, commentId: c.id });
    } catch (err) {
      toast(errorText(err, "Не удалось удалить комментарий"), { error: true });
    }
  };

  const sendReply = async () => {
    const text = reply.trim();
    if (!text) return;
    setReply("");
    try {
      await sendStoryReply(author, text, { url: frame.item.url ?? story.url, kind: frame.item.kind === "video" ? "video" : "image", createdAt: story.createdAt });
      setReplyNote("Отправлено ✓");
      setTimeout(() => setReplyNote(null), 2000);
    } catch (err) {
      setReplyNote(errorText(err, "Не удалось отправить"));
    }
  };

  const deleteStory = async () => {
    setHeld(true);
    const count = story.items?.length ?? 1;
    const question = !mine
      ? `Удалить чужую историю «${author.name}» за нарушение правил? Автору придёт уведомление.`
      : count > 1
        ? `Удалить историю целиком — все ${count} кадра?`
        : "Удалить историю?";
    if (!(await askConfirm(question, { okLabel: "Удалить", danger: true }))) return setHeld(false);
    try {
      await storyApi.remove(story.id);
    } catch (err) {
      toast(errorText(err, "Не удалось удалить историю"), { error: true });
      return setHeld(false);
    }
    dispatch({ type: "drop", storyId: story.id });
    changed();
  };

  const endGesture = (event: PointerEvent) => {
    const start = gesture.current;
    if (start?.id !== event.pointerId) return null;
    gesture.current = null;
    setPressing(false);
    return start;
  };

  const startGesture = (event: PointerEvent<HTMLDivElement>, action: "prev" | "next") => {
    if (!event.isPrimary || event.button !== 0 || gesture.current) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, started: Date.now(), action };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setPressing(true);
  };

  const finishGesture = (event: PointerEvent<HTMLDivElement>) => {
    const start = endGesture(event);
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > Math.abs(dy) * 1.4) {
      dispatch({ type: dx < 0 ? "nextGroup" : "prevGroup" });
    } else if (Date.now() - start.started < HOLD_MS && Math.hypot(dx, dy) < 15) {
      dispatch({ type: start.action });
    }
  };

  const replyPlaceholder = replyNote ?? `Ответить ${author.name}…`;
  const viewsCount = story.viewedByIds?.length ?? s.viewers?.length ?? 0;

  const likeButton =
    (!mine || (author && "isChannel" in author && author.isChannel)) && !story.expired ? (
      <button type="button" className={story.liked ? `${styles.pill} ${styles.liked}` : styles.pill} title={story.liked ? "Убрать лайк" : "Нравится"} aria-label={story.liked ? "Убрать лайк" : "Нравится"} onClick={() => void toggleLike()}>
        <span key={burst} className={burst ? `${styles.heart} ${styles.pop}` : styles.heart}>
          <Thumb />
        </span>
        {story.likeCount ? ` ${story.likeCount}` : ""}
        {/* Это не элемент массива: key здесь создавал предупреждение и
            лишнюю пересборку при каждом лайке. */}
        {burst ? <Particles /> : null}
      </button>
    ) : story.likeCount ? (
      <span className={styles.likeCount}>
        <Thumb /> {story.likeCount}
      </span>
    ) : null;

  const commentsButton = (
    <button type="button" className={styles.pill} title="Комментарии" aria-label="Комментарии" aria-expanded={s.commentsOpen} onClick={toggleComments}>
      <Icon name="MessageSquare" size={18} />
      {s.comments ? ` ${s.comments.length}` : ""}
    </button>
  );

  const freeze = { onFocus: () => setTyping(true), onBlur: () => setTyping(false) };

  return createPortal(
    <div ref={overlayRef} className={(held || pressing) ? `${styles.overlay} ${styles.paused}` : styles.overlay} role="dialog" aria-modal="true" aria-label="История" tabIndex={-1}>
      <div className={styles.shell}>
        <div className={styles.progressRow}>
          {frames.map((f, i) => (
            <div key={`${f.story.id}:${f.index}`} className={styles.progressBar}>
              {i < s.si ? (
                <div className={`${styles.fill} ${styles.fillDone}`} />
              ) : i === s.si ? (
                isVideo ? (
                  <div ref={fillRef} className={`${styles.fill} ${styles.fillVideo}`} />
                ) : (
                  <div
                    key={frameKey}
                    className={`${styles.fill} ${styles.fillRun}`}
                    style={{ animationDuration: `${IMAGE_DURATION_MS}ms`, animationPlayState: running ? "running" : "paused" }}
                  />
                )
              ) : (
                <div className={styles.fill} />
              )}
            </div>
          ))}
        </div>

        <div className={styles.header}>
          <button type="button" className={styles.authorLink} title={"isChannel" in author ? "Открыть канал" : "Открыть профиль"} onClick={() => openAuthor(asWho(author))}>
            <Avatar name={author.name ?? ""} color={author.avatarColor} image={getAvatarImage(author)} emoji={author.avatarEmoji} size={32} eager />
          </button>
          <div className={styles.titles}>
            <p className={`${styles.name} ${styles.nameLink}`} onClick={() => openAuthor(asWho(author))}>
              {author.name}
              <ProfileStatusBadge user={{ ...(author as StoryAuthor & { statusIcon?: string | null; statusName?: string | null }), name: author.name ?? undefined }} size={15} />
            </p>
            <p className={styles.time}>{timeAgo(story.createdAt)}</p>
          </div>
          <div className={styles.headerActions}>
            <button type="button" className={styles.headerButton} title={held ? "Продолжить историю" : "Остановить историю"} aria-label={held ? "Продолжить историю" : "Остановить историю"} onClick={() => setHeld((value) => !value)}>
              <Icon name={held ? "Play" : "Pause"} size={18} />
            </button>
            {isVideo ? (
              <button type="button" className={styles.headerButton} title={muted ? "Включить звук" : "Выключить звук"} aria-label={muted ? "Включить звук" : "Выключить звук"} onClick={() => setMuted((m) => !m)}>
                <Icon name={muted ? "BellOff" : "Bell"} size={18} />
              </button>
            ) : null}
            {mine || moderator ? (
              <button type="button" className={styles.headerButton} title={mine ? "Удалить" : "Удалить (модерация)"} aria-label={mine ? "Удалить" : "Удалить (модерация)"} onClick={() => void deleteStory()}>
                <Icon name="Trash" size={18} />
              </button>
            ) : null}
            <button type="button" className={styles.headerButton} title="Закрыть" aria-label="Закрыть" onClick={dismiss}>
              <Icon name="X" size={20} />
            </button>
          </div>
        </div>

        {mediaFailed ? (
          <div className={`${styles.media} ${styles.processing}`}>
            <p>{isVideo ? "Видео не загрузилось" : "Картинка не загрузилась"}</p>
            <button type="button" className={styles.pill} onClick={() => {
              setMediaReady(false);
              setMediaFailed(false);
              setMediaAttempt((attempt) => attempt + 1);
            }}>
              Повторить загрузку
            </button>
          </div>
        ) : isVideo ? (
          <video
            key={`${frameKey}:${mediaAttempt}`}
            ref={videoRef}
            className={styles.media}
            src={frame.item.previewUrl || frame.item.url}
            poster={frame.item.posterUrl}
            preload="metadata"
            playsInline
            muted={muted}
            loop={mine}
            onLoadedData={() => setMediaReady(true)}
            onCanPlay={() => setMediaReady(true)}
            onEnded={() => { if (!mine) dispatch({ type: "next" }); }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (fillRef.current && Number.isFinite(v.duration) && v.duration > 0) {
                fillRef.current.style.width = `${(v.currentTime / v.duration) * 100}%`;
              }
            }}
            onError={(e) => {
              const video = e.currentTarget;
              const original = frame.item.url || story.url;
              if (frame.item.previewUrl && original && video.getAttribute("src") === frame.item.previewUrl && original !== frame.item.previewUrl) {
                video.src = original;
                if (!playbackPaused) void video.play()?.catch(() => {});
              } else {
                setMediaFailed(true);
              }
            }}
          />
        ) : isAttachment ? (
          <StoryAttachment item={frame.item} onAction={(action, index) => void attachmentAction(action, index)} />
        ) : (
          <img
            key={`${frameKey}:${mediaAttempt}`}
            className={styles.media}
            src={frame.item.url || story.url}
            alt=""
            decoding="async"
            onLoad={() => setMediaReady(true)}
            onError={() => setMediaFailed(true)}
          />
        )}
        {!isAttachment && !mediaFailed && !mediaReady ? (
          <div className={styles.mediaLoading} role="status" aria-label="Медиа загружается">
            <span className={styles.spinner} />
          </div>
        ) : null}
        {frame.item.audioUrl ? (
          <audio
            key={frameKey}
            ref={audioRef}
            className={styles.storyAudio}
            src={frame.item.audioUrl}
            controls
            loop
            onPointerDown={(e) => e.stopPropagation()}
          />
        ) : null}

        <div className={styles.tapZones} onPointerUp={finishGesture} onPointerCancel={endGesture} onLostPointerCapture={endGesture}>
          <div className={styles.tapZone} onPointerDown={(event) => startGesture(event, "prev")} />
          <div className={styles.tapZone} onPointerDown={(event) => startGesture(event, "next")} />
        </div>

        <div
          className={styles.sideActions}
          aria-label="Действия с историей"
          onPointerEnter={(event) => { if (event.pointerType === "mouse") setControlsHovered(true); }}
          onPointerLeave={(event) => { if (event.pointerType === "mouse") setControlsHovered(false); }}
        >
          {likeButton}
          {commentsButton}

        </div>

        <div
          className={styles.footer}
          onPointerEnter={(event) => { if (event.pointerType === "mouse") setControlsHovered(true); }}
          onPointerLeave={(event) => { if (event.pointerType === "mouse") setControlsHovered(false); }}
        >
          {mine ? (
            <button type="button" className={styles.pill} aria-expanded={s.viewersOpen} onClick={toggleViewers}>
              <Icon name="Users" size={16} /> {viewsCount} просмотров
            </button>
          ) : s.commentsOpen ? null : (
            <>
              <input
                className={styles.replyInput}
                aria-label={replyPlaceholder}
                placeholder={replyPlaceholder}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void sendReply();
                  e.stopPropagation();
                }}
                {...freeze}
              />
              <button type="button" className={styles.sendButton} aria-label="Отправить" onClick={() => void sendReply()}>
                <Icon name="Send" size={18} />
              </button>
            </>
          )}
        </div>

        {mine && s.viewersOpen ? (
          <div className={styles.panel}>
            <p className={styles.panelTitle}>{s.viewers === null ? "Загружаем…" : s.viewers.length ? "Смотрели" : "Пока никто не смотрел"}</p>
            {(s.viewers ?? []).map((u, index) => (
              <button key={`${u.id}:${index}`} type="button" className={styles.viewerRow} title="Открыть профиль" onClick={() => openAuthor(u)}>
                <Avatar name={u.name ?? ""} color={u.avatarColor} image={getAvatarImage(u)} emoji={u.avatarEmoji} size={30} />
                <span>{u.name}</span>
              </button>
            ))}
          </div>
        ) : null}

        {s.commentsOpen ? (
          <div className={`${styles.panel} ${styles.commentsPanel}`}>
            <div className={styles.commentsHeader}>
              <strong>Комментарии</strong>
              <button type="button" className={styles.commentClose} title="Закрыть комментарии" aria-label="Закрыть комментарии" onClick={() => dispatch({ type: "toggleComments" })}>
                <Icon name="X" size={17} />
              </button>
            </div>
            <div className={styles.commentsList}>
              {s.comments === null ? <p className={styles.panelTitle}>Загружаем…</p> : !s.comments.length ? <p className={styles.panelTitle}>Пока нет комментариев</p> : null}
              {threaded(s.comments ?? []).map(({ comment: c, isReply }) => (
                <CommentRow
                  key={c.id}
                  comment={c}
                  isReply={isReply}
                  meId={me.id}
                  editing={c.id === s.editingCommentId}
                  canDelete={c.userId === me.id || mine || moderator}
                  onAuthor={() => openAuthor({ id: c.author?.id ?? c.userId })}
                  onLike={() => void toggleCommentLike(c)}
                  onReply={() => {
                    dispatch({ type: "replyTo", to: { id: c.parentId ?? c.id, author: c.author } });
                    commentInputRef.current?.focus();
                  }}
                  onEdit={() => {
                    dispatch({ type: "editComment", commentId: c.id });
                    setCommentText(c.text);
                    commentInputRef.current?.focus();
                  }}
                  onDelete={() => void removeComment(c)}
                  onHashtag={onHashtag}
                />
              ))}
            </div>
            {editing ? (
              <div className={styles.editingBar}>
                <Icon name="Edit" size={13} />
                <span className={styles.editingText}>Изменение: {editing.text}</span>
                <button type="button" className={styles.commentAction} title="Отменить" aria-label="Отменить" onClick={() => (dispatch({ type: "editComment", commentId: null }), setCommentText(""))}>
                  <Icon name="X" size={14} />
                </button>
              </div>
            ) : s.replyTo ? (
              <div className={styles.editingBar}>
                <Icon name="MessageSquare" size={13} />
                <span className={styles.editingText}>Ответ {s.replyTo.author?.name ?? "пользователю"}</span>
                <button type="button" className={styles.commentAction} title="Отменить" aria-label="Отменить" onClick={() => dispatch({ type: "replyTo", to: null })}>
                  <Icon name="X" size={14} />
                </button>
              </div>
            ) : null}
            <div className={styles.compose}>
              <input
                ref={commentInputRef}
                className={styles.commentInput}
                aria-label={editing ? "Изменить комментарий" : "Комментарий"}
                placeholder={editing ? "Изменить комментарий…" : "Комментарий…"}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void sendComment();
                  if (e.key === "Escape" && editing) {
                    dispatch({ type: "editComment", commentId: null });
                    setCommentText("");
                  }
                  e.stopPropagation();
                }}
                {...freeze}
              />
              <button type="button" className={styles.sendButton} aria-label="Отправить комментарий" onClick={() => void sendComment()}>
                <Icon name="Send" size={16} />
              </button>
            </div>
          </div>
        ) : null}
      </div>
      {s.gi > 0 ? (
        <button type="button" className={`${styles.nav} ${styles.navPrev}`} aria-label="Предыдущие истории" onClick={() => dispatch({ type: "prevGroup" })}>
          <Icon name="ChevronLeft" size={22} />
        </button>
      ) : null}
      {s.gi < s.groups.length - 1 ? (
        <button type="button" className={`${styles.nav} ${styles.navNext}`} aria-label="Следующие истории" onClick={() => dispatch({ type: "nextGroup" })}>
          <Icon name="ChevronRight" size={22} />
        </button>
      ) : null}
    </div>,
    document.body
  );
}

function StoryAttachment({ item, onAction }: { item: { kind: string; meta?: Record<string, unknown> }; onAction: (action: "vote" | "toggle", index: number) => void }) {
  const meta = item.meta ?? {};
  if (item.kind === "poll") {
    const options = Array.isArray(meta.options) ? meta.options.filter((v): v is string => typeof v === "string") : [];
    const votes = Array.isArray(meta.votes) ? meta.votes : [];
    return <div className={styles.attachmentCard}><span className={styles.attachmentIcon}>?</span><h2>{String(meta.question ?? "Опрос")}</h2>{options.map((option, index) => <button type="button" key={`${option}-${index}`} className={styles.attachmentOption} onClick={() => onAction("vote", index)}>{option} <small>{typeof votes[index] === "number" ? votes[index] : 0}</small></button>)}</div>;
  }
  if (item.kind === "checklist") {
    const values = Array.isArray(meta.items) ? meta.items.filter((v): v is { text?: unknown; done?: unknown } => !!v && typeof v === "object") : [];
    return <div className={styles.attachmentCard}><span className={styles.attachmentIcon}>✓</span><h2>{String(meta.title ?? "Чек-лист")}</h2>{values.map((value, index) => <button type="button" key={index} className={styles.attachmentOption} onClick={() => onAction("toggle", index)}>{value.done ? "✓" : "○"} {String(value.text ?? "")}</button>)}</div>;
  }
  return <div className={styles.attachmentCard}><span className={styles.attachmentIcon}>📎</span><h2>{String(meta.title ?? "Вложение")}</h2></div>;
}

const asWho = (author: StoryAuthor) => ({ id: author.id, isChannel: "isChannel" in author ? author.isChannel : false });

/** Ветки: верхний комментарий, под ним ответы на него. */
function threaded(all: StoryComment[]) {
  return all
    .filter((c) => !c.parentId)
    .flatMap((top) => [{ comment: top, isReply: false }, ...all.filter((c) => c.parentId === top.id).map((comment) => ({ comment, isReply: true }))]);
}

/** Россыпь 👍 над кнопкой лайка (burstLike). */
function Particles() {
  const [items] = useState(() => Array.from({ length: 6 }, () => ({ dx: (Math.random() * 2 - 1) * 44, rot: (Math.random() * 2 - 1) * 50 })));
  return items.map((p, i) => (
    <span key={i} className={styles.particle} style={{ "--dx": `${p.dx}px`, "--rot": `${p.rot}deg`, animationDelay: `${i * 0.03}s` } as CSSProperties} aria-hidden="true">
      👍
    </span>
  ));
}

/** #тег в комментарии к истории — кликабельный. */
function StoryHashtagLink({ tag, onHashtag }: { tag: string; onHashtag?: (tag: string) => void }) {
  if (!onHashtag) return <span className={`${styles.commentText} ${styles.hashtag}`}>{tag}</span>;
  return (
    <button
      type="button"
      className={`${styles.commentText} ${styles.hashtag} ${styles.hashtagButton}`}
      onClick={(e) => {
        e.stopPropagation();
        onHashtag(tag);
      }}
    >
      {tag}
    </button>
  );
}

/** Текст комментария с разбором хештегов (как MessageText). */
function StoryCommentText({ text, onHashtag }: { text: string; onHashtag?: (tag: string) => void }) {
  const blocks = parseText(text);
  return (
    <span className={styles.block}>
      {blocks.map((block) => {
        if (block.kind !== "line") return null;
        return block.inline.map((item, i) => {
          if (item.kind === "hashtag") return <StoryHashtagLink key={i} tag={item.text} onHashtag={onHashtag} />;
          if (item.kind === "text") return <span key={i}>{item.text}</span>;
          return null;
        });
      })}
    </span>
  );
}

type CommentRowProps = {
  comment: StoryComment;
  isReply: boolean;
  meId: string;
  editing: boolean;
  canDelete: boolean;
  onAuthor: () => void;
  onLike: () => void;
  onReply: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onHashtag?: (tag: string) => void;
};

function CommentRow({
  comment: c,
  isReply,
  meId,
  editing,
  canDelete,
  onAuthor,
  onLike,
  onReply,
  onEdit,
  onDelete,
  onHashtag,
}: CommentRowProps) {
  const liked = (c.likedByIds ?? []).includes(meId);
  return (
    <div className={[styles.commentRow, editing ? styles.commentEditing : "", isReply ? styles.commentReply : ""].filter(Boolean).join(" ")}>
      <button type="button" className={styles.authorLink} title="Открыть профиль" onClick={onAuthor}>
        <Avatar name={c.author?.name ?? "?"} color={c.author?.avatarColor} image={getAvatarImage(c.author)} emoji={c.author?.avatarEmoji} size={26} />
      </button>
      <div className={styles.commentBody}>
        <span className={`${styles.commentAuthor} ${styles.nameLink}`} onClick={onAuthor}>
          {c.author?.name ?? "Пользователь"}
        </span>
        <span className={styles.commentText}>
          <StoryCommentText text={c.text} onHashtag={onHashtag} />
          {c.editedAt ? <span className={styles.edited}> · изм.</span> : null}
        </span>
        <div className={styles.commentMeta}>
          <button type="button" className={liked ? `${styles.commentLike} ${styles.commentLiked}` : styles.commentLike} title={liked ? "Убрать лайк" : "Нравится"} onClick={onLike}>
            <span>{liked ? "❤️" : "🤍"}</span>
            {c.likeCount ? <span className={styles.commentLikeCount}> {c.likeCount}</span> : null}
          </button>
          <button type="button" className={styles.commentLike} onClick={onReply}>
            Ответить
          </button>
        </div>
      </div>
      <div className={styles.commentActions}>
        {c.userId === meId ? (
          <button type="button" className={styles.commentAction} title="Изменить" onClick={onEdit}>
            <Icon name="Edit" size={14} />
          </button>
        ) : null}
        {canDelete ? (
          <button type="button" className={`${styles.commentAction} ${styles.danger}`} title="Удалить" onClick={onDelete}>
            <Icon name="Trash" size={14} />
          </button>
        ) : null}
      </div>
    </div>
  );
}
