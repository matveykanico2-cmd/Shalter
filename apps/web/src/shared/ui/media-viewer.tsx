import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { copyText } from "../lib/clipboard";
import { notifyDownloadStart, notifyMediaError } from "../lib/media/download-notify";

import { Icon } from "./icon";
import styles from "./media-viewer.module.css";

export type ViewerItem = {
  kind: "image" | "video";
  url: string;
  name?: string;
  thumbUrl?: string;
  /** Видео: «Скачать оригинал», если показана сжатая копия. */
  originalUrl?: string;
  /** Запасной адрес видео (оригинал), если копия не играет. */
  fallbackUrl?: string;
  author?: string;
  time?: string;
  caption?: string;
};

type Props = {
  items: readonly ViewerItem[];
  index: number;
  /** Чат с запретом сохранения — без скачивания. */
  canDownload?: boolean;
  onClose: () => void;
};

const MAX_ZOOM = 5;
// A stalled WebView decoder/network request must not leave the viewer spinning forever.
const MEDIA_STALL_TIMEOUT_MS = 20_000;
type Load = "loading" | "ready" | "failed";

function constrainedConnection() {
  if (typeof navigator === "undefined") return false;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return connection?.saveData === true || /^(slow-2g|2g)$/.test(connection?.effectiveType ?? "") || (memory != null && memory <= 2);
}

/**
 * Просмотр фото и видео — как openMediaViewer в public/js/components/mediaViewer.js:
 * листание стрелками, кнопками и свайпом, свайп вниз и Escape закрывают, колесо, двойной
 * клик и щипок увеличивают; пока грузится оригинал — миниатюра из ленты.
 */
