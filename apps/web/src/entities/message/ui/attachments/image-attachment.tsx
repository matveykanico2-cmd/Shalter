import { type MouseEvent, useEffect, useState } from "react";

import { notifyMediaError } from "@/shared/lib/media/download-notify";
import { Icon } from "@/shared/ui";

import { imageBox } from "../../lib/attachments";
import type { Attachment } from "../../model/attachment";

import styles from "./attachments.module.css";
import { MediaTile } from "./media-tile";

const IMAGE_LOAD_TIMEOUT_MS = 20_000;
const PREVIEW_PENDING_MAX_MS = 60 * 60 * 1000;

type Props = { attachment: Attachment; sentAt?: string; pendingUpload?: boolean; inAlbum?: boolean; priority?: boolean; onOpen?: () => void; onDoubleTap?: (at: { x: number; y: number }) => void };

/**
 * Фото с запасными адресами (resilientImage в attachments.js): сначала миниатюра, потом
 * оригинал; не отдался ни один — плашка «Повторить», а с возвращением сети — само.
 */
export function ImageAttachment(props: Props) {
  const { url, thumbUrl, previewPending } = props.attachment;
  // A recycled attachment slot must not carry the previous image's loaded/error state
  // into the next message. VideoAttachment uses the same keyed reset strategy.
  return <ImageTile key={JSON.stringify([url, thumbUrl, previewPending, props.attachment.spoiler])} {...props} />;
}

function ImageTile({ attachment: a, sentAt, pendingUpload = false, inAlbum, priority = false, onOpen, onDoubleTap }: Props) {
  const sentMs = sentAt ? Date.parse(sentAt) : NaN;
  const [now, setNow] = useState(() => Date.now());
  // Preview jobs can be lost during a server restart. Do not keep a photo in
  // "processing" forever: after an hour (or without a usable timestamp), try its original.
  useEffect(() => {
    if (!a.previewPending || !Number.isFinite(sentMs)) return;
    const remaining = sentMs + PREVIEW_PENDING_MAX_MS - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setNow(Date.now()), remaining);
    return () => window.clearTimeout(timer);
  }, [a.previewPending, sentMs]);
  const previewPending = a.previewPending === true && Number.isFinite(sentMs) && now - sentMs <= PREVIEW_PENDING_MAX_MS;
  // Пока worker делает превью (в том числе для HEIC с iPhone), исходник может быть
  // недоступен для браузера. Не показываем битую иконку — дождёмся thumbUrl из WS.
  const processing = previewPending && !a.thumbUrl;
  const sources = processing ? [] : [...new Set([a.thumbUrl, a.url].filter((u): u is string => !!u))];
  const [attempt, setAttempt] = useState({ index: 0, bust: "" });
  const [loaded, setLoaded] = useState(false);
  const failed = !processing && attempt.index >= sources.length;

  // Some Android WebViews never dispatch load/error for a stalled request. Convert
  // that state into the same retryable error UI used for HTTP/decode failures.
  useEffect(() => {
    if (!priority || processing || loaded || failed || pendingUpload || !sources.length) return;
    const timer = window.setTimeout(() => {
      notifyMediaError(a.name, "фото");
      setAttempt((state) => ({ ...state, index: sources.length }));
    }, IMAGE_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [a.name, attempt.bust, attempt.index, failed, loaded, pendingUpload, priority, processing, sources.length]);

  const retry = (e?: MouseEvent) => {
    e?.stopPropagation();
    setLoaded(false);
    setAttempt({ index: 0, bust: Date.now().toString(36) });
  };
  useEffect(() => {
    if (!failed) return;
    const onOnline = () => setAttempt({ index: 0, bust: Date.now().toString(36) });
    window.addEventListener("online", onOnline, { once: true });
    return () => window.removeEventListener("online", onOnline);
  }, [failed]);

  // Reserve the same box before and after decoding. Previously the loading class
  // forced 280×210, then disappeared onLoad and let intrinsic dimensions resize
  // the message row, making the virtualized feed jump while scrolling.
  const box = inAlbum ? null : (imageBox(a) ?? { width: 280, height: 210 });
  const src = sources[attempt.index];
  const url = src && attempt.bust ? `${src}${src.includes("?") ? "&" : "?"}r=${attempt.bust}` : src;

  return (
    <MediaTile className={inAlbum ? styles.albumTile : styles.imageTile} spoiler={!!a.spoiler} label={a.name || "Фото"} onOpen={onOpen} onRetry={failed ? retry : undefined} onDoubleTap={onDoubleTap}>
      {processing ? (
        <span className={styles.processing} style={box ?? undefined} role="status">
          <span className={styles.downloadSpinner} />
          <span>Обрабатываем фото…</span>
        </span>
      ) : failed ? (
        <span className={styles.failed} role="status">
          <Icon name="RotateCw" size={22} />
          <span>{navigator.onLine === false ? "Нет сети" : "Не загрузилось"}</span>
          <span className={styles.failedHint}>Нажмите, чтобы повторить</span>
        </span>
      ) : (
        <>
          <img
            key={url}
            className={loaded ? styles.image : `${styles.image} ${styles.loading}`}
            src={url}
            alt={a.name || "photo"}
            // Первое фото в открытом чате должно начать загружаться сразу;
            // ленивый режим на входе показывал серую плитку даже для видимого медиа.
            loading={priority ? "eager" : "lazy"}
            decoding="async"
            fetchPriority={priority ? "high" : "low"}
            style={box ?? undefined}
            onLoad={() => setLoaded(true)}
            onError={() => {
              if (attempt.index + 1 >= sources.length) notifyMediaError(a.name, "фото");
              setAttempt((s) => ({ ...s, index: s.index + 1 }));
            }}
          />
          {!loaded ? <span className={styles.mediaLoading} aria-label="Фото загружается"><span className={styles.downloadSpinner} /></span> : null}
          {pendingUpload ? <span className={styles.pendingSpinner} aria-label="Фото отправляется" /> : null}
        </>
      )}
    </MediaTile>
  );
}
