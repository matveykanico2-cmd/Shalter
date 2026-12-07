// Нативное сохранение перехватывает ссылки download до того, как WebView их откроет.
import { type Download, findDownload, markDownloadSaved } from "./downloads";

const FOLDER = "Shalter";

type Fs = {
  stat: (o: { path: string; directory: string }) => Promise<unknown>;
  writeFile: (o: { path: string; data: string; directory: string; recursive?: boolean }) => Promise<{ uri: string }>;
};
type Share = { share: (o: { title?: string; text?: string; files?: string[]; dialogTitle?: string }) => Promise<unknown> };
type AndroidDownloads = {
  save: (options: { name: string; mime: string; data: string }) => Promise<
    { uri: string; path: string; unsupported?: false } | { unsupported: true }
  >;
  open: (options: { uri: string; name: string }) => Promise<{ opened: boolean }>;
};
type CapWindow = Window & {
  Capacitor?: { isNativePlatform?: () => boolean; isPluginAvailable?: (name: string) => boolean; getPlatform?: () => string; Plugins?: { Filesystem?: Fs; Share?: Share; ShalterDownloads?: AndroidDownloads } };
  shalterDesktop?: { openFile?: (path: string) => Promise<unknown> };
};

function plugins() {
  const cap = (window as CapWindow).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  const fs = cap.Plugins?.Filesystem;
  const android = cap.getPlatform?.() === "android" && cap.isPluginAvailable?.("ShalterDownloads")
    ? cap.Plugins?.ShalterDownloads ?? null
    : null;
  return fs ? { fs, share: cap.Plugins?.Share ?? null, android, ios: cap.getPlatform?.() === "ios" } : null;
}

type Plugins = NonNullable<ReturnType<typeof plugins>>;

function safeName(name: string) {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim();
  if (!clean || clean === "." || clean === "..") return "file";
  const extension = clean.match(/\.[a-z0-9]{1,16}$/i)?.[0] ?? "";
  return clean.length <= 120 ? clean : clean.slice(0, 120 - extension.length) + extension;
}

function blobToBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function shareFile(p: Plugins, data: string, file: string) {
  const { uri } = await p.fs.writeFile({ path: file, data, directory: "CACHE" });
  await p.share!.share({ title: file, files: [uri] });
}

async function save(p: Plugins, pending: Promise<Response>, name: string, notify: (text: string) => void) {
  const res = await pending;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const data = await blobToBase64(blob);
  const file = safeName(name);
  if (p.android) {
    const saved = await p.android.save({ name: file, mime: blob.type, data });
    if (!saved.unsupported) return saved;
  }
  if (p.ios && p.share) {
    // Закрыли «Поделиться», ничего не выбрав, — это не ошибка.
    await shareFile(p, data, file).catch((err: unknown) => {
      if (!/cancel/i.test(err instanceof Error ? err.message : String(err))) throw err;
    });
    return;
  }
  try {
    // Не затираем файл с тем же именем: «фото.jpg» → «фото (2).jpg».
    let path = `${FOLDER}/${file}`;
    for (let i = 2; i < 100; i++) {
      const exists = await p.fs.stat({ path, directory: "DOCUMENTS" }).then(
        () => true,
        () => false
      );
      if (!exists) break;
      path = `${FOLDER}/${file.replace(/(\.[^.]*)?$/, ` (${i})$1`)}`;
    }
    const saved = await p.fs.writeFile({ path, data, directory: "DOCUMENTS", recursive: true });
    return { uri: saved.uri, path: `Документы/${path}` };
  } catch {
    // Нет доступа к общей папке — отдаём файл системе: «Сохранить», «Открыть с помощью»…
    if (p.share) await shareFile(p, data, file);
    else notify("Не удалось сохранить файл");
  }
  return null;
}

export async function openSavedDownload(item: Pick<Download, "localUri" | "name">): Promise<boolean> {
  if (!item.localUri) return false;
  const desktop = (window as CapWindow).shalterDesktop;
  if (desktop?.openFile) {
    await desktop.openFile(item.localUri);
    return true;
  }
  const p = plugins();
  if (p?.android) {
    const { opened } = await p.android.open({ uri: item.localUri, name: item.name });
    return opened;
  }
  if (!p?.share) return false;
  await p.share.share({ title: item.name, files: [item.localUri], dialogTitle: "Открыть или изменить файл" });
  return true;
}

/** Tauri сообщает путь после системного скачивания; повторный клик открывает эту копию. */
export function installDesktopDownloadReuse(notify: (text: string) => void) {
  const desktop = (window as CapWindow).shalterDesktop;
  if (!desktop?.openFile) return () => {};
  const saved = (event: Event) => {
    const detail = (event as CustomEvent<{ url?: string; path?: string }>).detail;
    if (!detail?.url || !detail.path) return;
    const name = detail.path.split(/[\\/]/).pop() || "file";
    markDownloadSaved(detail.url, detail.path, detail.path, name);
    notify("Файл сохранён — его можно открыть в «Загрузках»");
  };
  const click = (event: MouseEvent) => {
    const a = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[download]");
    const old = a?.href ? findDownload(a.href) : null;
    if (!old?.localUri) return;
    event.preventDefault();
    notify("Файл уже сохранён — открываем сохранённую копию");
    void openSavedDownload(old).catch(() => notify("Не удалось открыть сохранённый файл"));
  };
  window.addEventListener("shalter:native-download-saved", saved);
  document.addEventListener("click", click, true);
  return () => {
    window.removeEventListener("shalter:native-download-saved", saved);
    document.removeEventListener("click", click, true);
  };
}

/** Перехват <a download> в приложении на Android и iOS; в браузере ничего не делает. */
export function installNativeDownloads(notify: (text: string) => void) {
  const p = plugins();
  if (!p) return () => {};
  // Фаза захвата: раньше обработчиков самих ссылок и до того, как временную blob:-ссылку отзовут.
  const inFlight = new Set<string>();
  const onClick = (e: MouseEvent) => {
    const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[download]");
    if (!a?.href) return;
    e.preventDefault();
    const url = a.href;
    const fallback = new URL(url).pathname.split("/").pop() || "file";
    let name = a.download || fallback;
    if (!a.download) {
      try { name = decodeURIComponent(name); } catch { /* Имя может содержать одиночный %. */ }
    }
    const old = findDownload(url);
    if (old?.localUri) {
      notify("Файл уже сохранён — открываем сохранённую копию");
      const showPath = () => notify(`Откройте сохранённый файл: ${old.savedPath ?? old.name}`);
      void openSavedDownload(old).then((opened) => { if (!opened) showPath(); }, showPath);
      return;
    }
    if (inFlight.has(url)) return;
    inFlight.add(url);
    const pending = fetch(url, { credentials: "same-origin" });
    notify("Скачиваем…");
    save(p, pending, name, notify)
      .then((saved) => {
        if (!saved) return;
        markDownloadSaved(url, saved.uri, saved.path, name);
        notify(`Файл сохранён: ${saved.path}. Откройте его в «Загрузках»`);
      })
      .catch((err: unknown) => notify(`Не удалось скачать: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => inFlight.delete(url));
  };
  document.addEventListener("click", onClick, true);
  return () => document.removeEventListener("click", onClick, true);
}
