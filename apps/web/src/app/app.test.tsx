import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ws } from "@/shared/api";
import { fakeApi, FakeSocket,fakeSocket } from "@/shared/lib/test";

import { App } from "./app";

const ME = { id: "u_test12345", name: "Аня" };

const group = {
  id: "c_group0001",
  type: "group",
  title: "Семья",
  memberIds: ["u_test12345"],
  adminIds: [],
  moderatorIds: [],
  ownerIds: [],
  archived: false,
  pinned: false,
  pinOrder: null,
  muted: false,
  mutedUntil: null,
  createdAt: "2026-10-01T10:00:00.000Z",
  lastMessage: null,
  unreadCount: 0,
  hasUnreadMention: false,
  otherUser: null,
  draft: null,
};

const bootstrap = { body: { settings: {}, chats: [group], folders: [], contactIds: [] } };

beforeEach(() => {
  fakeSocket();
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(380);
});

afterEach(() => {
  // Список чатов прошлого запуска (shared/lib/local-cache) не должен перейти в следующий тест.
  localStorage.clear();
  ws.stop();
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("вход и оболочка", () => {
  it("после восстановления сети автоматически повторяет проверку сессии", async () => {
    let attempts = 0;
    fakeApi({
      "GET /api/auth/session": () => {
        attempts++;
        return attempts <= 3 ? { status: 503, body: { error: "offline" } } : { body: { user: null, accounts: [] } };
      },
    });
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });

    render(<App />);
    expect(await screen.findByRole("alert", undefined, { timeout: 5000 })).toBeTruthy();

    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
    window.dispatchEvent(new Event("online"));

    expect(await screen.findByText("Рады видеть вас снова")).toBeTruthy();
    expect(attempts).toBe(4);
  });

  it("без сессии — экран входа, сокет не открывается", async () => {
    fakeApi({ "GET /api/auth/session": { body: { user: null, accounts: [] } } });
    window.history.replaceState(null, "", "/chat/c_abc");
    render(<App />);
    expect(await screen.findByText("Рады видеть вас снова")).toBeTruthy();
    expect(window.location.pathname).toBe("/login");
    expect(FakeSocket.sockets).toHaveLength(0);
  });

  it("с сессией — оболочка; /login уводит в приложение", async () => {
    fakeApi({ "GET /api/auth/session": { body: { user: ME, accounts: [] } }, "GET /api/bootstrap": bootstrap, "GET /api/communities/joined": { body: { communities: [] } } });
    window.history.replaceState(null, "", "/login");
    render(<App />);
    expect(await screen.findByText("Выберите чат")).toBeTruthy();
    expect(screen.getByRole("navigation").querySelector("[title='Аккаунты']")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Чаты" })).toBeTruthy();
    expect(window.location.pathname).toBe("/");
  });

  it("/login?reason=revoked (сюда ведёт сокет, закрытый сервером) — с пояснением", async () => {
    fakeApi({ "GET /api/auth/session": { body: { user: null, accounts: [] } } });
    window.history.replaceState(null, "", "/login?reason=revoked");
    render(<App />);
    expect(await screen.findByText("Сеанс на этом устройстве был завершён — войдите снова.")).toBeTruthy();
  });
});

describe("список чатов в оболочке", () => {
  it("чаты из /api/bootstrap — без отдельного /api/chats; сокет открыт; чат открывается по ссылке", async () => {
    const { calls } = fakeApi({ "GET /api/auth/session": { body: { user: ME, accounts: [] } }, "GET /api/bootstrap": bootstrap, "GET /api/communities/joined": { body: { communities: [] } } });
    render(<App />);
    const row = await screen.findByRole("button", { name: /Семья/ });
    // Кроме входа и bootstrap — только сверка входящих звонков, версия приложения, полоса историй и сообщества.
    const side = new Set(["GET /api/calls", "GET /api/version", "GET /api/stories", "GET /api/communities/joined", "GET /api/ads/serve?placement=chats", "GET /api/gifts", "GET /api/gifts/custom"]);
    expect(calls.map((c) => c.key).filter((k) => !side.has(k))).toEqual(["GET /api/auth/session", "GET /api/bootstrap"]);
    expect(FakeSocket.last().url).toBe(`ws://${window.location.host}/ws`);

    fireEvent.click(row);
    expect(await screen.findByRole("heading", { name: "Семья" })).toBeTruthy();
    expect(window.location.pathname).toBe("/chat/c_group0001");
    expect(row.getAttribute("aria-current")).toBe("page");
  });

  it("при смене аккаунта в другой вкладке загружает его чаты и сбрасывает поиск", async () => {
    const other = { id: "u_other1234", name: "Олег" };
    let active = ME;
    fakeApi({
      "GET /api/auth/session": () => ({ body: { user: active, accounts: [] } }),
      "GET /api/bootstrap": () => active === ME ? bootstrap : { body: {
        ...bootstrap.body,
        chats: [{ ...group, id: "c_other0001", title: "Работа", memberIds: [other.id] }],
      } },
      "GET /api/communities/joined": { body: { communities: [] } },
    });
    const clock = vi.spyOn(Date, "now");
    const now = Date.now();
    render(<App />);
    expect(await screen.findByRole("button", { name: /Семья/ })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Семья" } });
    active = other;
    clock.mockReturnValue(now + 6000);
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Семья/ })).toBeNull());
    expect(await screen.findByRole("button", { name: /Работа/ })).toBeTruthy();
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
  });

  it("временная ошибка открытия чата позволяет повторить запрос", async () => {
    let attempts = 0;
    fakeApi({
      "GET /api/auth/session": { body: { user: ME, accounts: [] } },
      "GET /api/bootstrap": bootstrap,
      "GET /api/communities/joined": { body: { communities: [] } },
      "GET /api/chats/c_direct": () => ++attempts === 1
        ? { status: 408, body: { error: "timeout" } }
        : { body: { chat: { ...group, id: "c_direct", title: "Новый чат", permissions: null }, members: [] } },
      "GET /api/chats/c_direct/messages?limit=60": { body: { messages: [], hasMore: false, replyTargets: {} } },
    });
    window.history.replaceState(null, "", "/chat/c_direct");
    render(<App />);
    expect(await screen.findByText("Не удалось открыть чат")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByRole("heading", { name: "Новый чат" })).toBeTruthy();
  });

  it("неизвестный чат — «Чат не найден»", async () => {
    fakeApi({ "GET /api/auth/session": { body: { user: ME, accounts: [] } }, "GET /api/bootstrap": bootstrap, "GET /api/communities/joined": { body: { communities: [] } } });
    window.history.replaceState(null, "", "/chat/c_nope");
    render(<App />);
    expect(await screen.findByText("Чат не найден")).toBeTruthy();
  });

});
