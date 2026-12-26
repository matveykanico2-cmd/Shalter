import { useEffect, useState } from "react";

import { hasAnimatedEmoji, renderAnimatedEmoji } from "../lib/anim";

import styles from "./avatar.module.css";
import { DomNode } from "./dom-node";

type Props = {
  name: string;
  color?: string | null;
  image?: string | null;
  emoji?: string | null;
  /** Стикер-аватар: картинка вписывается в круг (object-fit: contain) на цветном фоне. */
  sticker?: boolean;
  size?: number;
  online?: boolean;
  /** На слабых устройствах в прокручиваемых списках используем статический аватар. */
  quiet?: boolean;
  /** Для виртуализируемых списков: загружать фото сразу, без отложенного lazy loading. */
  eager?: boolean;
  onClick?: () => void;
};

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();

/**
 * Аватар: смайл (анимированный, как эмодзи-аватарки в Telegram), стикер, фото или инициалы на
 * цвете профиля. Смайл выбран вместо фото, поэтому он важнее: у профиля фото остаются в галерее.
 */
/** Стикер из пака на аватарке хранится в поле смайла как «sticker:/uploads/…». */
export const AVATAR_STICKER_PREFIX = "sticker:";
export const AVATAR_VIDEO_PREFIX = "video:";

export function Avatar({ name, color, image: photo, emoji: rawEmoji, sticker: stickerProp = false, size = 44, online = false, quiet = false, eager = false, onClick }: Props) {
  const [loaded, setLoaded] = useState<string | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const stickerUrl = rawEmoji?.startsWith(AVATAR_STICKER_PREFIX) ? rawEmoji.slice(AVATAR_STICKER_PREFIX.length) : null;
  const emoji = stickerUrl ? null : rawEmoji;
  const videoUrl = !stickerUrl && photo?.startsWith(AVATAR_VIDEO_PREFIX) ? photo.slice(AVATAR_VIDEO_PREFIX.length) : null;
  const image = stickerUrl ?? (videoUrl ? null : photo);
  const sticker = stickerUrl ? true : stickerProp;
  const source = videoUrl ? photo : image;
  useEffect(() => {
    setLoaded(null);
    setBroken(null);
  }, [source]);
  useEffect(() => {
    if (!source || broken !== source) return;
    // Временная потеря сети не должна навсегда оставлять цветной fallback.
    const retry = () => setBroken(null);
    window.addEventListener("online", retry);
    const onVisibility = () => {
      if (document.visibilityState === "visible") retry();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [broken, source]);
  const showImage = !emoji && !!image && !sticker && broken !== image;
  const showSticker = !emoji && !!image && sticker && broken !== image;
  const background = color ?? "var(--color-accent)";
  const fallback = (
    <span className={styles.fallback} translate="no" style={{ background, color: background === "transparent" ? "var(--color-text)" : undefined, fontSize: size * 0.5 }}>
      {emoji ? <span className={styles.emojiBg}>{emoji}</span> : initials(name) || "?"}
    </span>
  );
  return (
    <span className={styles.avatar} style={{ width: size, height: size, cursor: onClick ? "pointer" : undefined }} onClick={(e) => { if (onClick) { e.stopPropagation(); onClick(); } }}>
      {emoji && !quiet && hasAnimatedEmoji(emoji) ? (
        <span className={styles.emojiAvatar} style={{ background }}>
          <DomNode key={`animated:${emoji}`} create={() => renderAnimatedEmoji(emoji, { size: size * 0.82, replay: true })} />
        </span>
      ) : showImage ? (
        <>
          {loaded !== image ? fallback : null}
          <img
            className={loaded === image ? styles.image : `${styles.image} ${styles.pendingImage}`}
            src={image}
            alt=""
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            onLoad={() => setLoaded(image)}
            onError={() => setBroken(image)}
          />
        </>
      ) : !quiet && videoUrl && broken !== photo ? (
        <>
          {loaded !== photo ? fallback : null}
          <video className={loaded === photo ? styles.video : `${styles.video} ${styles.pendingVideo}`} src={videoUrl} muted loop autoPlay playsInline preload="metadata" onLoadedData={() => setLoaded(photo ?? null)} onError={() => setBroken(photo ?? null)} />
        </>
      ) : showSticker ? (
        <span className={styles.stickerWrap} style={{ background }}>
          {loaded !== image ? <span className={`${styles.fallback} ${styles.stickerFallback}`} translate="no" style={{ background, fontSize: size * 0.5 }}>{initials(name) || "?"}</span> : null}
          <img className={loaded === image ? styles.sticker : `${styles.sticker} ${styles.pendingSticker}`} src={image} alt="" loading={eager ? "eager" : "lazy"} decoding="async" onLoad={() => setLoaded(image)} onError={() => setBroken(image)} />
        </span>
      ) : fallback}
      {online ? <span className={styles.online} style={{ width: size * 0.28, height: size * 0.28 }} /> : null}
    </span>
  );
}
