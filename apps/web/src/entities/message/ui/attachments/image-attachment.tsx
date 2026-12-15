import { type MouseEvent, useEffect, useState } from "react";

import { notifyMediaError } from "@/shared/lib/media/download-notify";
import { Icon } from "@/shared/ui";

import { imageBox } from "../../lib/attachments";
import type { Attachment } from "../../model/attachment";

import styles from "./attachments.module.css";
import { MediaTile } from "./media-tile";

type Props = { attachment: Attachment; pendingUpload?: boolean; inAlbum?: boolean; priority?: boolean; onOpen?: () => void; onDoubleTap?: (at: { x: number; y: number }) => void };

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

function ImageTile({ attachment: a, pendingUpload = false, inAlbum, priority = !inAlbum, onOpen, onDoubleTap }: Props) {
  // Пока worker делает превью (в том числе для HEIC с iPhone), исходник может быть
  // недоступен для браузера. Не показываем битую иконку — дождёмся thumbUrl из WS.
  const processing = a.previewPending === true && !a.thumbUrl;
  const sources = processing ? [] : [...new Set([a.thumbUrl, a.url].filter((u): u is string => !!u))];
  const [attempt, setAttempt] = useState({ index: 0, bust: "" });
  const [loaded, setLoaded] = useState(false);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const failed = !processing && attempt.index >= sources.length;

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
  const box = inAlbum ? null : (imageBox(a) ?? (natural && imageBox(natural)) ?? { width: 280, height: 210 });
  const src = sources[attempt.index];
  const url = src && attempt.bust ? `${src}${src.includes("?") ? "&" : "?"}r=${attempt.bust}` : src;

  return (
    <MediaTile className={inAlbum ? styles.albumTile : styles.imageTile} spoiler={!!a.spoiler} label={a.name || "Фото"} onOpen={onOpen} onDoubleTap={onDoubleTap}>
      {processing ? (
        <span className={styles.processing} style={box ?? undefined} role="status">
          <span className={styles.downloadSpinner} />
          <span>Обрабатываем фото…</span>
        </span>
      ) : failed ? (
        <span className={styles.failed} role="button" tabIndex={0} onClick={retry}>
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
            onLoad={(e) => {
              setLoaded(true);
              setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight });
            }}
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