export function MediaViewer({ items, index, canDownload = true, onClose }: Props) {
  const [at, setAt] = useState(() => Math.min(Math.max(index, 0), items.length - 1));
  const [load, setLoad] = useState<Load>("loading");
  const [attempt, setAttempt] = useState(0);
  const [videoPosition, setVideoPosition] = useState({ current: 0, duration: 0 });
  const [view, setView] = useState({ scale: 1, tx: 0, ty: 0 });
  const media = useRef<HTMLImageElement & HTMLVideoElement>(null);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearStallTimer = useCallback(() => {
    if (stallTimer.current) clearTimeout(stallTimer.current);
    stallTimer.current = null;
  }, []);
  useEffect(() => () => {
    if (stallTimer.current) clearTimeout(stallTimer.current);
    stallTimer.current = null;
  }, []);
  const gestureAt = useRef(0);
  const item = items[at];

  // Initial media requests can stall before browsers emit error/waiting/stalled.
  // Bound both image and video loads so the viewer always offers a retry action.
  useEffect(() => {
    if (!item || load !== "loading" || stallTimer.current) return;
    stallTimer.current = setTimeout(() => {
      const element = media.current;
      if (item.kind === "video") {
        if (element && element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) setLoad("failed");
      } else if (element && (!(element as HTMLImageElement).complete || !(element as HTMLImageElement).naturalWidth)) {
        setLoad("failed");
      }
      stallTimer.current = null;
    }, MEDIA_STALL_TIMEOUT_MS);
    return clearStallTimer;
  }, [at, attempt, clearStallTimer, item?.kind, load]);

  // Единый прогресс видео в просмотрщике: синхронизируется с реальным media element.
  useEffect(() => {
    const el = media.current;
    if (!el || item?.kind !== "video") {
      setVideoPosition({ current: 0, duration: 0 });
      return;
    }
    const sync = () => setVideoPosition({
      current: Number.isFinite(el.currentTime) ? el.currentTime : 0,
      duration: Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0,
    });
    const events = ["timeupdate", "durationchange", "loadedmetadata", "seeking", "seeked", "play", "pause", "ended"] as const;
    events.forEach((event) => el.addEventListener(event, sync));
    sync();
    return () => events.forEach((event) => el.removeEventListener(event, sync));
  }, [at, attempt, item?.kind]);

  const seekVideo = (clientX: number, target: HTMLElement) => {
    const el = media.current;
    const duration = Number.isFinite(el?.duration) && (el?.duration ?? 0) > 0 ? el!.duration : 0;
    const rect = target.getBoundingClientRect();
    if (!el || !duration || !rect.width) return;
    el.currentTime = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * duration;
  };

  // Подготавливаем только соседние элементы. Так следующий кадр открывается
  // сразу, но просмотрщик не создаёт десятки декодеров на больших альбомах.
  useEffect(() => {
    // На 2G/Save-Data и слабых устройствах не скачиваем соседние оригиналы:
    // миниатюра уже есть в сообщении, а оригинал нужен только после выбора.
    if (constrainedConnection()) return;
    const near = [items[at - 1], items[at + 1]].filter((value): value is ViewerItem => Boolean(value));
    const images = near.filter((value) => value.kind === "image").map((value) => {
      const image = new Image();
      image.decoding = "async";
      image.fetchPriority = "low";
      image.src = value.url;
      return image;
    });
    return () => images.forEach((image) => { image.src = ""; });
  }, [at, items]);

  const go = useCallback(
    (delta: number) => {
      const next = at + delta;
      if (next < 0 || next >= items.length) return;
      clearStallTimer();
      setAt(next);
      setLoad("loading");
      setAttempt(0);
      setView({ scale: 1, tx: 0, ty: 0 });
    },
    [at, clearStallTimer, items.length]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && items.length > 1 && !e.altKey) {
        e.stopPropagation();
        e.preventDefault();
        go(e.key === "ArrowLeft" ? -1 : 1);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [go, items.length, onClose]);

  const zoomTo = (next: number, cx: number, cy: number) => {
    const el = media.current;
    if (!el) return;
    setView((v) => {
      const scale = Math.max(1, Math.min(MAX_ZOOM, next));
      if (scale === 1) return { scale: 1, tx: 0, ty: 0 };
      const rect = el.getBoundingClientRect();
      const k = scale / v.scale;
      const ox = cx - (rect.left + rect.width / 2);
      const oy = cy - (rect.top + rect.height / 2);
      return { scale, tx: v.tx - ox * (k - 1), ty: v.ty - oy * (k - 1) };
    });
  };

  // Жесты: щипок — масштаб, перетаскивание увеличенного — сдвиг, свайп — листать или закрыть.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; scale: number; cx: number; cy: number } | null>(null);
  const pan = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const onPointerDown = (e: PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: view.scale, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      swipe.current = null;
      pan.current = null;
    } else if (view.scale > 1) {
      pan.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
    } else if (e.pointerType !== "mouse") {
      swipe.current = { x: e.clientX, y: e.clientY };
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const p = pinch.current;
      zoomTo(p.scale * (Math.hypot(a.x - b.x, a.y - b.y) / p.dist), p.cx, p.cy);
    } else if (pan.current) {
      const p = pan.current;
      setView((v) => ({ ...v, tx: p.tx + (e.clientX - p.x), ty: p.ty + (e.clientY - p.y) }));
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const s = swipe.current;
    if (pan.current || pinch.current || (s && Math.abs(e.clientX - s.x) > 8)) gestureAt.current = Date.now();
    if (pointers.current.size < 2) pinch.current = null;
    if (pan.current) {
      pan.current = null;
      return;
    }
    if (!s) return;
    swipe.current = null;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    // Как в Telegram: свайп вниз — закрыть, вбок — листать.
    if (view.scale === 1 && dy > 90 && Math.abs(dy) > Math.abs(dx)) onClose();
    else if (view.scale === 1 && Math.abs(dx) > 60) go(dx < 0 ? 1 : -1);
  };

  if (!item) return null;
  const sources = [...new Set([item.url, item.kind === "video" ? item.fallbackUrl : undefined].filter((url): url is string => !!url))];
  const sourceIndex = attempt % (sources.length || 1);
  const src = sources[sourceIndex];
  const onError = () => {
    clearStallTimer();
    if (sourceIndex + 1 < sources.length) {
      setLoad("loading");
      setAttempt(attempt + 1);
    } else {
      setLoad("failed");
      notifyMediaError(item.name, item.kind === "video" ? "видео" : "фото");
    }
  };
  const retry = () => {
    clearStallTimer();
    setLoad("loading");
    setAttempt(attempt + sources.length - sourceIndex);
  };
  const showThumb = item.kind === "image" && load !== "ready" && !!item.thumbUrl && item.thumbUrl !== item.url;

  const transform = { transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})` };
  const download = item.originalUrl ?? item.url;
  const share = async () => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: item.name || "Медиа Shalter", url: new URL(download, window.location.origin).href });
        return;
      } catch (error) {
        // Отмена системного окна — не ошибка. Если Share API не поддержал
        // текущий URL/тип, всё равно даём рабочий запасной вариант.
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    await copyText(download, "Ссылка на медиа скопирована");
  };

  return createPortal(
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label="Просмотр медиа"
      onClick={(e) => {
        // Нажатие мимо картинки закрывает, как в Telegram (но не сразу после жеста).
        if ((e.target === e.currentTarget || (e.target as HTMLElement).dataset.stage) && view.scale === 1 && Date.now() - gestureAt.current > 350) onClose();
      }}
    >
      <div className={styles.viewer}>
        <div className={styles.head}>
          {item.author ? (
            <span className={styles.author}>
              <span className={styles.authorName}>{item.author}</span>
              <span className={styles.authorTime}>{[item.time, items.length > 1 ? `${at + 1} из ${items.length}` : ""].filter(Boolean).join(" · ")}</span>
            </span>
          ) : items.length > 1 ? (
            <span className={styles.counter}>
              {at + 1} из {items.length}
            </span>
          ) : null}
          <span className={styles.spacer} />
          {canDownload ? (
            item.originalUrl ? (
              <a className={styles.original} href={item.originalUrl} download={item.name || "file"} title="Скачать оригинал" onClick={() => notifyDownloadStart(item.name, "оригинал")}>
                <Icon name="Download" size={18} />
                <span>Скачать оригинал</span>
              </a>
            ) : (
              <a className={styles.iconButton} href={download} download={item.name || "file"} title="Скачать" onClick={() => notifyDownloadStart(item.name, item.kind === "video" ? "видео" : "фото")}>
                <Icon name="Download" size={20} />
              </a>
            )
          ) : null}
          {canDownload && (typeof navigator.share === "function" || typeof navigator.clipboard !== "undefined") ? (
            <button type="button" className={styles.iconButton} title="Поделиться" aria-label="Поделиться медиа" onClick={() => void share()}>
              <Icon name="Share" size={19} />
            </button>
          ) : null}
          {view.scale > 1 ? (
            <button type="button" className={styles.iconButton} title="Сбросить масштаб" aria-label="Сбросить масштаб" onClick={() => setView({ scale: 1, tx: 0, ty: 0 })}>
              <Icon name="Fit" size={19} />
            </button>
          ) : null}
          <button type="button" className={styles.iconButton} title="Закрыть" aria-label="Закрыть просмотрщик" onClick={onClose}>
            <Icon name="X" size={20} />
          </button>
        </div>
        <div
          className={styles.stage}
          data-stage="1"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={(e) => {
            pointers.current.delete(e.pointerId);
            pinch.current = pan.current = swipe.current = null;
          }}
          onWheel={(e) => {
            if (item.kind === "video") return;
            zoomTo(view.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
          }}
          onDoubleClick={(e) => {
            if (item.kind === "video") return;
            if (view.scale > 1) setView({ scale: 1, tx: 0, ty: 0 });
            else zoomTo(2.5, e.clientX, e.clientY);
          }}
        >
          {item.kind === "video" ? (
            <video
              key={`${at}:${attempt}:${src}`}
              ref={media}
              className={styles.media}
              src={src}
              poster={item.thumbUrl}
              controls={load !== "failed"}
              autoPlay
              playsInline
              preload={constrainedConnection() ? "metadata" : "auto"}
              onLoadedData={() => { clearStallTimer(); setLoad("ready"); }}
              onCanPlay={() => { clearStallTimer(); setLoad("ready"); }}
              onPlaying={() => { clearStallTimer(); setLoad("ready"); }}
              onPause={() => setLoad((state) => state === "loading" && media.current?.readyState ? "ready" : state)}
              onWaiting={() => {
                setLoad((state) => state === "failed" ? state : "loading");
                clearStallTimer();
                stallTimer.current = setTimeout(() => {
                  const video = media.current;
                  if (video && video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) setLoad("failed");
                  stallTimer.current = null;
                }, MEDIA_STALL_TIMEOUT_MS);
              }}
              onStalled={() => {
                if (!stallTimer.current) {
                  stallTimer.current = setTimeout(() => {
                    const video = media.current;
                    if (video && video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) setLoad("failed");
                    stallTimer.current = null;
                  }, MEDIA_STALL_TIMEOUT_MS);
                }
              }}
              onError={onError}
            />
          ) : (
            <>
              {showThumb ? <img className={`${styles.media} ${styles.blur}`} src={item.thumbUrl} alt="" /> : null}
              <img
                key={`${at}:${attempt}:${src}`}
                ref={media}
                className={view.scale > 1 ? `${styles.media} ${styles.zoomed}` : styles.media}
                style={{ ...transform, ...(showThumb ? { position: "absolute", opacity: 0 } : null) }}
                src={src}
                alt={item.name || ""}
                decoding="async"
                fetchPriority="high"
                draggable={false}
                onLoad={() => { clearStallTimer(); setLoad("ready"); }}
                onError={onError}
              />
            </>
          )}
          {item.kind === "video" && load === "ready" && videoPosition.duration > 0 ? (
            <div
              className={styles.videoProgress}
              role="slider"
              tabIndex={0}
              aria-label="Позиция видео"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(Math.min(1, videoPosition.current / videoPosition.duration) * 100)}
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.setPointerCapture(event.pointerId);
                seekVideo(event.clientX, event.currentTarget);
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) seekVideo(event.clientX, event.currentTarget);
              }}
              onKeyDown={(event) => {
                const el = media.current;
                if (!el || !videoPosition.duration) return;
                const step = event.shiftKey ? 30 : 5;
                if (event.key === "ArrowLeft") el.currentTime = Math.max(0, el.currentTime - step);
                else if (event.key === "ArrowRight") el.currentTime = Math.min(videoPosition.duration, el.currentTime + step);
                else if (event.key === "Home") el.currentTime = 0;
                else if (event.key === "End") el.currentTime = videoPosition.duration;
                else return;
                event.preventDefault();
              }}
            >
              <span style={{ width: `${Math.min(100, (videoPosition.current / videoPosition.duration) * 100)}%` }} />
            </div>
          ) : null}
          {load === "loading" ? (
            <div className={styles.loading} role="status">
              <span className={styles.spinner} aria-hidden="true" />
              {item.kind === "video" ? "Загрузка видео…" : "Загрузка фото…"}
            </div>
          ) : null}
          {load === "failed" ? (
            <div className={styles.fail} role="alert">
              <Icon name="RotateCw" size={28} />
              <span>{navigator.onLine === false ? "Нет подключения к сети" : "Не удалось загрузить"}</span>
              <div className={styles.failActions}>
                <button type="button" onClick={retry}>
                  Повторить
                </button>
                <button type="button" className={styles.secondary} onClick={onClose}>
                  Закрыть
                </button>
              </div>
            </div>
          ) : null}
        </div>
        {items.length > 1 ? (
          <div className={styles.thumbs} aria-label="Миниатюры медиа">
            {items.map((thumb, i) => (
              <button
                key={`${thumb.url}-${i}`}
                type="button"
                className={i === at ? `${styles.thumbButton} ${styles.thumbActive}` : styles.thumbButton}
                aria-label={`Открыть медиа ${i + 1}`}
                aria-current={i === at ? "true" : undefined}
                onClick={() => {
                  setAt(i);
                  setLoad("loading");
                  setAttempt(0);
                  setView({ scale: 1, tx: 0, ty: 0 });
                }}
              >
                {thumb.kind === "video" ? <span className={styles.thumbVideo} style={thumb.thumbUrl ? { backgroundImage: `url("${thumb.thumbUrl}")` } : undefined}><Icon name="Video" size={16} /></span> : <img src={thumb.thumbUrl ?? thumb.url} alt="" loading="lazy" fetchPriority="low" />}
                {thumb.kind === "video" ? <span className={styles.thumbPlay}><Icon name="PlayFill" size={10} /></span> : null}
              </button>
            ))}
          </div>
        ) : null}
        {item.caption ? <p className={styles.caption}>{item.caption}</p> : null}
      </div>
      {items.length > 1 ? (
        <div className={styles.navBar} aria-label="Переключение медиа">
          <button type="button" className={`${styles.nav} ${styles.prev}`} title="Предыдущее" disabled={at === 0} onClick={() => go(-1)}>
            <Icon name="ChevronLeft" size={26} />
          </button>
          <button type="button" className={`${styles.nav} ${styles.next}`} title="Следующее" disabled={at === items.length - 1} onClick={() => go(1)}>
            <Icon name="ChevronRight" size={26} />
          </button>
        </div>
      ) : null}
    </div>,
    document.body
  );
}
