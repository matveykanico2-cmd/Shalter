import { type CSSProperties, useEffect, useState } from "react";

import { Icon } from "@/shared/ui";

import { clockTime, mediaItem } from "../../lib/attachments";
import type { Attachment } from "../../model/attachment";

import styles from "./attachments.module.css";
import { MediaTile } from "./media-tile";

const VIDEO_MAX_H = 420;
// Сжатая копия делается в фоне за минуты. Метка «обрабатывается» старше часа — задача
// потерялась (до очереди в базе обработка жила в памяти и пропадала при перезапуске):
// показываем обычное видео — открывается оригинал, — а не вечный индикатор.
const PENDING_MAX_MS = 60 * 60 * 1000;

type Props = {
  attachment: Attachment;
  messageId: string;
  /** createdAt сообщения — чтобы не показывать вечную «обработку» у старых видео. */
  sentAt?: string;
  pendingUpload?: boolean;
  inAlbum?: boolean;
  priority?: boolean;
  onOpen?: () => void;
  onDoubleTap?: (at: { x: number; y: number }) => void;
};

const withBust = (url: string, bust: string) => (bust ? `${url}${url.includes("?") ? "&" : "?"}r=${bust}` : url);

/**
 * Видео — VideoAttachment из attachments.js: обложка (или первый кадр самого ролика),
 * кнопка Play, длительность; пузырь — по форме ролика, вертикальное уже.
 */
export function VideoAttachment(props: Props) {
  const { url, previewUrl, thumbUrl, posterUrl, previewPending, width, height, spoiler } = props.attachment;
  // Обложка и метаданные могут появиться после фоновой обработки без смены URL.
  // Сбрасываем ошибки/размеры старого источника, когда сервер прислал новую версию.
  return <VideoTile key={JSON.stringify([url, previewUrl, thumbUrl, posterUrl, previewPending, width, height, spoiler])} {...props} />;
}

function VideoTile({ attachment: a, messageId, sentAt, pendingUpload = false, inAlbum, priority = !inAlbum, onOpen, onDoubleTap }: Props) {
  const item = mediaItem(a, { id: messageId });
  const [posterBroken, setPosterBroken] = useState(false);
  const [frameReady, setFrameReady] = useState(false);
  // Не загрузились ни обложка, ни сам ролик (нет доступа, удалён, нет сети) — плашка
  // «Повторить» вместо пустого чёрного прямоугольника и значка браузера «видео не открывается».
  const [frameFailed, setFrameFailed] = useState(false);
  const [bust, setBust] = useState("");
  const sentMs = sentAt ? Date.parse(sentAt) : NaN;
  const [now, setNow] = useState(() => Date.now());
  // Таймер снимает «обрабатывается» сам, даже если сообщение больше не перерисовывается.
  // Без даты нельзя надёжно определить возраст задания: не оставляем вечный спиннер.
  useEffect(() => {
    if (!a.previewPending || !Number.isFinite(sentMs)) return;
    const remaining = sentMs + PENDING_MAX_MS - Date.now();
    if (remaining <= 0) {
      setNow(Date.now());
      return;
    }
    const timer = window.setTimeout(() => setNow(Date.now()), remaining);
    return () => window.clearTimeout(timer);
  }, [a.previewPending, sentMs]);
  const pending = !!a.previewPending && Number.isFinite(sentMs) && now - sentMs <= PENDING_MAX_MS;
  const retry = () => {
    setFrameReady(false);
    setPosterBroken(false);
    setFrameFailed(false);
    setBust(Date.now().toString(36));
  };
  const [shape, setShape] = useState(a.width && a.height ? { w: a.width, h: a.height } : null);
  // После обработки сервер отдаёт совместимый MP4 в previewUrl. Старый код
  // пытался показать оригинальный HEVC/MOV из a.url, из-за чего на браузерах
  // и iPhone появлялась плашка «Не загрузилось», хотя превью уже было готово.
  const frameSrc = item.url;

  let style: CSSProperties | undefined;
  if (!inAlbum && shape) {
    style = { aspectRatio: `${shape.w} / ${shape.h}` };
    if (shape.h > shape.w) style = { ...style, ["--video-w" as string]: `${Math.round((VIDEO_MAX_H * shape.w) / shape.h)}px` };
  }
  const learnShape = (w: number, h: number) => {
    if (!shape && w > 0 && h > 0) setShape({ w, h });
  };

  return (
    <MediaTile className={inAlbum ? styles.albumTile : styles.videoTile} style={style} spoiler={!!a.spoiler} label={a.name || "Видео"} onOpen={onOpen} onRetry={frameFailed && !pendingUpload ? retry : undefined} onDoubleTap={onDoubleTap}>
      {frameFailed && !pendingUpload ? (
        <span className={`${styles.failed} ${styles.videoFailed}`}>
          <Icon name="RotateCw" size={22} />
          <span>{navigator.onLine === false ? "Нет сети" : "Не загрузилось"}</span>
          <span className={styles.failedHint}>Нажмите, чтобы повторить</span>
        </span>
      ) : item.thumbUrl && !posterBroken ? (
        <img
          key={bust}
          className={styles.poster}
          src={withBust(item.thumbUrl, bust)}
          alt=""
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={priority ? "high" : "low"}
          style={frameReady ? undefined : { opacity: 0.01 }}
          onLoad={(e) => {
            learnShape(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
            setFrameReady(true);
          }}
          // Обложка не загрузилась — берём первый кадр самого ролика.
          onError={() => setPosterBroken(true)}
        />
      ) : (
        <video
          key={bust}
          className={`${styles.poster} ${frameReady ? styles.frameReady : ""}`}
          src={frameSrc.includes("#") ? frameSrc : `${frameSrc.startsWith("blob:") ? frameSrc : withBust(frameSrc, bust)}#t=0.1`}
          // Не открываем десятки metadata-запросов для скрытых ячеек альбома.
          // Для приоритетных/одиночных видео оставляем быстрый первый кадр.
          preload={priority ? "auto" : "none"}
          muted
          playsInline
          onLoadedMetadata={(e) => {
            learnShape(e.currentTarget.videoWidth, e.currentTarget.videoHeight);
            // Safari/мобильные WebView иногда оставляют video пустым после metadata.
            // Явно просим декодировать первый кадр, не начиная воспроизведение.
            try { e.currentTarget.currentTime = 0.1; } catch { /* кадр появится после загрузки */ }
          }}
          onLoadedData={() => setFrameReady(true)}
          onSeeked={() => setFrameReady(true)}
          onError={() => setFrameFailed(true)}
        />
      )}
      {pendingUpload || (!frameFailed && (pending || !frameReady)) ? (
        <span className={styles.videoStatus} role="status">
          <span className={styles.videoStatusSpinner} aria-hidden="true" />
          {pendingUpload ? "Видео отправляется" : pending ? "Видео обрабатывается" : "Загрузка видео"}
        </span>
      ) : frameFailed ? null : (
        <span className={styles.play}>
          <Icon name="PlayFill" size={26} />
        </span>
      )}
      {a.durationSec && a.durationSec > 0 ? <span className={styles.duration}>{clockTime(a.durationSec)}</span> : null}
    </MediaTile>
  );
}
