import { type RefObject, useEffect, useState } from "react";

/**
 * Единое состояние HTML audio/video для полосы, таймера и кнопки повтора.
 * Учитывает сетевые паузы и смену источника, чтобы плеер не оставался в вечной
 * загрузке и не показывал ошибку после успешной повторной загрузки.
 */
export function useMediaProgress(ref: RefObject<HTMLMediaElement | null>, knownDuration = 0) {
  const [state, setState] = useState({ playing: false, current: 0, duration: knownDuration, failed: false });
  useEffect(() => {
    const media = ref.current;
    if (!media) return;
    const sync = () => {
      const actualDuration = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
      setState({
        playing: !media.paused && !media.ended,
        current: media.ended ? 0 : Number.isFinite(media.currentTime) ? media.currentTime : 0,
        duration: actualDuration || knownDuration,
        failed: !!media.error,
      });
    };
    const events = [
      "play", "playing", "pause", "ended", "timeupdate", "seeking", "seeked",
      "loadedmetadata", "durationchange", "canplay", "waiting", "stalled",
      "error", "emptied", "loadstart", "abort",
    ] as const;
    for (const ev of events) media.addEventListener(ev, sync);
    sync();
    return () => {
      for (const ev of events) media.removeEventListener(ev, sync);
    };
  }, [ref, knownDuration]);
  return state;
}

/** Перемотка по полосе: нажатие — прыжок, перетаскивание — плавно. */
export function useSeek(ref: RefObject<HTMLMediaElement | null>, duration: number) {
  const seek = (e: React.PointerEvent<HTMLElement>) => {
    const el = ref.current;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!el || !rect.width || !Number.isFinite(duration) || duration <= 0) return;
    el.currentTime = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * duration;
  };
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      seek(e);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) seek(e);
    },
  };
}
