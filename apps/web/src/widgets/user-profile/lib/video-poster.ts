/** Кадр видео (data URL) — постер видео-аватара, как videoPosterDataUrl в public/js/lib/image.js. */
const VIDEO_METADATA_TIMEOUT_MS = 15_000;

export function videoPosterDataUrl(file: File, maxSize = 256) {
  return new Promise<string>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    };
    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(msg));
    };
    const timer = window.setTimeout(() => fail("Видео не ответило вовремя"), VIDEO_METADATA_TIMEOUT_MS);
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.onerror = () => fail("Не удалось прочитать видео");
    video.onloadeddata = () => {
      try {
        video.currentTime = Math.min(0.25, (video.duration || 1) / 4);
      } catch {
        fail("Не удалось прочитать кадр из видео");
      }
    };
    video.onseeked = () => {
      if (settled) return;
      const w0 = video.videoWidth;
      const h0 = video.videoHeight;
      if (!w0 || !h0) return fail("Видео без изображения");
      const scale = Math.min(1, maxSize / Math.max(w0, h0));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(w0 * scale);
      canvas.height = Math.round(h0 * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return fail("Не удалось получить кадр из видео");
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const poster = canvas.toDataURL("image/jpeg", 0.85);
        settled = true;
        cleanup();
        resolve(poster);
      } catch {
        fail("Не удалось создать обложку видео");
      }
    };
    video.src = url;
  });
}

/** Длительность видео в секундах (0 — не удалось узнать). */
export function videoDuration(file: File) {
  return new Promise<number>((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    };
    const finish = (duration: number) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Number.isFinite(duration) && duration > 0 ? duration : 0);
    };
    const timer = window.setTimeout(() => finish(0), VIDEO_METADATA_TIMEOUT_MS);
    video.preload = "metadata";
    video.onloadedmetadata = () => finish(video.duration);
    video.onerror = () => finish(0);
    video.src = url;
  });
}
