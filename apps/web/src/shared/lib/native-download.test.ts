import { afterEach, describe, expect, it, vi } from "vitest";

import { clearDownloads, findDownload, startDownloadTracking } from "./downloads";
import { installNativeDownloads } from "./native-download";

type CapWindow = Window & { Capacitor?: unknown };

afterEach(() => {
  delete (window as CapWindow).Capacitor;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  localStorage.clear();
  clearDownloads();
});

function setup(platform: "ios" | "android") {
  const fs = { stat: vi.fn().mockRejectedValue(new Error("нет")), writeFile: vi.fn().mockResolvedValue({ uri: "file:///cache/a.txt" }) };
  const share = { share: vi.fn().mockResolvedValue(undefined) };
  (window as CapWindow).Capacitor = { isNativePlatform: () => true, getPlatform: () => platform, Plugins: { Filesystem: fs, Share: share } };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("hello")));
  const notify = vi.fn();
  const off = installNativeDownloads(notify);
  const a = Object.assign(document.createElement("a"), { href: "/uploads/a.txt" });
  a.setAttribute("download", "a.txt");
  document.body.append(a);
  a.click();
  return { fs, share, notify, off };
}

describe("скачивание в приложении", () => {
  it("Android: в «Документы/Shalter»", async () => {
    const { fs, share, notify, off } = setup("android");
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith("Файл сохранён: Документы/Shalter/a.txt. Откройте его в «Загрузках»"));
    expect(fs.writeFile).toHaveBeenCalledWith(expect.objectContaining({ path: "Shalter/a.txt", directory: "DOCUMENTS" }));
    expect(share.share).not.toHaveBeenCalled();
    off();
  });

  it("Android: APK сохраняется один раз, повторный тап открывает сохранённую копию", async () => {
    const name = `${"д".repeat(150)}.apk`;
    const uri = "content://media/external/downloads/42";
    const path = "Загрузки/Shalter/package.apk";
    const save = vi.fn().mockResolvedValue({ uri, path });
    const open = vi.fn().mockResolvedValue({ opened: true });
    const fetch = vi.fn().mockResolvedValue(new Response("apk", { headers: { "content-type": "application/octet-stream" } }));
    vi.stubGlobal("fetch", fetch);
    (window as CapWindow).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      isPluginAvailable: (plugin: string) => plugin === "ShalterDownloads",
      Plugins: { Filesystem: {}, ShalterDownloads: { save, open } },
    };
    const stopTracking = startDownloadTracking();
    const off = installNativeDownloads(vi.fn());
    try {
      const url = "/uploads/package";
      const anchor = Object.assign(document.createElement("a"), { href: url, download: name });
      document.body.append(anchor);
      anchor.click();
      anchor.click();
      await vi.waitFor(() => expect(findDownload(url)).toMatchObject({ localUri: uri, savedPath: path }));
      expect(save).toHaveBeenCalledExactlyOnceWith({ name: `${"д".repeat(116)}.apk`, mime: "application/octet-stream", data: "YXBr" });

      anchor.click();
      await vi.waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith({ uri, name }));
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(findDownload(url)?.localUri).toBe(uri);
    } finally {
      off();
      stopTracking();
    }
  });

  it("iOS: сразу «Поделиться» (папка «Документы» приложения на iPhone не видна)", async () => {
    const { fs, share, off } = setup("ios");
    await vi.waitFor(() => expect(share.share).toHaveBeenCalledWith({ title: "a.txt", files: ["file:///cache/a.txt"] }));
    expect(fs.writeFile).toHaveBeenCalledWith(expect.objectContaining({ directory: "CACHE" }));
    off();
  });
});
