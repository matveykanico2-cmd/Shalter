// Загрузка файла (POST /api/uploads) — как public/js/lib/upload.js: XHR ради прогресса,
// не больше трёх одновременно, повтор после сбоя сети или 5xx (через 1 и 3 с).
import { withoutPhotoMetadata } from "../lib/strip-exif";

const MAX_PARALLEL = 3;
const RETRY_DELAYS_MS = [1000, 3000, 7000, 15000, 30000, 60000];
const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;
// Ни байта за минуту — соединение мертво (сменилась сеть, уснул телефон): обрываем и
// пробуем снова, а не висим на «загрузке» вечно.
const STALL_MS = 60_000;
// После отправки байтов сервер может долго сохранять файл в S3, но не должен зависать бесконечно.
const RESPONSE_TIMEOUT_MS = 5 * 60_000;

export type UploadKind = "image" | "video" | "file" | "voice" | "video-note" | "gift" | "avatar" | "avatar-video" | "profile-track" | "story-audio";

export type Uploaded = { kind: UploadKind; url: string; name?: string; size?: number; mimeType?: string };

export class UploadError extends Error {
  public constructor(
    message: string,
    public readonly retryable = false
  ) {
    super(message);
    this.name = "UploadError";
  }
}

export const UPLOAD_CANCELLED = "Загрузка отменена";

let running = 0;
const waiting: (() => void)[] = [];
// Отменённая в очереди загрузка уходит из неё сразу, а не ждёт своего места.
function takeSlot(signal?: AbortSignal) {
  if (running < MAX_PARALLEL) {
    running++;
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const grant = () => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    };
    const cancel = () => {
      const i = waiting.indexOf(grant);
      if (i >= 0) waiting.splice(i, 1);
      reject(new UploadError(UPLOAD_CANCELLED));
    };
    if (signal?.aborted) return cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    waiting.push(grant);
  });
}
function releaseSlot() {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

type Options = { onProgress?: (fraction: number) => void; onProcessing?: () => void; signal?: AbortSignal };

// Фото, которое увидят другие (в чате, на аватарке, в истории), — без EXIF: геопозиция,
// модель телефона. Файл «без сжатия» (kind=file) уходит байт в байт, как в Telegram.
const PHOTO_KINDS = new Set<UploadKind>(["image", "avatar", "gift"]);

export async function uploadFile(original: File, kind: UploadKind, { onProgress, onProcessing, signal }: Options = {}): Promise<Uploaded> {
  await takeSlot(signal);
  try {
    // Внутри слота: не больше трёх файлов в памяти разом, отменённый не читаем.
    if (signal?.aborted) throw new UploadError(UPLOAD_CANCELLED);
    const file = PHOTO_KINDS.has(kind) ? await withoutPhotoMetadata(original) : original;
    const retryUntil = Date.now() + RETRY_WINDOW_MS;
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw new UploadError(UPLOAD_CANCELLED);
      try {
        return await sendOnce(file, kind, onProgress, onProcessing, signal);
      } catch (err) {
        if (signal?.aborted || !(err instanceof UploadError) || !err.retryable || Date.now() >= retryUntil) throw err;
        onProgress?.(0);
        const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]!;
        await waitForRetry(delay, signal);
      }
    }
  } finally {
    releaseSlot();
  }
}

function isRetryableStatus(status: number) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/** Ждём паузу или восстановления сети; отмена не должна ждать таймер. */
function waitForRetry(delay: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener("online", schedule);
      window.removeEventListener("offline", pause);
      signal?.removeEventListener("abort", abort);
    };
    // Не тратим попытки повторной отправки, пока устройство офлайн.
    const done = () => {
      if (navigator.onLine === false) return;
      cleanup();
      resolve();
    };
    const schedule = () => {
      if (navigator.onLine === false) return;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(done, delay);
    };
    const pause = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const abort = () => { cleanup(); reject(new UploadError(UPLOAD_CANCELLED)); };
    window.addEventListener("online", schedule);
    window.addEventListener("offline", pause);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    else schedule();
  });
}

function failure(status: number, body: { error?: string }) {
  if (body.error) return new UploadError(body.error, isRetryableStatus(status));
  if (status === 413) return new UploadError("Файл слишком большой для сервера");
  if (status === 429) return new UploadError("Слишком много загрузок подряд — подождите минуту");
  if (status === 401) return new UploadError("Сессия истекла — войдите заново");
  if (isRetryableStatus(status)) return new UploadError("Сервер временно недоступен — попробуем загрузить ещё раз", true);
  return new UploadError(`Не удалось загрузить файл (ошибка ${status})`);
}

function sendOnce(file: File, kind: UploadKind, onProgress?: (fraction: number) => void, onProcessing?: () => void, signal?: AbortSignal) {
  const params = new URLSearchParams({ kind, name: file.name || "file", mimeType: file.type || "" });
  return new Promise<Uploaded>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = (timeout = STALL_MS) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        xhr.abort();
      }, timeout);
    };
    const abortRequest = () => xhr.abort();
    xhr.addEventListener("loadend", () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortRequest);
    });
    // Байты отправлены — сервер сохраняет файл (в том числе в S3). Даём ему до пяти минут,
    // но не оставляем задачу в вечном состоянии «Обработка».
    xhr.upload.addEventListener("load", () => {
      watch(RESPONSE_TIMEOUT_MS);
      onProgress?.(1);
      onProcessing?.();
    });
    xhr.open("POST", `/api/uploads?${params}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.addEventListener("progress", (e) => {
      watch();
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    });
    xhr.addEventListener("load", () => {
      let body: { url?: string; name?: string; size?: number; mimeType?: string; error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText || "{}");
      } catch {
        // не JSON — разберёмся по статусу
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.url) resolve({ kind, url: body.url, name: body.name, size: body.size, mimeType: body.mimeType });
      else reject(failure(xhr.status, body));
    });
    xhr.addEventListener("error", () => reject(new UploadError("Не удалось загрузить файл — проверьте соединение", true)));
    xhr.addEventListener("abort", () =>
      reject(stalled ? new UploadError("Сервер не ответил вовремя — пробуем ещё раз", true) : new UploadError(UPLOAD_CANCELLED))
    );
    signal?.addEventListener("abort", abortRequest, { once: true });
    xhr.send(file);
    watch();
  });
}
