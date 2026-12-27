import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { audioFor } from "@/shared/lib/media/now-playing";
import { MediaViewer } from "@/shared/ui";

import type { Attachment } from "../../model/attachment";
import type { FeedMessage } from "../../model/types";

import { ImageAttachment } from "./image-attachment";
import { VideoAttachment } from "./video-attachment";
import { VideoNotePlayer } from "./video-note-player";
import { VoicePlayer } from "./voice-player";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const msg = (patch: Partial<FeedMessage> = {}) => ({ id: "m1", chatId: "c1", type: "text", text: "", createdAt: new Date().toISOString(), ...patch }) as FeedMessage;

/** Файл не отдался (404 без доступа, удалён): у элемента появляется error и приходит событие. */
function failMedia(el: HTMLMediaElement) {
  Object.defineProperty(el, "error", { value: { code: 4 }, configurable: true });
  act(() => {
    el.dispatchEvent(new Event("error"));
  });
}

describe("медиа, которое не загрузилось, — «Повторить», а не вечная кнопка", () => {
  it("фото: свежая обработка ждёт превью, устаревшая открывает оригинал", () => {
    const a: Attachment = { kind: "image", url: "/uploads/heic-original.heic", previewPending: true };
    const { container, rerender } = render(<ImageAttachment attachment={a} sentAt={new Date().toISOString()} />);
    expect(screen.getByText("Обрабатываем фото…")).toBeTruthy();
    rerender(<ImageAttachment attachment={a} sentAt={new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()} />);
    expect(screen.queryByText("Обрабатываем фото…")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/uploads/heic-original.heic");
  });

  it("фото в истории использует lazy loading и низкий приоритет по умолчанию", () => {
    const a: Attachment = { kind: "image", url: "/uploads/lazy.jpg" };
    const { container } = render(<ImageAttachment attachment={a} />);
    const image = container.querySelector("img")!;
    expect(image.getAttribute("loading")).toBe("lazy");
    expect(image.getAttribute("fetchpriority")).toBe("low");
  });

  it("видео с обложкой в истории не загружает метаданные заранее по умолчанию", () => {
    const a: Attachment = { kind: "video", url: "/uploads/deferred.mp4", thumbUrl: "/uploads/deferred.jpg" };
    const { container } = render(<VideoAttachment attachment={a} messageId="m1" />);
    expect(container.querySelector("video")?.getAttribute("preload")).toBe("none");
  });

  it("новое фото в переиспользованной ячейке сбрасывает состояние предыдущей загрузки", () => {
    const first: Attachment = { kind: "image", url: "/uploads/first.jpg", thumbUrl: "/uploads/first-thumb.jpg" };
    const second: Attachment = { kind: "image", url: "/uploads/second.jpg", thumbUrl: "/uploads/second-thumb.jpg" };
    const { container, rerender } = render(<ImageAttachment attachment={first} />);
    const firstImage = container.querySelector("img")!;
    expect(firstImage.getAttribute("src")).toBe("/uploads/first-thumb.jpg");
    fireEvent.load(firstImage);
    expect(screen.queryByLabelText("Фото загружается")).toBeNull();

    rerender(<ImageAttachment attachment={second} />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/uploads/second-thumb.jpg");
    expect(screen.getByLabelText("Фото загружается")).toBeTruthy();
  });


  it("фото без серверных размеров сохраняет размеры заглушки после декодирования", () => {
    const a: Attachment = { kind: "image", url: "/uploads/no-dimensions.jpg" };
    const { container } = render(<ImageAttachment attachment={a} />);
    const image = container.querySelector("img")!;
    expect(image.style.width).toBe("280px");
    expect(image.style.height).toBe("210px");
    fireEvent.load(image);
    expect(image.style.width).toBe("280px");
    expect(image.style.height).toBe("210px");
  });

  it("видео без обложки включает загрузку первого кадра, даже если плитка не приоритетная", () => {
    const a: Attachment = { kind: "video", url: "/uploads/no-poster.mp4" };
    const { container } = render(<VideoAttachment attachment={a} messageId="m1" />);
    expect(container.querySelector("video")?.getAttribute("preload")).toBe("metadata");
  });

  it("первое видео в чате загружает кадр с высоким приоритетом", () => {
    const a: Attachment = { kind: "video", url: "/uploads/priority-no-poster.mp4" };
    const { container } = render(<VideoAttachment attachment={a} messageId="m1" priority />);
    expect(container.querySelector("video")?.getAttribute("preload")).toBe("auto");
  });

  it("зависшая загрузка видео завершается ошибкой с возможностью повтора", () => {
    vi.useFakeTimers();
    const a: Attachment = { kind: "video", url: "/uploads/stalled.mp4" };
    const { container } = render(<VideoAttachment attachment={a} messageId="m1" />);
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.getByText("Не загрузилось")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Повторить загрузку: Видео" }));
    expect(screen.queryByText("Не загрузилось")).toBeNull();
    expect(container.querySelector("video")).toBeTruthy();
  });

  it("зависшая обложка видео завершается ошибкой с возможностью повтора", () => {
    vi.useFakeTimers();
    const a: Attachment = { kind: "video", url: "/uploads/stalled-poster.mp4", thumbUrl: "/uploads/stalled-poster.jpg" };
    const { container } = render(<VideoAttachment attachment={a} messageId="m1" />);
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.getByText("Не загрузилось")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Повторить загрузку: Видео" }));
    expect(screen.queryByText("Не загрузилось")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toMatch(/stalled-poster\\.jpg\\?r=/);
  });

  it("зависшая загрузка фото завершается ошибкой с возможностью повтора", () => {
    vi.useFakeTimers();
    const a: Attachment = { kind: "image", url: "/uploads/stalled.jpg" };
    const { container } = render(<ImageAttachment attachment={a} priority />);
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.getByText("Не загрузилось")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Повторить загрузку: Фото" }));
    expect(screen.queryByText("Не загрузилось")).toBeNull();
    expect(container.querySelector("img")).toBeTruthy();
  });

  it("видео без серверных размеров не меняет размер плитки после metadata", () => {
    const a: Attachment = { kind: "video", url: "/uploads/no-poster.mp4" };
    const { container } = render(<VideoAttachment attachment={a} messageId="m1" />);
    const tile = container.querySelector("button")!;
    expect(tile.style.aspectRatio).toBe("");
    fireEvent.loadedMetadata(container.querySelector("video")!);
    expect(tile.style.aspectRatio).toBe("");
  });

  it("видео без обложки показывает загрузку до декодирования первого кадра", () => {
    const a: Attachment = { kind: "video", url: "/uploads/no-poster.mp4" };
    const { container } = render(<VideoAttachment attachment={a} messageId="m1" />);
    const video = container.querySelector("video")!;
    expect(screen.getByText("Загрузка видео")).toBeTruthy();
    fireEvent.loadedMetadata(video);
    fireEvent.seeked(video);
    expect(screen.queryByText("Загрузка видео")).toBeNull();
  });

  it("видео: не отдались ни обложка, ни ролик — плашка, нажатие запрашивает заново", () => {
    const a: Attachment = { kind: "video", url: "/uploads/old_0123456789abcdef.mp4", thumbUrl: "/uploads/old_0123456789abcdef.jpg" };
    const { container } = render(<VideoAttachment attachment={a} messageId="m1" />);
    fireEvent.error(container.querySelector("img")!);
    fireEvent.error(container.querySelector("video")!);
    expect(container.querySelector("video")).toBeNull();
    const plate = screen.getByRole("button", { name: "Повторить загрузку: Видео" });
    fireEvent.click(plate);
    expect(screen.queryByText("Не загрузилось")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toMatch(/^\/uploads\/old_0123456789abcdef\.jpg\?r=/);
  });


  it("видео: новая обложка после ошибки сбрасывает состояние старого источника", () => {
    const attachment: Attachment = {
      kind: "video",
      url: "/uploads/original.mp4",
      thumbUrl: "/uploads/old-poster.jpg",
    };
    const { container, rerender } = render(<VideoAttachment attachment={attachment} messageId="m1" />);
    fireEvent.error(container.querySelector("img")!);
    fireEvent.error(container.querySelector("video")!);
    expect(screen.getByText("Не загрузилось")).toBeTruthy();

    rerender(<VideoAttachment attachment={{ ...attachment, posterUrl: "/uploads/new-poster.jpg" }} messageId="m1" />);
    expect(screen.queryByText("Не загрузилось")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/uploads/new-poster.jpg");
  });

  it("видео без обложки в альбоме загружает первый кадр, чтобы не оставаться чёрным", () => {
    const attachment: Attachment = { kind: "video", url: "/uploads/album.mp4" };
    const { container } = render(<VideoAttachment attachment={attachment} messageId="m1" inAlbum priority={false} />);
    expect(container.querySelector("video")?.getAttribute("preload")).toBe("metadata");
  });

  it("видео: «обрабатывается» у старого сообщения — обычная кнопка, у свежего — индикатор", () => {
    const a: Attachment = { kind: "video", url: "/uploads/v_0123456789abcdef.mp4", previewPending: true };
    const { rerender } = render(<VideoAttachment attachment={a} messageId="m1" sentAt={new Date().toISOString()} />);
    expect(screen.getByText("Видео обрабатывается")).toBeTruthy();
    rerender(<VideoAttachment attachment={a} messageId="m1" sentAt="2026-09-01T10:00:00.000Z" />);
    expect(screen.queryByText("Видео обрабатывается")).toBeNull();
  });

  it("видео без даты сообщения не зависает в состоянии обработки", () => {
    const a: Attachment = { kind: "video", url: "/uploads/v_0123456789abcdef.mp4", previewPending: true };

    render(<VideoAttachment attachment={a} messageId="m1" />);

    expect(screen.queryByText("Видео обрабатывается")).toBeNull();
    expect(screen.getByLabelText("Видео")).toBeTruthy();
  });

  it("видео: новый источник после обработки заменяет ошибочную плитку", () => {
    const attachment: Attachment = { kind: "video", url: "/uploads/original.mov" };
    const { container, rerender } = render(<VideoAttachment attachment={attachment} messageId="m1" />);
    fireEvent.error(container.querySelector("video")!);
    expect(screen.getByText("Не загрузилось")).toBeTruthy();
    rerender(<VideoAttachment attachment={{ ...attachment, previewUrl: "/uploads/preview.mp4" }} messageId="m1" />);
    expect(screen.queryByText("Не загрузилось")).toBeNull();
    expect(container.querySelector("video")?.getAttribute("src")).toContain("/uploads/preview.mp4");
  });

  it("просмотрщик не оставляет фото в вечной начальной загрузке", () => {
    vi.useFakeTimers();
    render(<MediaViewer items={[{ kind: "image", url: "/uploads/stalled-viewer.jpg" }]} index={0} onClose={() => {}} />);
    expect(screen.getByText("Загрузка фото…")).toBeTruthy();
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.getByText("Не удалось загрузить")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Повторить" })).toBeTruthy();
  });

  it("просмотрщик не оставляет видео в вечной начальной загрузке", () => {
    vi.useFakeTimers();
    render(<MediaViewer items={[{ kind: "video", url: "/uploads/stalled-viewer.mp4" }]} index={0} onClose={() => {}} />);
    expect(screen.getByText("Загрузка видео…")).toBeTruthy();
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.getByText("Не удалось загрузить")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Повторить" })).toBeTruthy();
  });

  it("просмотр видео: повтор снова пробует оба источника и сохраняет подписанную ссылку", () => {
    const preview = "/uploads/preview.mp4?signature=preview";
    const original = "/uploads/original.mov?signature=original";
    render(<MediaViewer items={[{ kind: "video", url: preview, fallbackUrl: original }]} index={0} onClose={() => {}} />);
    const video = () => document.querySelector("video")!;
    expect(screen.getByText("Загрузка видео…")).toBeTruthy();
    fireEvent.error(video());
    expect(video().getAttribute("src")).toBe(original);
    fireEvent.error(video());
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(video().getAttribute("src")).toBe(preview);
    fireEvent.error(video());
    expect(video().getAttribute("src")).toBe(original);
    fireEvent.playing(video());
    expect(screen.queryByText("Загрузка видео…")).toBeNull();
  });

  it("кружок: ролик не загрузился — спрятан, вместо «играть» — «Не загрузилось»", () => {
    const a: Attachment = { kind: "video-note", url: "/uploads/n_0123456789abcdef.mp4", durationSec: 7 };
    const { container } = render(<VideoNotePlayer attachment={a} message={msg()} senderName="Боб" />);
    const video = container.querySelector("video")!;
    expect(screen.getByLabelText("Смотреть видеосообщение")).toBeTruthy();
    failMedia(video);
    expect(video.hidden).toBe(true);
    expect(screen.getByLabelText("Повторить загрузку видеосообщения")).toBeTruthy();
    expect(screen.getByText("Не загрузилось")).toBeTruthy();
  });

  it("голосовое: файл не отдался — кнопка «Повторить загрузку» и подсказка вместо длительности", () => {
    const a: Attachment = { kind: "voice", url: "/uploads/v_fedcba9876543210.ogg", durationSec: 3 };
    const m = msg({ id: "m-voice-fail" });
    render(<VoicePlayer attachment={a} message={m} senderName="Боб" />);
    expect(screen.getByLabelText("Слушать")).toBeTruthy();
    failMedia(audioFor(`${m.id}:${a.url}`, a.url!));
    expect(screen.getByLabelText("Повторить загрузку")).toBeTruthy();
    expect(screen.getByText(/Не загрузилось/)).toBeTruthy();
  });
  it("фото: после ошибки нажатие по плитке повторяет загрузку", () => {
    const a: Attachment = { kind: "image", url: "/uploads/photo.jpg", thumbUrl: "/uploads/photo-thumb.jpg" };
    const { container } = render(<ImageAttachment attachment={a} />);
    fireEvent.error(container.querySelector("img")!);
    expect(screen.getByText("Не загрузилось")).toBeTruthy();
    const tile = screen.getByRole("button", { name: "Повторить загрузку: Фото" });
    fireEvent.click(tile);
    expect(screen.queryByText("Не загрузилось")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toMatch(/^\/uploads\/photo-thumb\.jpg\?r=/);
  });

});
