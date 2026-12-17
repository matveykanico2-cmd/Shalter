import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";

import { nowPlaying } from "../lib/media/now-playing";

import { Icon } from "./icon";
import styles from "./now-playing-bar.module.css";

const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** «Сейчас играет» — общий управляемый плеер для аудио и видеосообщений. */
export function NowPlayingBar() {
  const { np, rate, paused } = useSyncExternalStore(nowPlaying.subscribe, nowPlaying.get);
  const navigate = useNavigate();
  const fill = useRef<HTMLSpanElement>(null);
  const progress = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const media = np?.media ?? null;
  const known = np?.durationSec ?? 0;

  // Обновляем только DOM-узлы во время RAF: не заставляем всё приложение
  // перерисовываться 60 раз в секунду из-за одного таймера плеера.
  useEffect(() => {
    if (!media) return;
    let raf = 0;
    const tick = () => {
      const actual = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
      const duration = actual || known;
      const current = Number.isFinite(media.currentTime) ? media.currentTime : 0;
      const ratio = duration ? Math.min(1, Math.max(0, current / duration)) : 0;
      if (fill.current) fill.current.style.transform = `scaleX(${ratio})`;
      if (time.current) time.current.textContent = duration ? `${clock(current)} / ${clock(duration)}` : clock(current);
      if (progress.current) progress.current.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
      if (!media.paused && !media.ended) raf = requestAnimationFrame(tick);
    };
    const restart = () => {
      cancelAnimationFrame(raf);
      tick();
    };
    const events = ["play", "playing", "pause", "ended", "timeupdate", "seeking", "seeked", "loadedmetadata", "durationchange", "waiting", "stalled", "error"] as const;
    events.forEach((event) => media.addEventListener(event, restart));
    restart();
    return () => {
      cancelAnimationFrame(raf);
      events.forEach((event) => media.removeEventListener(event, restart));
    };
  }, [media, known]);

  if (!np || !media) return null;
  const seek = (clientX: number, element: HTMLElement) => {
    const duration = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : known;
    const rect = element.getBoundingClientRect();
    if (!duration || !rect.width) return;
    media.currentTime = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * duration;
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    seek(event.clientX, event.currentTarget);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) seek(event.clientX, event.currentTarget);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const duration = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : known;
    if (!duration) return;
    const step = event.shiftKey ? 30 : 5;
    if (event.key === "ArrowLeft") media.currentTime = Math.max(0, media.currentTime - step);
    else if (event.key === "ArrowRight") media.currentTime = Math.min(duration, media.currentTime + step);
    else if (event.key === "Home") media.currentTime = 0;
    else if (event.key === "End") media.currentTime = duration;
    else return;
    event.preventDefault();
  };

  const playing = !paused;
  return (
    <div className={styles.slot}>
      <div className={styles.bar} role="region" aria-label="Сейчас играет">
        <button type="button" className={styles.toggle} title={playing ? "Пауза" : "Слушать"} onClick={() => nowPlaying.toggle()}>
          <Icon name={playing ? "PauseFill" : "PlayFill"} size={20} />
        </button>
        <button
          type="button"
          className={styles.info}
          title="Перейти к сообщению"
          onClick={() => np.chatId && np.messageId && void navigate(`/chat/${np.chatId}?msg=${encodeURIComponent(np.messageId)}`)}
        >
          <span className={styles.title}>{np.title || "Аудио"}</span>
          <span className={styles.subtitle}>
            <span>{np.subtitle}</span>
            <span ref={time} className={styles.time} />
          </span>
        </button>
        <button type="button" className={styles.rate} title="Скорость воспроизведения" onClick={() => nowPlaying.cycleRate()}>
          {rate}×
        </button>
        <button type="button" className={styles.toggle} title="Закрыть" onClick={() => nowPlaying.stop()}>
          <Icon name="X" size={18} />
        </button>
      </div>
      <div
        ref={progress}
        className={styles.progress}
        role="slider"
        tabIndex={0}
        aria-label="Позиция воспроизведения"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
      >
        <span ref={fill} className={styles.fill} />
      </div>
    </div>
  );
}
