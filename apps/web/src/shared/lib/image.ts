/** Картинка из файла, уменьшенная до maxSize по большей стороне, как data URL (fileToImageDataUrl, public/js/lib/image.js). */
export function fileToImageDataUrl(file: File, maxSize = 256, mime = "image/jpeg", quality = 0.85): Promise<string> {
  return new Promise((resolve, reject) => {
    // Object URLs avoid copying a full-size iPhone photo into a base64 string.
    // That extra allocation can exhaust Safari's per-tab memory on large HEIC/JPEG files.
    const url = URL.createObjectURL(file);
    const img = new Image();
    const cleanup = () => URL.revokeObjectURL(url);
    img.onerror = () => {
      cleanup();
      reject(new Error("Не удалось прочитать изображение"));
    };
    img.onload = () => {
      try {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (!width || !height) throw new Error("Изображение пустое");
        const scale = Math.min(1, maxSize / Math.max(width, height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas недоступен");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL(mime, quality));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("Не удалось обработать изображение"));
      } finally {
        cleanup();
      }
    };
    img.src = url;
  });
}

/**
 * Крошечная размытая миниатюра фото или кадра видео (24 px) — её видят до оплаты
 * платного поста (blurThumbFor в public/js/components/composer.js).
 */
export async function blurThumb(file: File, timeoutMs = 3000): Promise<{ blur: string; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  let timer: number | undefined;
  let source: HTMLImageElement | HTMLVideoElement | null = null;
  try {
    const src = await new Promise<HTMLImageElement | HTMLVideoElement>((resolve, reject) => {
      timer = window.setTimeout(() => reject(new Error("Не удалось прочитать кадр")), timeoutMs);
      if (file.type.startsWith("video/")) {
        const video = document.createElement("video");
        source = video;
        video.muted = true;
        video.playsInline = true;
        video.preload = "auto";
        video.onloadeddata = () => {
          try {
            video.currentTime = Math.min(1, (video.duration || 2) / 2);
          } catch {
            reject(new Error("Не удалось прочитать кадр"));
          }
        };
        video.onseeked = () => resolve(video);
        video.onerror = () => reject(new Error("Не удалось прочитать видео"));
        video.src = url;
      } else {
        const image = new Image();
        source = image;
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Не удалось прочитать изображение"));
        image.src = url;
      }
    });
    const w = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
    const h = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
    if (!w || !h) throw new Error("Медиа не содержит изображения");
    const k = 24 / Math.max(w, h);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas недоступен");
    context.drawImage(src, 0, 0, canvas.width, canvas.height);
    return { blur: canvas.toDataURL("image/jpeg", 0.6), width: w, height: h };
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
    const activeSource = source as HTMLImageElement | HTMLVideoElement | null;
    if (activeSource) {
      activeSource.onload = null;
      activeSource.onerror = null;
      if (activeSource instanceof HTMLVideoElement) {
        activeSource.onloadeddata = null;
        activeSource.onseeked = null;
      }
      activeSource.removeAttribute("src");
      if (activeSource instanceof HTMLVideoElement) activeSource.load();
    }
    URL.revokeObjectURL(url);
  }
}

let webpSupported: boolean | null = null;
function supportsWebp() {
  if (webpSupported !== null) return webpSupported;
  try {
    const probe = document.createElement("canvas");
    probe.width = probe.height = 1;
    webpSupported = probe.toDataURL("image/webp").startsWith("data:image/webp");
  } catch {
    webpSupported = false;
  }
  return webpSupported;
}

/** Фото, уменьшенное до maxSize, файлом webp/jpeg — для загрузки (fileToImageUpload). */
export async function fileToImageUpload(file: File, maxSize = 1080) {
  const webp = supportsWebp();
  const dataUrl = await fileToImageDataUrl(file, maxSize, webp ? "image/webp" : "image/jpeg", 0.85);
  const blob = await (await fetch(dataUrl)).blob();
  const name = (file.name || "photo").replace(/\.[^.]+$/, "") + (webp ? ".webp" : ".jpg");
  return new File([blob], name, { type: webp ? "image/webp" : "image/jpeg" });
}

/** Кадр из начала видео как data URL jpeg — обложка видеоаватара (videoPosterDataUrl). */
export function videoPosterDataUrl(file: File, maxSize = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timeout);
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };
    const timeout = window.setTimeout(() => fail("Не удалось получить первый кадр"), 15_000);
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
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) return fail("Видео без изображения");
      const scale = Math.min(1, maxSize / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const context = canvas.getContext("2d");
      if (!context) return fail("Не удалось получить кадр из видео");
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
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

/** Длительность аудио или видео из файла в секундах; не узнали за 5 с — undefined. */
export function mediaDuration(file: File, tag: "audio" | "video" = "audio"): Promise<number | undefined> {
  return new Promise((resolve) => {
    const probe = document.createElement(tag);
    const url = URL.createObjectURL(file);
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      probe.onloadedmetadata = null;
      probe.onerror = null;
      probe.removeAttribute("src");
      if (probe instanceof HTMLVideoElement) probe.load();
      else if (probe instanceof HTMLAudioElement) probe.load();
      URL.revokeObjectURL(url);
    };
    const finish = (duration: number | undefined) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(duration !== undefined && Number.isFinite(duration) && duration > 0 ? duration : undefined);
    };
    const timer = window.setTimeout(() => finish(undefined), 5000);
    probe.preload = "metadata";
    probe.onloadedmetadata = () => finish(probe.duration);
    probe.onerror = () => finish(undefined);
    probe.src = url;
  });
}
