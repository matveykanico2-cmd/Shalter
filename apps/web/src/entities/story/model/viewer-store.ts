import { useSyncExternalStore } from "react";

import type { StoryGroup } from "../api/story-queries";

// Открытый просмотр историй — как openStoryViewer(groups, groupIndex, meId, onChanged, startIndex)
// в public/js/components/storyViewer.js: открыть можно из полосы историй и из профиля, а сам
// просмотр один на всё приложение — его рисует StoryViewerHost (features/stories) в оболочке.
export type StoryViewerRequest = {
  id: number;
  groups: StoryGroup[];
  groupIndex: number;
  /** С какого кадра группы начать (сетка историй в профиле). */
  startIndex: number;
  /** Что-то поменялось (просмотрена, удалена) — перечитать своё. Ленту и профиль просмотр обновляет сам. */
  onChanged?: () => void;
};

type ViewerStore = {
  current: StoryViewerRequest | null;
  seq: number;
  listeners: Set<() => void>;
};

const STORE_KEY = Symbol.for("shalter.story-viewer-store");

/** Общий store в window не даёт разным JS-чанкам создать отдельные состояния просмотрщика. */
function getStore(): ViewerStore {
  const root = globalThis as typeof globalThis & { [key: symbol]: unknown };
  let store = root[STORE_KEY] as ViewerStore | undefined;
  if (!store) {
    store = { current: null, seq: 0, listeners: new Set() };
    root[STORE_KEY] = store;
  }
  return store;
}

const emit = () => getStore().listeners.forEach((fn) => fn());

export function openStoryViewer(groups: StoryGroup[], groupIndex = 0, { startIndex = 0, onChanged }: { startIndex?: number; onChanged?: () => void } = {}) {
  const store = getStore();
  if (!groups[groupIndex]) return;
  store.current = { id: ++store.seq, groups, groupIndex, startIndex: Math.max(0, startIndex), onChanged };
  emit();
}

export function closeStoryViewer() {
  const store = getStore();
  if (store.current === null) return;
  store.current = null;
  emit();
}

const subscribe = (fn: () => void) => {
  const store = getStore();
  store.listeners.add(fn);
  return () => void store.listeners.delete(fn);
};

const getSnapshot = () => getStore().current;
const getServerSnapshot = () => null;

/** Что открыто в просмотре историй, или null. */
export const useStoryViewerRequest = () => useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
