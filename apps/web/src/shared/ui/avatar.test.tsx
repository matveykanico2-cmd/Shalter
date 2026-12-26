import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Avatar } from "./avatar";

afterEach(cleanup);

describe("Avatar", () => {
  it("смайл важнее фото: у профиля фото остаются в галерее, а на аватарке — смайл", () => {
    const { container } = render(<Avatar name="Аня" image="/a.png" emoji="🌻" />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("🌻");
  });

  it("показывает инициалы до загрузки фото, включая смену источника", () => {
    const { container, rerender } = render(<Avatar name="Аня Петрова" image="/a.png" />);
    expect(container.textContent).toBe("АП");
    fireEvent.load(container.querySelector("img")!);
    expect(container.textContent).toBe("");
    rerender(<Avatar name="Аня Петрова" image="/b.png" />);
    expect(container.textContent).toBe("АП");
  });

  it("показывает инициалы под стикером до его загрузки", () => {
    const { container } = render(<Avatar name="Аня Петрова" emoji="sticker:/sticker.webp" />);
    expect(container.textContent).toBe("АП");
    const image = container.querySelector("img")!;
    fireEvent.load(image);
    expect(container.textContent).toBe("");
  });

  it("показывает инициалы под видеоаватаром до первого кадра", () => {
    const { container } = render(<Avatar name="Аня Петрова" image="video:/avatar.mp4" />);
    expect(container.textContent).toBe("АП");
    fireEvent.loadedData(container.querySelector("video")!);
    expect(container.textContent).toBe("");
  });

  it("повторно загружает фото после восстановления сети", () => {
    const { container } = render(<Avatar name="Аня" image="/a.png" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    fireEvent(window, new Event("online"));
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/a.png");
  });

  it("сбрасывает ошибку при смене URL аватара", () => {
    const { container, rerender } = render(<Avatar name="Аня" image="/a.png" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    rerender(<Avatar name="Аня" image="/b.png" />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/b.png");
  });

  it("для виртуального списка можно отключить отложенную загрузку фото", () => {
    const { container } = render(<Avatar name="Аня" image="/a.png" eager />);
    expect(container.querySelector("img")?.getAttribute("loading")).toBe("eager");
  });

  it("без смайла — фото, без фото — инициалы", () => {
    const { container, rerender } = render(<Avatar name="Аня Петрова" image="/a.png" />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/a.png");
    rerender(<Avatar name="Аня Петрова" />);
    expect(container.textContent).toBe("АП");
  });
});
