import { type ComponentType, lazy, type LazyExoticComponent } from "react";

const RELOAD_KEY = "shalter:lazy-reload";

const RELOAD_COOLDOWN_MS = 60_000;

function markReload() {
  try {
    const now = Date.now();
    const path = location.pathname;
    const raw = sessionStorage.getItem(RELOAD_KEY);
    if (raw?.startsWith("{")) {
      const previous = JSON.parse(raw) as { path: string; at: number };
      if (previous.path === path && now - previous.at < RELOAD_COOLDOWN_MS) return false;
    }
    sessionStorage.setItem(RELOAD_KEY, JSON.stringify({ path, at: now }));
    return true;
  } catch {
    return false;
  }
}

const isChunkLoadError = (error: unknown) => {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|loading chunk|chunkloaderror|importing a module script/i.test(text);
};

/**
 * После выкладки старый index.html во вкладке может ссылаться на уже удалённый хешированный
 * chunk. Обновляем документ один раз за короткий промежуток времени. Повторная ошибка
 * уходит в ErrorBoundary. При отсутствии сети или доступа к sessionStorage сразу показываем ошибку.
 */
export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>): LazyExoticComponent<ComponentType<P>> {
  return lazy(async () => {
    try {
      const component = await load();
      return { default: component };
    } catch (error) {
      if (navigator.onLine && isChunkLoadError(error) && markReload()) {
        location.reload();
        await new Promise<never>(() => {});
      }
      throw error;
    }
  });
}
