export type StoryDraft = { id: string; name: string; createdAt: number; blob: Blob };
const DB_NAME = "shalter-story-drafts";
const STORE = "drafts";
function openDraftDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Не удалось открыть черновики"));
  });
}
export async function saveStoryDraft(input: { file: Blob; name: string; createdAt: number }): Promise<void> {
  const db = await openDraftDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ id: `draft-${input.createdAt}`, name: input.name, createdAt: input.createdAt, blob: input.file } satisfies StoryDraft);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Не удалось сохранить черновик"));
      tx.onabort = () => reject(tx.error ?? new Error("Сохранение черновика отменено"));
    });
  } finally { db.close(); }
}
