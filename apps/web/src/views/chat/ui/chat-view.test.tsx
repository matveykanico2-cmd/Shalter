import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UserProfileHost } from "@/widgets/user-profile";

import { getCall, hangup } from "@/features/call";

import { chatQueries, type ChatSummary } from "@/entities/chat";
import type { Message } from "@/entities/message";
import { sessionQueries } from "@/entities/session";
import { settingsQueries } from "@/entities/settings";
import { closeUserProfile } from "@/entities/user";

import { ws } from "@/shared/api";
import { fakeApi, fakeMedia, FakeMediaRecorder, fakeRtc, FakeSocket, fakeSocket, FakeXhr, fakeXhr } from "@/shared/lib/test";
import { AskHost, BrowserHost, NowPlayingBar, Toaster } from "@/shared/ui";

import { ChatView } from "./chat-view";

/** Текст с эмодзи-картинками (EmojiText): сравниваем с alt вместо картинок, у самого глубокого элемента. */
const withEmoji = (text: string) => (_: string, el: Element | null) => {
  const flat = (node: Element): string => [...node.childNodes].map((n) => (n instanceof HTMLImageElement ? n.alt : n instanceof Element ? flat(n) : (n.textContent ?? ""))).join("");
  return !!el && flat(el) === text && ![...el.children].some((c) => flat(c) === text);
};

const ME = { id: "u_me0000000", name: "Аня", blockedUserIds: [] as string[] };
const LENA = { id: "u_lena00000", name: "Лена", avatarColor: "#f00" };
const HISTORY = "GET /api/chats/c_1/messages?limit=60";

function chat(patch: Partial<ChatSummary> = {}): ChatSummary {
  return {
    id: "c_1",
    type: "group",
    title: "Семья",
    adminIds: [],
    moderatorIds: [],
    ownerIds: [],
    memberIds: [ME.id, LENA.id],
    membersCount: 2,
    memberTitles: {},
    restrictions: {},
    archived: false,
    pinned: false,
    muted: false,
    mutedUntil: null,
    createdAt: "2026-10-01T10:00:00.000Z",
    lastMessage: null,
    unreadCount: 2,
    hasUnreadMention: false,
    otherUser: null,
    draft: null,
    ...patch,
  } as ChatSummary;
}

let seq = 0;
function msg(text: string, patch: Partial<Message> = {}): Message {
  seq += 1;
  return {
    id: `m_${seq}`,
    chatId: "c_1",
    senderId: LENA.id,
    type: "text",
    text,
    createdAt: new Date(Date.UTC(2026, 9, 22, 10, seq)).toISOString(),
    pinned: false,
    replyToId: null,
    reactions: [],
    readByIds: [],
    deletedForIds: [],
    mentionedUserIds: [],
    views: null,
    ...patch,
  };
}

const page = (messages: Message[], patch = {}) => ({ body: { messages, hasMore: false, firstUnreadId: null, replyTargets: {}, ...patch } });

function renderChat(c: ChatSummary = chat(), cacheList = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(sessionQueries.current().queryKey, { user: ME } as never);
  if (cacheList) client.setQueryData(chatQueries.list().queryKey, [c]);
  const router = createMemoryRouter(
    [
      {
        // Профиль — панель поверх экранов, «сейчас играет» — над ними, как в оболочке (app/ui/app-routes.tsx).
        element: (
          <>
            <NowPlayingBar />
            <Outlet />
            <UserProfileHost />
          </>
        ),
        children: [
          { path: "/chat/:chatId", element: <ChatView /> },
          { path: "/call/:callId", element: <p>Экран звонка</p> },
          { path: "/social-profile/:userId", element: <p>Социальный профиль</p> },
          { path: "/", element: <p>Список чатов</p> },
        ],
      },
    ],
    { initialEntries: [`/chat/${c.id}`] }
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
      <BrowserHost />
      <Toaster />
      <AskHost />
    </QueryClientProvider>
  );
  return { client, router };
}

/** Пузыри только в ленте чата — без панели ветки поверх. */
const feedBubbles = () => [...screen.getByRole("log", { name: "Сообщения" }).querySelectorAll("[data-message-id]")].map((el) => el.getAttribute("data-message-id"));
const bubbles = () => [...document.querySelectorAll("[data-message-id]")].map((el) => el.getAttribute("data-message-id"));
const card = (c: ChatSummary = chat()) => ({ body: { chat: c, members: [ME, LENA], commands: null, paidMessages: null } });

beforeEach(() => {
  seq = 0;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(600);
  fakeSocket();
});

afterEach(() => {
  ws.stop();
  closeUserProfile();
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("открытый чат", () => {
  it("показывает загрузчик, пока чат ещё загружается, а не пустую область", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));

    renderChat(chat(), false);

    expect(await screen.findByRole("status", { name: "Загрузка" })).toBeTruthy();
  });

  it("история с плашками, автором, ответом; счётчик в списке гаснет", async () => {
    const first = msg("Привет **всем**");
    const reply = msg("и тебе", { senderId: ME.id, replyToId: first.id, readByIds: [ME.id, LENA.id] });
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([first, reply], { firstUnreadId: first.id }) });
    const { client } = renderChat();

    expect(await screen.findByText("всем")).toBeTruthy();
    expect(screen.getByText("Непрочитанные сообщения")).toBeTruthy();
    // Имя автора в группе берём из участников, у своего — нет.
    expect(await screen.findAllByText("Лена")).toHaveLength(2);
    const mine = document.querySelector(`[data-message-id="${reply.id}"]`)!;
    expect(within(mine as HTMLElement).getByLabelText("Прочитано")).toBeTruthy();
    expect(within(mine as HTMLElement).getByRole("button", { name: /Лена/ })).toBeTruthy();
    await waitFor(() => expect(client.getQueryData(chatQueries.list().queryKey)?.[0]?.unreadCount).toBe(0));
  });

  it("отправка: временный пузырь, затем настоящее сообщение и сверка", async () => {
    let onServer = [msg("старое")];
    const sent = msg("новое", { senderId: ME.id });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: () => page(onServer),
      "POST /api/chats/c_1/messages": () => {
        onServer = [...onServer, sent];
        return { body: { message: sent } };
      },
      "POST /api/chats/c_1/draft": { body: { ok: true } },
      "POST /api/chats/c_1/typing": { body: { ok: true } },
    });
    renderChat();
    await screen.findByText("старое");

    const input = screen.getByRole("textbox", { name: "Сообщение" });
    fireEvent.change(input, { target: { value: "новое" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect((input as HTMLTextAreaElement).value).toBe("");
    await waitFor(() => expect(bubbles()).toEqual(["m_1", sent.id]));
    const send = calls.find((c) => c.key === "POST /api/chats/c_1/messages")!;
    expect(send.body).toMatchObject({ text: "новое", replyToId: null });
    expect(String((send.body as { clientId: string }).clientId)).toMatch(/^local_/);
    await waitFor(() => expect(calls.filter((c) => c.key === HISTORY).length).toBeGreaterThan(1));
  });

  it("без сети пузырь ждёт и уходит, когда сеть появилась, — тем же clientId", async () => {
    const sent = msg("в метро", { senderId: ME.id });
    let online = false;
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([]),
      "POST /api/chats/c_1/messages": () => {
        if (!online) throw new TypeError("Failed to fetch");
        return { body: { message: sent } };
      },
      ...typingRoutes,
    });
    renderChat();
    const input = await screen.findByRole("textbox", { name: "Сообщение" });
    fireEvent.change(input, { target: { value: "в метро" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(calls.filter((c) => c.key === "POST /api/chats/c_1/messages")).toHaveLength(1));
    expect(bubbles()).toHaveLength(1);
    expect(screen.queryByRole("status")).toBeNull();
    online = true;
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(bubbles()).toEqual([sent.id]));
    const ids = calls.filter((c) => c.key === "POST /api/chats/c_1/messages").map((c) => (c.body as { clientId: string }).clientId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it("отлистали вверх — на «К последним сообщениям» число новых чужих сообщений", async () => {
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([msg("раз"), msg("два")]), ...typingRoutes });
    renderChat();
    await screen.findByText("два");
    ws.start();
    act(() => FakeSocket.last().open());
    const log = screen.getByRole("log", { name: "Сообщения" });
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 3000 });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 500 });
    log.scrollTop = 0;
    fireEvent.scroll(log);
    const down = await screen.findByTitle("К последним сообщениям");
    act(() => FakeSocket.last().receive({ type: "message:new", chatId: "c_1", message: msg("три") }));
    act(() => FakeSocket.last().receive({ type: "message:new", chatId: "c_1", message: msg("четыре") }));
    await waitFor(() => expect(down.textContent).toBe("2"));
  });

  it("message:read — сверка: своё, ушедшее не отсюда («Отправить сейчас»), появляется в ленте", async () => {
    const first = msg("раз");
    let history = page([first]);
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: () => history, ...typingRoutes });
    renderChat();
    await screen.findByText("раз");
    ws.start();
    act(() => FakeSocket.last().open());
    const sent = msg("из запланированных", { senderId: ME.id });
    history = page([first, sent]);
    act(() => FakeSocket.last().receive({ type: "message:read", chatId: "c_1", readerId: LENA.id, messageIds: [sent.id], readAt: sent.createdAt }));
    expect(await screen.findByText("из запланированных")).toBeTruthy();
  });

  it("ответ на сообщение уходит с replyToId; ошибка возвращает текст в поле", async () => {
    const first = msg("вопрос");
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([first]),
      "POST /api/chats/c_1/messages": { status: 403, body: { error: "Вам запрещено писать в этом чате" } },
      "POST /api/chats/c_1/draft": { body: { ok: true } },
      "POST /api/chats/c_1/typing": { body: { ok: true } },
    });
    renderChat();
    await screen.findByText("вопрос");

    fireEvent.click(screen.getByTitle("Ответить"));
    expect(screen.getByText("Ответ Лена")).toBeTruthy();
    const input = screen.getByRole("textbox", { name: "Сообщение" });
    fireEvent.change(input, { target: { value: "ответ" } });
    fireEvent.click(screen.getByRole("button", { name: /^Отправить \(/ }));

    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Вам запрещено писать в этом чате");
    expect((input as HTMLTextAreaElement).value).toBe("ответ");
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({ replyToId: first.id });
    expect(bubbles()).toEqual([first.id]);
  });

  it("события сокета: новое сразу в ленте, правка, удаление, прочтение", async () => {
    const mine = msg("моё", { senderId: ME.id, readByIds: [ME.id] });
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([mine]) });
    renderChat();
    ws.start();
    act(() => FakeSocket.last().open());
    await screen.findByText("моё");
    const socket = FakeSocket.last();

    const live = msg("живое");
    act(() => socket.receive({ type: "message:new", chatId: "c_1", message: live }));
    expect(await screen.findByText("живое")).toBeTruthy();

    act(() => socket.receive({ type: "message:updated", chatId: "c_1", message: { ...live, text: "исправлено", editedAt: live.createdAt } }));
    expect(await screen.findByText("исправлено")).toBeTruthy();
    expect(screen.getByText("изменено")).toBeTruthy();

    act(() => socket.receive({ type: "message:read", chatId: "c_1", readerId: LENA.id, messageIds: [mine.id] }));
    await waitFor(() => expect(screen.getByLabelText("Прочитано")).toBeTruthy());

    act(() => socket.receive({ type: "message:deleted", chatId: "c_1", id: live.id }));
    await waitFor(() => expect(screen.queryByText("исправлено")).toBeNull());

    // Чужой чат ленту не трогает.
    act(() => socket.receive({ type: "message:new", chatId: "c_other", message: msg("не сюда", { chatId: "c_other" }) }));
    expect(screen.queryByText("не сюда")).toBeNull();
  });

  it("подписчик канала не пишет; ограничение — с датой", async () => {
    fakeApi({ "GET /api/chats/c_1": card(chat({ type: "channel" })), [HISTORY]: page([msg("пост")]) });
    renderChat(chat({ type: "channel" }));
    await screen.findByText("пост");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByTitle("Ответить")).toBeNull();
    cleanup();

    const restricted = chat({ restrictions: { [ME.id]: "forever" } });
    fakeApi({ "GET /api/chats/c_1": card(restricted), [HISTORY]: page([]) });
    renderChat(restricted);
    expect(await screen.findByText("Вам запрещено писать в этом чате")).toBeTruthy();
    expect(await screen.findByText("Сообщений пока нет — напишите первым")).toBeTruthy();
  });

  it("пост канала от имени аккаунта показывает автора и его аватар", async () => {
    const channel = chat({ type: "channel", title: "Новости" });
    const post = msg("Авторский пост", { senderId: LENA.id, signedBy: LENA.name, views: 3 });
    fakeApi({ "GET /api/chats/c_1": card(channel), [HISTORY]: page([post]) });
    renderChat(channel);

    const row = await screen.findByText("Авторский пост");
    const message = row.closest("[data-message-id]") as HTMLElement;
    expect(within(message).getByRole("button", { name: LENA.name })).toBeTruthy();
    expect(within(message).getByTitle(`Профиль: ${LENA.name}`)).toBeTruthy();
  });
});

const bubble = (id: string) => document.querySelector(`[data-message-id="${id}"]`) as HTMLElement;
const openMenu = (id: string) => fireEvent.contextMenu(bubble(id), { clientX: 10, clientY: 10 });
const menuItems = () => within(screen.getByRole("menu", { name: "Действия с сообщением" })).getAllByRole("button").map((b) => b.textContent);
const typingRoutes = { "POST /api/chats/c_1/draft": { body: { ok: true } }, "POST /api/chats/c_1/typing": { body: { ok: true } } };

describe("действия с сообщением", () => {
  it("меню своего сообщения в группе; «Изменить» — правка в поле ввода, сразу в ленте", async () => {
    const mine = msg("было", { senderId: ME.id });
    let edited: Message | null = null;
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: () => page([edited ?? mine]),
      [`PATCH /api/chats/c_1/messages/${mine.id}`]: (body) => {
        edited = { ...mine, text: String(body.text), editedAt: mine.createdAt };
        return { body: { message: edited } };
      },
      ...typingRoutes,
    });
    renderChat();
    await screen.findByText("было");

    openMenu(mine.id);
    expect(menuItems()).toEqual(["Реакции", "Ответить", "Переслать", "Копировать текст", "Выделить текст", "Копировать ссылку", "Выбрать", "Ответить в теме", "Перевести", "Изменить", "Удалить"]);
    fireEvent.click(screen.getByRole("button", { name: "Реакции" }));
    expect(screen.getByRole("menu", { name: "Реакции" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    openMenu(mine.id);
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByText("Изменение")).toBeTruthy();
    const input = screen.getByRole("textbox", { name: "Сообщение" }) as HTMLTextAreaElement;
    expect(input.value).toBe("было");

    fireEvent.change(input, { target: { value: "стало " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByText("стало")).toBeTruthy();
    expect(input.value).toBe("");
    expect(screen.queryByText("Изменение")).toBeNull();
    expect(calls.find((c) => c.key.startsWith("PATCH"))?.body).toEqual({ text: "стало" });
    // Правка не трогает черновик.
    expect(calls.some((c) => c.key === "POST /api/chats/c_1/draft")).toBe(false);
  });

  it("стрелка вверх в пустом поле — правка последнего своего; Escape — отмена с возвратом набранного", async () => {
    const mine = msg("моё", { senderId: ME.id });
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([mine, msg("чужое")]), ...typingRoutes });
    renderChat();
    await screen.findByText("моё");
    const input = screen.getByRole("textbox", { name: "Сообщение" }) as HTMLTextAreaElement;

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("моё");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(screen.queryByText("Изменение")).toBeNull();
  });

  it("ошибка правки оставляет режим редактирования и текст для повторной попытки", async () => {
    const mine = msg("исходный", { senderId: ME.id });
    fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([mine]),
      [`PATCH /api/chats/c_1/messages/${mine.id}`]: { status: 403, body: { error: "Сообщение уже изменено" } },
    });
    renderChat();
    await screen.findByText("исходный");

    openMenu(mine.id);
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    const input = screen.getByRole("textbox", { name: "Сообщение" }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "новая версия" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect((await screen.findByRole("alert")).textContent).toContain("Сообщение уже изменено");
    expect(screen.getByText("Изменение")).toBeTruthy();
    expect(input.value).toBe("новая версия");
  });

  it("удаление у всех; отказ сервера возвращает сообщение и показывает причину", async () => {
    const a = msg("первое", { senderId: ME.id });
    const b = msg("второе", { senderId: ME.id });
    let status = 200;
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([a, b]),
      [`DELETE /api/chats/c_1/messages/${b.id}`]: (body) => ({ status, body: status === 200 ? { ok: true, id: b.id, forEveryone: body.forEveryone } : { error: "Нельзя" } }),
    });
    renderChat();
    await screen.findByText("второе");

    status = 403;
    openMenu(b.id);
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
    const dialog = screen.getByRole("dialog", { name: "Удалить сообщение?" });
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Удалить" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bubbles()).toEqual([a.id]);
    expect(await screen.findByText("Нельзя")).toBeTruthy();
    await waitFor(() => expect(bubbles()).toEqual([a.id, b.id]));
    expect(calls.find((c) => c.key.startsWith("DELETE"))?.body).toEqual({ forEveryone: true });

    status = 200;
    openMenu(b.id);
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(bubbles()).toEqual([a.id]));
    expect(calls.filter((c) => c.key.startsWith("DELETE")).at(-1)?.body).toEqual({ forEveryone: false });
  });

  it("чужое сообщение: удалить можно только у себя", async () => {
    const theirs = msg("чужое");
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([theirs]) });
    renderChat();
    await screen.findByText("чужое");
    openMenu(theirs.id);
    expect(menuItems()).not.toContain("Изменить");
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(within(dialog).getByText("Чужое сообщение можно убрать только из своей переписки.")).toBeTruthy();
  });

  it("двойное нажатие — реакции; нажатие на плашку ставит или убирает её", async () => {
    const theirs = msg("смешно");
    const reacted = { ...theirs, reactions: [{ emoji: "😂", userIds: [ME.id] }] };
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([theirs]),
      [`POST /api/chats/c_1/messages/${theirs.id}/react`]: () => ({ body: { message: calls.filter((c) => c.key.endsWith("/react")).length % 2 ? reacted : theirs } }),
    });
    renderChat();
    await screen.findByText("смешно");

    fireEvent.pointerUp(bubble(theirs.id), { clientX: 5, clientY: 5 });
    fireEvent.pointerUp(bubble(theirs.id), { clientX: 6, clientY: 5 });
    const strip = screen.getByRole("group", { name: "Реакции" });
    fireEvent.click(within(strip).getByRole("button", { name: "😂" }));
    const pill = await screen.findByRole("button", { name: "😂 1" });
    expect(pill.getAttribute("aria-pressed")).toBe("true");
    expect(calls.find((c) => c.key.endsWith("/react"))?.body).toEqual({ emoji: "😂" });

    fireEvent.click(pill);
    await waitFor(() => expect(calls.filter((c) => c.key.endsWith("/react"))).toHaveLength(2));
    expect(calls.filter((c) => c.key.endsWith("/react")).at(-1)?.body).toEqual({ emoji: "😂" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "😂 1" })).toBeNull());
  });

  it("плашка реакций: Premium с замком, ▾ — все эмодзи и стикеры; кто поставил — правой кнопкой", async () => {
    const theirs = msg("ура", { reactions: [{ emoji: "🔥", userIds: [LENA.id] }] });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([theirs]),
      [`POST /api/chats/c_1/messages/${theirs.id}/react`]: (body) => ({
        body: { message: { ...theirs, reactions: [...theirs.reactions, { emoji: String(body.emoji), userIds: [ME.id] }] } },
      }),
    });
    renderChat();
    await screen.findByText("ура");
    const openBar = () => {
      fireEvent.pointerUp(bubble(theirs.id), { clientX: 5, clientY: 5 });
      fireEvent.pointerUp(bubble(theirs.id), { clientX: 6, clientY: 5 });
      return screen.getByRole("menu", { name: "Реакции" });
    };

    // Без Premium его реакции видны, но не ставятся.
    const locked = within(openBar()).getByRole("button", { name: "💎" });
    expect(locked.title).toBe("Реакция для Premium");
    fireEvent.click(locked);
    expect(await screen.findByText("Реакция для Premium")).toBeTruthy();
    expect(calls.some((c) => c.key.endsWith("/react"))).toBe(false);

    fireEvent.click(within(openBar()).getByRole("button", { name: "Все реакции" }));
    const bar = screen.getByRole("menu", { name: "Реакции" });
    expect(within(bar).getByText("Эмодзи")).toBeTruthy();
    fireEvent.click(within(bar).getByRole("button", { name: "Привет" }));
    expect(calls.find((c) => c.key.endsWith("/react"))?.body).toEqual({ emoji: "sticker:art_hello" });
    expect(await screen.findByRole("button", { name: "sticker:art_hello 1" })).toBeTruthy();

    // Кто поставил: имя и аватарка участника.
    const fire = screen.getByRole("button", { name: "🔥 1" });
    expect(within(fire).getByTitle("Лена")).toBeTruthy();
    fireEvent.contextMenu(fire, { clientX: 10, clientY: 10 });
    const who = screen.getByRole("menu", { name: "Реакции" });
    expect(within(who).getByText("🔥 — 1")).toBeTruthy();
    expect(within(who).getByText("Лена")).toBeTruthy();
    expect(within(who).getByRole("button", { name: "Открыть профиль Лена" })).toBeTruthy();
    expect(within(who).getByTitle("Лена")).toBeTruthy();
  });

  it("панель эмодзи: вставка в место курсора, «Недавние» при следующем открытии", async () => {
    localStorage.removeItem("shalter.recentEmoji");
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([]), ...typingRoutes });
    renderChat();
    await screen.findByText("Сообщений пока нет — напишите первым");
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение" });
    fireEvent.change(input, { target: { value: "привет мир" } });
    input.focus();
    input.setSelectionRange(6, 6);

    fireEvent.click(screen.getByTitle("Эмодзи"));
    const panel = screen.getByRole("menu", { name: "Эмодзи" });
    // Курсор остаётся в поле: панель не забирает фокус ни при открытии, ни после выбора.
    expect(document.activeElement).toBe(input);
    expect(within(panel).queryByRole("region", { name: "Недавние" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "😀" }));
    expect(input.value).toBe("привет😀 мир");
    // Панель остаётся открытой — можно добавить ещё.
    fireEvent.click(within(panel).getByRole("button", { name: "🐻" }));
    expect(input.value).toBe("привет😀🐻 мир");
    expect(document.activeElement).toBe(input);

    fireEvent.click(screen.getByTitle("Эмодзи"));
    expect(screen.queryByRole("menu", { name: "Эмодзи" })).toBeNull();
    fireEvent.click(screen.getByTitle("Эмодзи"));
    const recent = within(screen.getByRole("menu", { name: "Эмодзи" })).getByRole("region", { name: "Недавние" });
    expect(within(recent).getAllByRole("button").map((b) => b.textContent)).toEqual(["🐻", "😀"]);
  });

  it("закрепить в личке — плашка над лентой ведёт к сообщению; открепить крестиком", async () => {
    const dm = chat({ type: "dm", title: null, otherUser: { ...LENA, online: false } as ChatSummary["otherUser"] });
    let target = msg("важное");
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(dm),
      [HISTORY]: () => page([target]),
      [`POST /api/chats/c_1/messages/${target.id}/pin`]: (body) => {
        target = { ...target, pinned: !!body.pinned };
        return { body: { message: target } };
      },
    });
    renderChat(dm);
    await screen.findByText("важное");

    openMenu(target.id);
    fireEvent.click(screen.getByRole("button", { name: "Закрепить" }));
    const jump = await screen.findByTitle("Перейти к закреплённому");
    expect(jump.textContent).toContain("важное");
    expect(calls.find((c) => c.key.endsWith("/pin"))?.body).toEqual({ pinned: true });

    fireEvent.click(screen.getByTitle("Открепить"));
    await waitFor(() => expect(screen.queryByTitle("Перейти к закреплённому")).toBeNull());
    expect(calls.filter((c) => c.key.endsWith("/pin")).at(-1)?.body).toEqual({ pinned: false });
  });

  it("переслать в выбранный чат — с подписью, откуда", async () => {
    const other = chat({ id: "c_2", title: "Работа", unreadCount: 0 });
    const source = msg("новость");
    const forwarded = msg("новость", { id: "m_fwd", chatId: "c_2", senderId: ME.id });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([source]),
      "POST /api/chats/c_2/messages": { body: { message: forwarded } },
    });
    const { client } = renderChat();
    client.setQueryData(chatQueries.list().queryKey, [chat(), other]);
    await screen.findByText("новость");

    openMenu(source.id);
    fireEvent.click(screen.getByRole("button", { name: "Переслать" }));
    const dialog = screen.getByRole("dialog", { name: "Переслать сообщение" });
    expect(within(dialog).getByRole("button", { name: "Выберите чаты" })).toHaveProperty("disabled", true);
    fireEvent.click(within(dialog).getByRole("button", { name: /Работа/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Отправить (1)" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.find((c) => c.key === "POST /api/chats/c_2/messages")?.body).toMatchObject({
      text: "новость",
      forwardedFrom: { messageId: source.id, hideAuthor: false, chatId: "c_1", chatTitle: "Семья", senderId: LENA.id, senderName: "Лена" },
    });
    expect(client.getQueryData(chatQueries.list().queryKey)?.find((c) => c.id === "c_2")?.lastMessage?.id).toBe("m_fwd");
  });
});

describe("шапка чата", () => {
  it("группа: участники; «печатает» по событию сокета и гаснет", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([]) });
    renderChat();
    ws.start();
    act(() => FakeSocket.last().open());
    expect(await screen.findByText("2 участника")).toBeTruthy();

    act(() => FakeSocket.last().receive({ type: "typing:update", chatId: "c_1", userId: LENA.id, action: "typing" }));
    expect(screen.getByText("Лена печатает…")).toBeTruthy();
    act(() => vi.advanceTimersByTime(4100));
    expect(screen.queryByText("Лена печатает…")).toBeNull();
  });

  it("личка: «в сети» по событию присутствия", async () => {
    const dm = chat({ type: "dm", title: null, otherUser: { ...LENA, online: false } as ChatSummary["otherUser"] });
    fakeApi({ "GET /api/chats/c_1": card(dm), [HISTORY]: page([]) });
    renderChat(dm);
    ws.start();
    act(() => FakeSocket.last().open());
    expect(await screen.findByText("был(а) недавно")).toBeTruthy();
    act(() => FakeSocket.last().receive({ type: "presence:update", userId: LENA.id, online: true }));
    expect(await screen.findByText("в сети")).toBeTruthy();
  });

  it("заблокировавший собеседник: «был(а) недавно», без квитанции у сообщения", async () => {
    const dm = chat({ type: "dm", title: null, otherUser: { ...LENA, online: false, blockedViewer: true } as ChatSummary["otherUser"] });
    const mine = msg("не доставлено", { senderId: ME.id, readByIds: [ME.id] });
    fakeApi({ "GET /api/chats/c_1": card(dm), [HISTORY]: page([mine]) });
    renderChat(dm);

    expect(await screen.findByText("был(а) недавно")).toBeTruthy();
    await screen.findByText("не доставлено");
    const bubble = document.querySelector(`[data-message-id="${mine.id}"]`)!;
    expect(within(bubble as HTMLElement).queryByLabelText(/Доставлено|Прочитано/)).toBeNull();
  });
});

describe("вложения", () => {
  it("фото открывается в просмотре с автором и подписью; стрелки листают, Escape закрывает", async () => {
    const first = msg("закат", { attachments: [{ kind: "image", url: "/uploads/a_0000000000000001.jpg", width: 800, height: 600 }] });
    const second = msg("", { senderId: ME.id, attachments: [{ kind: "image", url: "/uploads/b_0000000000000002.jpg" }] });
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([first, second]) });
    renderChat();
    await screen.findByText("закат");
    fireEvent.click(within(bubble(first.id)).getByRole("button", { name: "Фото" }));
    const viewer = await screen.findByRole("dialog", { name: "Просмотр медиа" });
    expect(within(viewer).getByText("Лена")).toBeTruthy();
    expect(within(viewer).getByText(/1 из 2/)).toBeTruthy();
    expect(within(viewer).getByText("закат")).toBeTruthy();
    expect(within(viewer).getByTitle("Скачать")).toBeTruthy();

    // Клавиши слушает эффект — он подключается чуть позже, чем окно появилось в DOM.
    // Лишние нажатия на последнем фото ничего не делают.
    await waitFor(() => {
      fireEvent.keyDown(document, { key: "ArrowRight" });
      expect(within(viewer).getByText(/2 из 2/)).toBeTruthy();
    });
    expect(within(viewer).getByText("Вы")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    // Фото без подписи — время поверх картинки, отдельной строки текста нет.
    expect(within(bubble(second.id)).queryByText("закат")).toBeNull();
  });

  it("два фото — один альбом; файл и голосовое; в защищённой личке скачать нельзя", async () => {
    const dm = chat({ type: "dm", title: null, protectedBy: [LENA.id], otherUser: { ...LENA, online: false } as ChatSummary["otherUser"] });
    const album = msg("", { attachments: [{ kind: "image", url: "/uploads/a" }, { kind: "video", url: "/uploads/v", durationSec: 65 }] });
    const file = msg("", { attachments: [{ kind: "file", url: "/uploads/f", name: "Отчёт.pdf", size: 1.5 * 1024 * 1024 }] });
    const voice = msg("", { attachments: [{ kind: "voice", url: "/uploads/voice", durationSec: 7, waveform: [1, 31, 15], transcript: "привет" }] });
    fakeApi({ "GET /api/chats/c_1": card(dm), [HISTORY]: page([album, file, voice]) });
    renderChat(dm);
    await screen.findByText("Отчёт.pdf");

    expect(within(bubble(album.id)).getByRole("button", { name: "Фото" })).toBeTruthy();
    expect(within(bubble(album.id)).getByRole("button", { name: "Видео" })).toBeTruthy();
    expect(within(bubble(album.id)).getByText("1:05")).toBeTruthy();
    expect(within(bubble(file.id)).getByText("1,5 МБ")).toBeTruthy();
    expect(bubble(file.id).querySelector("a[download]")).toBeNull();

    expect(within(bubble(voice.id)).getByRole("button", { name: "Слушать" })).toBeTruthy();
    expect(within(bubble(voice.id)).getByText("0:07")).toBeTruthy();
    fireEvent.click(within(bubble(voice.id)).getByTitle("Расшифровка"));
    expect(within(bubble(voice.id)).getByText("привет")).toBeTruthy();

    fireEvent.click(within(bubble(album.id)).getByRole("button", { name: "Видео" }));
    const viewer = await screen.findByRole("dialog", { name: "Просмотр медиа" });
    expect(within(viewer).queryByTitle("Скачать")).toBeNull();
  });
});

describe("отправка файлов", () => {
  const png = (name: string) => new File(["x"], name, { type: "image/png" });
  const pick = (testId: string, files: File[]) => fireEvent.change(screen.getByTestId(testId), { target: { files } });

  it("фото: окно отправки, загрузка, сообщение с подписью из поля и спойлером", async () => {
    fakeXhr();
    const sent = msg("море", { senderId: ME.id, attachments: [{ kind: "image", url: "/uploads/a" }, { kind: "image", url: "/uploads/b" }] });
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([]), "POST /api/chats/c_1/messages": { body: { message: sent } }, ...typingRoutes });
    renderChat();
    await screen.findByText("Сообщений пока нет — напишите первым");
    fireEvent.change(screen.getByRole("textbox", { name: "Сообщение" }), { target: { value: "море" } });

    pick("attach-media", [png("1.png"), png("2.png")]);
    const dialog = screen.getByRole("dialog", { name: "Отправить 2 фото" });
    fireEvent.click(within(dialog).getByTitle("Ещё"));
    fireEvent.click(screen.getByRole("button", { name: "Скрыть под спойлер" }));
    expect(within(dialog).getByText("🫥 Фото и видео будут размыты — откроются по нажатию")).toBeTruthy();
    fireEvent.click(screen.getByTitle("Отправить (правый клик — другие варианты)"));
    expect(screen.queryByRole("dialog")).toBeNull();

    await waitFor(() => expect(FakeXhr.requests).toHaveLength(2));
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(FakeXhr.requests.map((x) => x.params.kind)).toEqual(["image", "image"]);
    act(() => FakeXhr.requests[0]!.respond(200, { url: "/uploads/a", name: "1.png" }));
    act(() => FakeXhr.requests[1]!.respond(200, { url: "/uploads/b", name: "2.png" }));

    await waitFor(() => expect(calls.some((c) => c.key === "POST /api/chats/c_1/messages")).toBe(true));
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({
      text: "море",
      attachments: [
        { kind: "image", url: "/uploads/a", spoiler: true },
        { kind: "image", url: "/uploads/b", spoiler: true },
      ],
    });
    expect((screen.getByRole("textbox", { name: "Сообщение" }) as HTMLTextAreaElement).value).toBe("");
    // У собеседника — «отправляет фото», потом отбой.
    expect(calls.filter((c) => c.key === "POST /api/chats/c_1/typing").map((c) => (c.body as { action: string }).action)).toEqual(
      expect.arrayContaining(["upload_photo", "cancel"])
    );
    await waitFor(() => expect(bubbles()).toEqual([sent.id]));
  });

  it("в канале админ публикует фото за звёзды: цена в окне, пост с paidMedia", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeXhr();
    const channel = chat({ type: "channel", adminIds: [ME.id] });
    const sent = msg("", { senderId: ME.id, attachments: [{ kind: "paid", meta: { stars: 50, count: 1, photos: 1, videos: 0 } }] });
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(channel), [HISTORY]: page([]), "POST /api/posts/c_1/publish": { body: { message: sent } }, ...typingRoutes });
    renderChat(channel);
    await screen.findByText("Сообщений пока нет — напишите первым");
    pick("attach-media", [png("1.png")]);
    const dialog = screen.getByRole("dialog", { name: "Отправить фото" });
    fireEvent.click(within(dialog).getByTitle("Ещё"));
    fireEvent.click(screen.getByRole("button", { name: "Размыть за звёзды ⭐" }));
    const ask = await screen.findByRole("dialog", { name: "Сколько звёзд стоит открыть фото и видео?" });
    fireEvent.change(within(ask).getByRole("textbox"), { target: { value: "50" } });
    fireEvent.click(within(ask).getByRole("button", { name: "Готово" }));
    expect(await within(dialog).findByText("⭐ Фото и видео откроют за 50 звёзд")).toBeTruthy();
    fireEvent.click(screen.getByTitle("Отправить (правый клик — другие варианты)"));
    await waitFor(() => expect(FakeXhr.requests).toHaveLength(1));
    act(() => FakeXhr.requests[0]!.respond(200, { url: "/uploads/a", name: "1.png" }));
    await act(() => vi.advanceTimersByTimeAsync(3100));
    await waitFor(() => expect(calls.find((c) => c.key === "POST /api/posts/c_1/publish")?.body).toMatchObject({ attachments: [{ kind: "image", url: "/uploads/a" }], paidMedia: { stars: 50 } }));
  });

  it("без сжатия — файлом; отменённое не отправляется; ошибка загрузки — над полем", async () => {
    fakeXhr();
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([]), ...typingRoutes });
    renderChat();
    await screen.findByText("Сообщений пока нет — напишите первым");

    pick("attach-media", [png("1.png"), png("2.png")]);
    fireEvent.click(within(screen.getByRole("dialog")).getByTitle("Ещё"));
    fireEvent.click(screen.getByRole("button", { name: "Отправить без сжатия" }));
    expect(screen.getByRole("dialog", { name: "Отправить 2 файла" })).toBeTruthy();
    fireEvent.click(screen.getByTitle("Отправить (правый клик — другие варианты)"));
    await waitFor(() => expect(FakeXhr.requests).toHaveLength(2));
    expect(FakeXhr.requests.map((x) => x.params.kind)).toEqual(["file", "file"]);

    fireEvent.click(screen.getAllByTitle("Отменить")[0]!);
    act(() => FakeXhr.requests[1]!.respond(413, {}));
    expect(await screen.findByText("Файл слишком большой для сервера")).toBeTruthy();
    expect(calls.some((c) => c.key === "POST /api/chats/c_1/messages")).toBe(false);
    expect(screen.queryByRole("listitem")).toBeNull();
  });
});

describe("опросы, чек-листы, кубики, платные посты", () => {
  const poll = (patch: Record<string, unknown> = {}) => ({ kind: "poll", meta: { options: ["Пицца", "Суши"], voterIds: [[LENA.id], []], votes: [1, 0], correctIndex: null, multiple: false, closed: false, ...patch } });

  it("голос сразу с процентами; ответ сервера поверх; «Отменить голос»", async () => {
    let onServer = msg("Что на ужин?", { attachments: [poll()] });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: () => page([onServer]),
      [`POST /api/chats/c_1/messages/${onServer.id}/vote`]: (body) => {
        onServer = { ...onServer, attachments: [poll({ voterIds: [[LENA.id], [ME.id]], votes: [1, 1] })] };
        return { body: { message: onServer, optionIndex: body.optionIndex } };
      },
      [`DELETE /api/chats/c_1/messages/${onServer.id}/vote`]: () => {
        onServer = { ...onServer, attachments: [poll()] };
        return { body: { message: onServer } };
      },
    });
    renderChat();
    // Вопрос — заголовок опроса, отдельной строкой текста не дублируется.
    expect(await screen.findAllByText("Что на ужин?")).toHaveLength(1);
    expect(screen.getByText("1 проголосовал")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: `Открыть профиль: ${LENA.name}` }).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /Суши/ }));
    expect(await screen.findAllByText("50%")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /Суши/ }).getAttribute("aria-pressed")).toBe("true");
    expect(calls.find((c) => c.key.endsWith("/vote"))?.body).toEqual({ optionIndex: 1 });
    await waitFor(() => expect(screen.getByText("2 проголосовали")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Отменить голос" }));
    await waitFor(() => expect(screen.queryByText("50%")).toBeNull());
    expect(calls.some((c) => c.key.startsWith("DELETE") && c.key.endsWith("/vote"))).toBe(true);
  });

  it("свой опрос можно остановить после подтверждения", async () => {
    const mine = msg("Когда встречаемся?", { senderId: ME.id, attachments: [poll()] });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([mine]),
      [`POST /api/chats/c_1/messages/${mine.id}/poll/close`]: { body: { message: { ...mine, attachments: [poll({ closed: true })] } } },
    });
    renderChat();
    fireEvent.click(await screen.findByRole("button", { name: "Остановить" }));
    const confirm = await screen.findByRole("dialog", { name: /Остановить опрос/ });
    fireEvent.click(within(confirm).getByRole("button", { name: "Остановить" }));
    expect(await screen.findByText("Опрос завершён")).toBeTruthy();
    expect(calls.some((c) => c.key.endsWith("/poll/close"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Остановить" })).toBeNull();
  });

  it("чек-лист: отметка сразу, кто отметил — имя", async () => {
    const list = msg("Покупки", {
      attachments: [{ kind: "checklist", meta: { items: [{ id: 1, text: "Хлеб", doneBy: LENA.id }, { id: 2, text: "Молоко" }], othersCanMark: true } }],
    });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([list]),
      [`POST /api/chats/c_1/messages/${list.id}/checklist`]: {
        body: { message: { ...list, attachments: [{ kind: "checklist", meta: { items: [{ id: 1, text: "Хлеб", doneBy: LENA.id }, { id: 2, text: "Молоко", doneBy: ME.id }], othersCanMark: true } }] } },
      },
    });
    renderChat();
    expect(await screen.findByText("Выполнено 1 из 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Молоко/ }));
    expect(await screen.findByText("Выполнено 2 из 2")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: /Молоко/ })).getByText("вы")).toBeTruthy();
    expect(calls.find((c) => c.key.endsWith("/checklist"))?.body).toEqual({ itemId: 2 });
  });

  it("кубик со значением — результат; платный пост открывается за звёзды", async () => {
    const dice = msg("", { createdAt: "2026-10-01T10:00:00.000Z", attachments: [{ kind: "dice", meta: { emoji: "🎯", value: 6 } }] });
    const paid = msg("", { paidStars: 25, attachments: [{ kind: "paid", meta: { stars: 25, photos: 1 } }] });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([dice, paid]),
      [`GET /api/chats/c_1/messages/${paid.id}/paid`]: { status: 402, body: { error: "Пост платный", stars: 25 } },
      [`POST /api/chats/c_1/messages/${paid.id}/unlock`]: { body: { attachments: [{ kind: "image", url: "/uploads/secret" }], balance: 75 } },
    });
    renderChat();
    expect(await screen.findByText("В яблочко!")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Открыть за 25" }));
    const confirm = await screen.findByRole("dialog", { name: /Открыть 1 фото за 25/ });
    fireEvent.click(within(confirm).getByRole("button", { name: "Открыть за 25 ⭐" }));
    expect(await screen.findByText("Пост открыт")).toBeTruthy();
    await waitFor(() => expect(within(bubble(paid.id)).getByRole("button", { name: "Фото" })).toBeTruthy());
    expect(calls.some((c) => c.key.endsWith("/unlock"))).toBe(true);
    expect(screen.queryByRole("dialog", { name: "Просмотр медиа" })).toBeNull();

    // Открытое фото листается в просмотре, как любое другое.
    fireEvent.click(within(bubble(paid.id)).getByRole("button", { name: "Фото" }));
    const viewer = await screen.findByRole("dialog", { name: "Просмотр медиа" });
    expect(viewer.querySelector('img[src="/uploads/secret"]')).toBeTruthy();
  });

  it("платный пост, доступный сразу (автор, админ, купивший), — фото открываются в просмотре по порядку ленты", async () => {
    const before = msg("до", { createdAt: "2026-10-01T10:00:00.000Z", attachments: [{ kind: "image", url: "/uploads/a_0000000000000001.jpg" }] });
    const paid = msg("пост", { createdAt: "2026-10-01T10:01:00.000Z", paidStars: 25, attachments: [{ kind: "paid", meta: { stars: 25, photos: 2 } }] });
    fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([before, paid]),
      [`GET /api/chats/c_1/messages/${paid.id}/paid`]: {
        body: {
          attachments: [
            { kind: "image", url: "/uploads/p_0000000000000001.jpg" },
            { kind: "image", url: "/uploads/p_0000000000000002.jpg" },
          ],
        },
      },
    });
    renderChat();
    await waitFor(() => expect(within(bubble(paid.id)).getAllByRole("button", { name: "Фото" })).toHaveLength(2));
    fireEvent.click(within(bubble(paid.id)).getAllByRole("button", { name: "Фото" })[1]!);
    const viewer = await screen.findByRole("dialog", { name: "Просмотр медиа" });
    expect(within(viewer).getByText(/3 из 3/)).toBeTruthy();
    expect(within(viewer).getByText("пост")).toBeTruthy();
  });

  it("опрос и кубик из скрепки уходят своими сообщениями", async () => {
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([]),
      "POST /api/chats/c_1/messages": (body) => ({ body: { message: msg(String(body.text), { senderId: ME.id, attachments: body.attachments as unknown[] }) } }),
      ...typingRoutes,
    });
    renderChat();
    await screen.findByText("Сообщений пока нет — напишите первым");

    fireEvent.click(screen.getByTitle("Вложение"));
    fireEvent.click(screen.getByRole("button", { name: "Опрос" }));
    const dialog = screen.getByRole("dialog", { name: "Новый опрос" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Создать" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Введите вопрос");
    fireEvent.change(within(dialog).getByLabelText("Вопрос"), { target: { value: "Куда?" } });
    fireEvent.change(within(dialog).getByLabelText("Вариант 1"), { target: { value: "Море" } });
    fireEvent.change(within(dialog).getByLabelText("Вариант 2"), { target: { value: "Горы" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Викторина" }));
    const second = within(dialog).getByRole("button", { name: "Правильный ответ: вариант 2" });
    expect(within(dialog).getByRole("button", { name: "Правильный ответ: вариант 1" }).getAttribute("aria-pressed")).toBe("true");
    expect(second.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(second);
    expect(second.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Создать" }));
    await waitFor(() => expect(calls.filter((c) => c.key === "POST /api/chats/c_1/messages")).toHaveLength(1));
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({
      text: "Куда?",
      attachments: [{ kind: "poll", meta: { options: ["Море", "Горы"], correctIndex: 1, multiple: false } }],
    });

    fireEvent.click(screen.getByTitle("Вложение"));
    fireEvent.click(screen.getByRole("button", { name: "Кубик и игры" }));
    fireEvent.click(await screen.findByRole("button", { name: /Боулинг/ }));
    await waitFor(() => expect(calls.filter((c) => c.key === "POST /api/chats/c_1/messages")).toHaveLength(2));
    expect(calls.filter((c) => c.key === "POST /api/chats/c_1/messages")[1]?.body).toMatchObject({ text: "", attachments: [{ kind: "dice", meta: { emoji: "🎳" } }] });
  });
});

describe("запись голосовых", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "mediaDevices");
  });

  it("пустое поле — кнопки записи; нажатие — запись без рук, «Отправить» — загрузка и голосовое", async () => {
    fakeXhr();
    const { track } = fakeMedia();
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([]),
      "POST /api/chats/c_1/messages": (body) => ({ body: { message: msg("", { senderId: ME.id, attachments: body.attachments as unknown[] }) } }),
      ...typingRoutes,
    });
    renderChat();
    await screen.findByText("Сообщений пока нет — напишите первым");
    expect(screen.queryByRole("button", { name: "Отправить" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Голосовое сообщение" }));
    const bar = await screen.findByRole("group", { name: "Запись голосового" });
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Отправить" })).toHaveProperty("disabled", false));
    expect(calls.some((c) => c.key === "POST /api/chats/c_1/typing" && (c.body as { action: string }).action === "record_voice")).toBe(true);

    fireEvent.click(within(bar).getByRole("button", { name: "Отправить" }));
    await waitFor(() => expect(FakeXhr.requests).toHaveLength(1));
    expect(FakeXhr.requests[0]!.params).toMatchObject({ kind: "voice", mimeType: "audio/webm" });
    expect(track.stop).toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: "Запись голосового" })).toBeNull();
    act(() => FakeXhr.requests[0]!.respond(200, { url: "/uploads/v.webm", name: "voice.webm", mimeType: "audio/webm" }));
    await waitFor(() => expect(calls.some((c) => c.key === "POST /api/chats/c_1/messages")).toBe(true));
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({ text: "", attachments: [{ kind: "voice", url: "/uploads/v.webm", durationSec: 0 }] });
  });

  it("удержание: потянуть влево — отмена, ничего не уходит; набран текст — вместо записи «Отправить»", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeXhr();
    fakeMedia();
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([]), ...typingRoutes });
    renderChat();
    await screen.findByText("Сообщений пока нет — напишите первым");

    const mic = screen.getByRole("button", { name: "Голосовое сообщение" });
    fireEvent.pointerDown(mic, { pointerId: 1, clientX: 300, clientY: 500, button: 0 });
    act(() => vi.advanceTimersByTime(500));
    await screen.findByRole("group", { name: "Запись голосового" });
    expect(screen.getByText("← Отмена")).toBeTruthy();
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(1));
    fireEvent.pointerMove(mic, { pointerId: 1, clientX: 150, clientY: 500 });
    await waitFor(() => expect(screen.queryByRole("group", { name: "Запись голосового" })).toBeNull());
    fireEvent.pointerUp(mic, { pointerId: 1, clientX: 150, clientY: 500 });
    expect(FakeXhr.requests).toHaveLength(0);

    fireEvent.change(screen.getByRole("textbox", { name: "Сообщение" }), { target: { value: "текст" } });
    expect(screen.queryByRole("button", { name: "Голосовое сообщение" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Отправить \(/ })).toBeTruthy();
  });
});

describe("поле ввода: подсказки, команды, форматирование", () => {
  const SEND = "POST /api/chats/c_1/messages";
  const sent = (calls: { key: string; body: unknown }[]) => calls.filter((c) => c.key === SEND).map((c) => c.body as Record<string, unknown>);
  const type = (input: HTMLElement, value: string) => {
    fireEvent.change(input, { target: { value, selectionStart: value.length, selectionEnd: value.length } });
  };

  it("@ — участники с ником, Enter подставляет; /команды — разметка, кубик и подсказка об ошибке", async () => {
    const lena = { ...LENA, username: "lena" };
    const { calls } = fakeApi({
      "GET /api/chats/c_1": { body: { chat: chat(), members: [ME, lena], commands: null, paidMessages: null } },
      [HISTORY]: page([]),
      [SEND]: (body) => ({ body: { message: msg(String(body.text), { senderId: ME.id }) } }),
      ...typingRoutes,
    });
    renderChat();
    const input = (await screen.findByRole("textbox", { name: "Сообщение" })) as HTMLTextAreaElement;
    await screen.findByText("2 участника");
    type(input, "привет @le");
    const list = await screen.findByRole("listbox", { name: "Подсказки" });
    expect(within(list).getByRole("option").textContent).toBe("Лена@lena");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("привет @lena ");
    expect(sent(calls)).toEqual([]);

    type(input, "/spo");
    expect(within(screen.getByRole("listbox")).getByRole("option").textContent).toContain("/spoiler текст");
    type(input, "/spoiler тайна");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent(calls)[0]).toMatchObject({ text: "||тайна||" }));

    type(input, "/bold");
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByText("Напишите текст после /bold")).toBeTruthy();
    expect(input.value).toBe("/bold");

    type(input, "/казино");
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent(calls)[1]).toMatchObject({ text: "", attachments: [{ kind: "dice", meta: { emoji: "🎰" } }] }));
    expect(input.value).toBe("");
  });

  it("чат с ботом: «/» — команды бота, его /start не наша команда", async () => {
    const bot = { id: "u_bot000000", name: "Погода", isBot: true };
    const dm = chat({ type: "dm", title: "", otherUser: bot as ChatSummary["otherUser"] });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": { body: { chat: dm, members: [ME, bot], commands: [{ command: "start", description: "Начать" }, { command: "dice", description: "Свой кубик" }], paidMessages: null } },
      [HISTORY]: page([]),
      [SEND]: (body) => ({ body: { message: msg(String(body.text), { senderId: ME.id }) } }),
      ...typingRoutes,
    });
    renderChat(dm);
    fireEvent.click(await screen.findByRole("button", { name: "/" }));
    fireEvent.click(screen.getByRole("button", { name: "/start — Начать" }));
    await waitFor(() => expect(sent(calls)[0]).toMatchObject({ text: "/start" }));
    const input = screen.getByRole("textbox", { name: "Сообщение" });
    type(input, "/dice");
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent(calls)[1]).toMatchObject({ text: "/dice" }));
  });

  it("выделенный текст — панель форматирования и Ctrl+I", async () => {
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([]), ...typingRoutes });
    renderChat();
    const input = (await screen.findByRole("textbox", { name: "Сообщение" })) as HTMLTextAreaElement;
    type(input, "очень важно");
    input.focus();
    input.setSelectionRange(6, 11);
    fireEvent.keyUp(input);
    const bar = await screen.findByRole("toolbar", { name: "Форматирование" });
    fireEvent.click(within(bar).getByRole("button", { name: "Жирный (Ctrl+B)" }));
    expect(input.value).toBe("очень **важно**");
    input.setSelectionRange(0, 5);
    fireEvent.keyDown(input, { key: "i", code: "KeyI", ctrlKey: true });
    expect(input.value).toBe("*очень* **важно**");
  });

  it("анонимный админ — «от имени группы» на одно сообщение; платная личка — цена над полем", async () => {
    const group = chat({ adminIds: [ME.id], anonymousAdmins: true } as Partial<ChatSummary>);
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(group),
      [HISTORY]: page([]),
      [SEND]: (body) => ({ body: { message: msg(String(body.text), { senderId: ME.id }) } }),
      ...typingRoutes,
    });
    renderChat(group);
    const toggle = await screen.findByRole("button", { name: "Отправить от имени группы" });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("title")).toBe("Отправляется от имени группы");
    const input = screen.getByRole("textbox", { name: "Сообщение" });
    type(input, "объявление");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent(calls)[0]).toMatchObject({ text: "объявление", anonymous: true }));
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    // Вложение тоже не раскрывает админа.
    fireEvent.click(toggle);
    type(input, "/казино");
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent(calls)[1]).toMatchObject({ attachments: [{ kind: "dice" }], anonymous: true }));
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    cleanup();

    const dm = chat({ type: "dm", title: "", otherUser: LENA as ChatSummary["otherUser"] });
    fakeApi({ "GET /api/chats/c_1": { body: { chat: dm, members: [ME, LENA], commands: null, paidMessages: { stars: 5, youPay: true } } }, [HISTORY]: page([]) });
    renderChat(dm);
    expect(await screen.findByText(withEmoji("⭐ Этот пользователь принимает сообщения за 5 ⭐ — спишется за каждое отправленное"))).toBeTruthy();
    expect(screen.getByPlaceholderText("Сообщение · 5 ⭐")).toBeTruthy();
  });
});

describe("боты", () => {
  const BOT = { id: "u_bot000000", name: "Погода", isBot: true };
  const botDm = () => chat({ type: "dm", title: "", otherUser: BOT as ChatSummary["otherUser"] });
  const botCard = () => ({ body: { chat: botDm(), members: [ME, BOT], commands: null, paidMessages: null } });

  it("кнопки под сообщением: действие — текстом, ссылка — в браузере, приложение — мини-приложением", async () => {
    const keyboard = [
      [
        { text: "Да", action: "yes" },
        { text: "Сайт", url: "https://a.ru/" },
      ],
      [{ text: "Игра", app: "https://app.test/game" }],
    ];
    const { calls } = fakeApi({
      "GET /api/chats/c_1": botCard(),
      [HISTORY]: page([msg("Выберите", { senderId: BOT.id, keyboard } as Partial<Message>)]),
      "GET /api/bots/audience/u_bot000000": { body: { users: 12, app: { name: "Погода+" } } },
      "POST /api/chats/c_1/messages": (body) => ({ body: { message: msg(String(body.text), { senderId: ME.id }) } }),
      [`GET /api/link-check?url=${encodeURIComponent("https://a.ru/")}`]: { body: { frameable: true } },
      "POST /api/bots/u_bot000000/app/open": { body: { url: "https://app.test/game#init", name: "Игра", botId: BOT.id } },
      ...typingRoutes,
    });
    renderChat(botDm());
    expect(await screen.findByText("бот · 12 пользователей")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Да" }));
    await waitFor(() => expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({ text: "yes" }));

    fireEvent.click(screen.getByRole("button", { name: "Сайт" }));
    expect(await screen.findByTitle("a.ru")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: "Игра" }));
    const app = await screen.findByRole("dialog", { name: "Игра" });
    expect(within(app).getByText("бот Погода")).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/bots/u_bot000000/app/open")?.body).toMatchObject({ url: "https://app.test/game", chatId: "c_1" });
    fireEvent.click(within(app).getByTitle("Закрыть"));
    expect(screen.queryByRole("dialog", { name: "Игра" })).toBeNull();

    // Приложение бота — кнопкой в шапке.
    fireEvent.click(screen.getByRole("button", { name: "Погода+" }));
    expect(await screen.findByRole("dialog", { name: "Погода+" })).toBeTruthy();
  });

  it("бот печатает — «Думает…» внизу ленты; Shalter AI — «стоп» вместо «Отправить»", async () => {
    const ai = { id: "bot_shalter_ai", name: "Shalter AI", isBot: true };
    const aiDm = chat({ type: "dm", title: "", otherUser: ai as ChatSummary["otherUser"] });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": { body: { chat: aiDm, members: [ME, ai], commands: null, paidMessages: null } },
      [HISTORY]: page([]),
      "GET /api/bots/audience/bot_shalter_ai": { body: { users: 3, app: null } },
      "POST /api/ai/stop": { body: { ok: true } },
    });
    renderChat(aiDm);
    await screen.findByText("Сообщений пока нет — напишите первым");
    expect(screen.queryByTitle("Голосовое сообщение")).toBeNull();
    ws.start();
    act(() => FakeSocket.last().open());
    act(() => FakeSocket.last().receive({ type: "typing:update", chatId: "c_1", userId: ai.id, action: "typing" }));
    expect(await screen.findByText("Думает…")).toBeTruthy();
    act(() => FakeSocket.last().receive({ type: "ai:state", chatId: "c_1", active: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Остановить ответ" }));
    await waitFor(() => expect(calls.find((c) => c.key === "POST /api/ai/stop")?.body).toEqual({ chatId: "c_1" }));
    expect(screen.queryByRole("button", { name: "Остановить ответ" })).toBeNull();
    act(() => FakeSocket.last().receive({ type: "message:new", chatId: "c_1", message: msg("Готово", { senderId: ai.id }) }));
    await waitFor(() => expect(screen.queryByText("Думает…")).toBeNull());
  });
});

describe("особые сообщения и автор", () => {
  it("ответ на историю — плашка с миниатюрой и автором над текстом", async () => {
    const reply = msg("Классное фото!", { storyReply: { url: "/uploads/story.jpg", kind: "image", authorName: "Лена" } } as Partial<Message>);
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([reply]) });
    renderChat();
    const label = await screen.findByText("Ответ на историю");
    expect(label.parentElement?.textContent).toBe("Ответ на историюЛена");
    expect(document.querySelector("img[src='/uploads/story.jpg']")).toBeTruthy();
  });

  const report = { reportId: "r_1", reason: "spam", targetSummary: "Сообщение Лены: «купи»", targetType: "message", status: "open", canBan: true };

  it("жалоба: модератор решает прямо в чате, остальные видят «Ожидает решения»", async () => {
    const complaint = msg("", { type: "report", report } as Partial<Message>);
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([complaint]),
      "POST /api/reports/r_1/resolve": { body: { status: "resolved_deleted" } },
    });
    const { client } = renderChat();
    expect(await screen.findByText("Жалоба: Спам")).toBeTruthy();
    expect(screen.getByText("Ожидает решения администратора")).toBeTruthy();
    act(() => client.setQueryData(sessionQueries.current().queryKey, { user: { ...ME, adminSections: ["moderation"] } } as never));
    fireEvent.click(await screen.findByRole("button", { name: "Удалить" }));
    expect(await screen.findByText("Удалено")).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/reports/r_1/resolve")?.body).toEqual({ action: "delete", messageId: complaint.id });
  });

  it("жалобу решил другой модератор — кнопки пропадают по message:updated", async () => {
    const complaint = msg("", { type: "report", report } as Partial<Message>);
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([complaint]) });
    const { client } = renderChat();
    client.setQueryData(sessionQueries.current().queryKey, { user: { ...ME, adminSections: ["moderation"] } } as never);
    expect(await screen.findByRole("button", { name: "Отклонить" })).toBeTruthy();
    ws.start();
    act(() => FakeSocket.last().open());
    act(() => FakeSocket.last().receive({ type: "message:updated", chatId: "c_1", message: { ...complaint, report: { ...report, status: "dismissed" } } }));
    expect(await screen.findByText("Отклонено")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Отклонить" })).toBeNull());
  });

  it("автозагрузка выключена — фото по нажатию; имя автора с тегом открывает профиль", async () => {
    const lena = { ...LENA, isPremium: true };
    const photo = msg("закат", { attachments: [{ kind: "image", url: "/uploads/a_0000000000000001.jpg", width: 800, height: 600 }] });
    const fwd = msg("смотри", { forwardedFrom: { senderName: "Оля", senderId: "u_olya000000", linkAllowed: true } } as Partial<Message>);
    fakeApi({
      "GET /api/chats/c_1": { body: { chat: chat({ memberTitles: { [LENA.id]: "дизайнер" } }), members: [ME, lena], commands: null, paidMessages: null } },
      [HISTORY]: page([photo, fwd]),
      "GET /api/users/u_lena00000": { body: { user: { ...lena, username: "lena" }, isContact: false, inContacts: false, contactName: null, contactNote: null, commonGroupsCount: 0, pinnedChannels: [] } },
      "GET /api/users/u_olya000000": { body: { user: { id: "u_olya000000", name: "Оля", username: "olya" }, isContact: false, inContacts: false, contactName: null, contactNote: null, commonGroupsCount: 0, pinnedChannels: [] } },
    });
    const { client, router } = renderChat(chat({ memberTitles: { [LENA.id]: "дизайнер" } }));
    client.setQueryData(settingsQueries.current().queryKey, { autoDownload: false } as never);
    fireEvent.click(await screen.findByRole("button", { name: "Нажмите, чтобы посмотреть фото" }));
    expect(bubble(photo.id).querySelector("img[src='/uploads/a_0000000000000001.jpg']")).toBeTruthy();

    const name = within(bubble(photo.id)).getByRole("button", { name: /Лена/ });
    expect(within(name).getByText("дизайнер")).toBeTruthy();
    expect(within(name).getByTitle("Shalter Premium")).toBeTruthy();
    fireEvent.click(name);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/social-profile/${LENA.id}`));
    expect(await screen.findByText("Социальный профиль")).toBeTruthy();

    fireEvent.click(within(bubble(fwd.id)).getByRole("button", { name: "Оля" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/social-profile/u_olya000000"));
  });
});

describe("комментарии к постам", () => {
  it("«N комментариев» внизу поста — панель с ответами, цена и отправка; просмотр поста уходит на сервер", async () => {
    const observed: Element[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        public constructor(private readonly cb: (e: { isIntersecting: boolean }[]) => void) {}
        public observe(el: Element) {
          observed.push(el);
          this.cb([{ isIntersecting: true }]);
        }
        public disconnect() {}
      }
    );
    const channel = chat({ type: "channel", title: "Новости", linkedDiscussionChatId: "c_disc", memberIds: [ME.id] } as Partial<ChatSummary>);
    const post = msg("Запуск в пятницу", { senderId: LENA.id, discussionAnchorId: "m_anchor", commentCount: 2 } as Partial<Message>);
    const anchor = msg("Запуск в пятницу", { id: "m_anchor", chatId: "c_disc", senderId: LENA.id });
    const olya = { id: "u_olya000000", name: "Оля" };
    const replies = [msg("Ура!", { chatId: "c_disc", senderId: olya.id, threadRootId: "m_anchor" }), msg("Наконец", { chatId: "c_disc", senderId: olya.id, threadRootId: "m_anchor" })];
    const mine = msg("Жду", { chatId: "c_disc", senderId: ME.id, threadRootId: "m_anchor" });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(channel),
      [HISTORY]: page([post]),
      [`POST /api/posts/${post.id}/view`]: { body: { views: 1, counted: true } },
      [`GET /api/posts/${post.id}/comments`]: {
        body: { post, anchor, chat: { id: "c_disc", title: "Новости: обсуждение" }, members: [olya, LENA], replies, canComment: true, commentPriceStars: 5, commentPriceFree: false },
      },
      [`POST /api/posts/${post.id}/comments`]: { body: { message: mine, chargedStars: 5 } },
      "POST /api/chats/c_disc/typing": { body: { ok: true } },
    });
    renderChat(channel);
    fireEvent.click(await screen.findByRole("button", { name: "2 комментария" }));
    const panel = await screen.findByRole("complementary", { name: "Комментарии" });
    expect(await within(panel).findByText("Ура!")).toBeTruthy();
    expect(within(panel).getByText("Комментарии (2)")).toBeTruthy();
    expect(within(panel).getByText(withEmoji("⭐ Комментарии в этом канале стоят 5 ⭐ — спишется за каждый"))).toBeTruthy();
    const input = within(panel).getByPlaceholderText("Комментарий · 5 ⭐");
    fireEvent.change(input, { target: { value: "Жду" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await within(panel).findByText("Комментарии (3)")).toBeTruthy();
    expect(calls.find((c) => c.key === `POST /api/posts/${post.id}/comments`)?.body).toMatchObject({ text: "Жду" });
    expect(calls.some((c) => c.key === `POST /api/posts/${post.id}/view`)).toBe(true);
  });
});

describe("комментарии: права", () => {
  it("чужой комментарий удаляет админ группы обсуждения, а не админ канала", async () => {
    vi.stubGlobal("IntersectionObserver", class {
      public observe() {}
      public disconnect() {}
    });
    const channel = chat({ type: "channel", title: "Новости", linkedDiscussionChatId: "c_disc", memberIds: [ME.id], adminIds: [ME.id] } as Partial<ChatSummary>);
    const post = msg("Пост", { senderId: ME.id, discussionAnchorId: "m_anchor", commentCount: 1 } as Partial<Message>);
    const anchor = msg("Пост", { id: "m_anchor", chatId: "c_disc", senderId: ME.id });
    const olya = { id: "u_olya000000", name: "Оля" };
    fakeApi({
      "GET /api/chats/c_1": card(channel),
      [HISTORY]: page([post]),
      [`GET /api/posts/${post.id}/comments`]: {
        body: { post, anchor, chat: { id: "c_disc", title: "Обсуждение" }, members: [olya], replies: [msg("Ура!", { chatId: "c_disc", senderId: olya.id, threadRootId: "m_anchor" })], canComment: true, commentPriceStars: 0, commentPriceFree: true },
      },
    });
    const { client } = renderChat(channel);
    fireEvent.click(await screen.findByRole("button", { name: "1 комментарий" }));
    const panel = await screen.findByRole("complementary", { name: "Комментарии" });
    fireEvent.contextMenu(await within(panel).findByText("Ура!"));
    expect(screen.queryByRole("menu", { name: "Комментарий" })).toBeNull();
    act(() => client.setQueryData(chatQueries.list().queryKey, [channel, chat({ id: "c_disc", title: "Обсуждение", adminIds: [ME.id] })]));
    // Список чатов доходит до панели тиком позже.
    await waitFor(() => {
      fireEvent.contextMenu(within(panel).getByText("Ура!"));
      expect(screen.getByRole("menu", { name: "Комментарий" })).toBeTruthy();
    });
    expect(within(screen.getByRole("menu", { name: "Комментарий" })).getByRole("button", { name: "Удалить" })).toBeTruthy();
  });
});

describe("плашки и низ чата", () => {
  const dm = () => chat({ type: "dm", title: "", otherUser: LENA as ChatSummary["otherUser"] });

  it("личка не с контактом: добавление открывает единое окно редактирования; крестик прячет", async () => {
    localStorage.clear();
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(dm()), [HISTORY]: page([]), "POST /api/contacts": { body: { ok: true } } });
    renderChat(dm());
    fireEvent.click(await screen.findByRole("button", { name: "Добавить в контакты" }));
    await waitFor(() => expect(calls.find((c) => c.key === "POST /api/contacts")?.body).toEqual({ userId: LENA.id, localName: LENA.name, sharePhone: false }));
    const editor = await screen.findByRole("dialog", { name: "Изменить контакт" });
    expect(within(editor).getByDisplayValue(LENA.name)).toBeTruthy();
    fireEvent.click(within(editor).getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Добавить в контакты" })).toBeNull());
    cleanup();

    fakeApi({ "GET /api/chats/c_1": card(dm()), [HISTORY]: page([]) });
    renderChat(dm());
    fireEvent.click(await screen.findByTitle("Скрыть"));
    expect(screen.queryByRole("button", { name: "Добавить в контакты" })).toBeNull();
    expect(localStorage.getItem("shalter_contact_bar_hidden_c_1")).toBe("1");
  });

  it("заблокированный — «Разблокировать» внизу; подписчик канала — «ОТПИСАТЬСЯ» и обратно", async () => {
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(dm()), [HISTORY]: page([]), "POST /api/users/u_lena00000/block": { body: { user: null } } });
    const { client } = renderChat(dm());
    act(() => client.setQueryData(sessionQueries.current().queryKey, { user: { ...ME, blockedUserIds: [LENA.id] } } as never));
    fireEvent.click(await screen.findByRole("button", { name: "Разблокировать" }));
    await waitFor(() => expect(calls.find((c) => c.key === "POST /api/users/u_lena00000/block")?.body).toEqual({ blocked: false }));
    expect(await screen.findByRole("textbox", { name: "Сообщение" })).toBeTruthy();
    cleanup();

    const channel = chat({ type: "channel", title: "Новости", isPublic: true } as Partial<ChatSummary>);
    const sub = fakeApi({ "GET /api/chats/c_1": card(channel), [HISTORY]: page([]), "POST /api/chats/c_1/leave": { body: { ok: true } }, "POST /api/channels/c_1/subscribe": { body: { ok: true } } });
    renderChat(channel);
    fireEvent.click(await screen.findByRole("button", { name: "ОТПИСАТЬСЯ" }));
    fireEvent.click(await screen.findByRole("button", { name: "ПОДПИСАТЬСЯ" }));
    await screen.findByRole("button", { name: "ОТПИСАТЬСЯ" });
    expect(sub.calls.map((c) => c.key).filter((k) => k.startsWith("POST"))).toEqual(["POST /api/chats/c_1/leave", "POST /api/channels/c_1/subscribe"]);
  });

  it("в конце ленты канала — реклама: «Открыть» считает переход, «Скрыть» без Premium ведёт к нему", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const channel = chat({ type: "channel", title: "Новости" });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(channel),
      [HISTORY]: page([msg("Пост")]),
      "GET /api/ads/serve?placement=chat": { body: { ad: { id: "ad_1", title: "Курсы", text: "Учим рисовать", url: "https://ads.test/", imageUrl: null } } },
      "POST /api/ads/click/ad_1": { body: { ok: true, url: "https://ads.test/" } },
    });
    const { router } = renderChat(channel);
    const ad = await screen.findByLabelText("Реклама");
    expect(within(ad).getByText("Учим рисовать")).toBeTruthy();
    fireEvent.click(within(ad).getByRole("button", { name: "Открыть" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://ads.test/", "_blank", "noopener,noreferrer"));
    expect(calls.some((c) => c.key === "POST /api/ads/click/ad_1")).toBe(true);
    fireEvent.click(within(ad).getByTitle("Ещё"));
    fireEvent.click(screen.getByRole("button", { name: "Скрыть рекламу" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/premium"));
  });
});

describe("общий плеер", () => {
  it("голосовое — «сейчас играет» с автором, скоростью и закрытием; после него — следующее голосовое", async () => {
    let paused = true;
    const played: string[] = [];
    vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (this: HTMLMediaElement) {
      return played.at(-1) !== this.src || paused;
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      paused = false;
      played.push(this.src);
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
      paused = true;
      this.dispatchEvent(new Event("pause"));
    });
    const first = msg("", { attachments: [{ kind: "voice", url: "/uploads/v1", durationSec: 7 }] });
    const second = msg("", { attachments: [{ kind: "voice", url: "/uploads/v2", durationSec: 5 }] });
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([first, second]) });
    renderChat();
    await screen.findAllByRole("button", { name: "Слушать" });
    fireEvent.click(within(bubble(first.id)).getByRole("button", { name: "Слушать" }));
    const bar = await screen.findByRole("region", { name: "Сейчас играет" });
    expect(within(bar).getByText("Лена")).toBeTruthy();
    expect(within(bar).getByText("Голосовое сообщение")).toBeTruthy();
    fireEvent.click(within(bar).getByTitle("Скорость воспроизведения"));
    expect(within(bar).getByTitle("Скорость воспроизведения").textContent).toBe("1.5×");
    // Голосовое закончилось — сам запускается следующий.
    expect(played.at(-1)).toMatch(/\/uploads\/v1$/);
    act(() => {
      paused = true;
      (HTMLMediaElement.prototype.play as unknown as { mock: { contexts: HTMLMediaElement[] } }).mock.contexts.at(-1)!.dispatchEvent(new Event("ended"));
    });
    await waitFor(() => expect(played.at(-1)).toMatch(/\/uploads\/v2$/));
    fireEvent.click(within(screen.getByRole("region", { name: "Сейчас играет" })).getByTitle("Закрыть"));
    expect(screen.queryByRole("region", { name: "Сейчас играет" })).toBeNull();
    // Скорость общая и запоминается — вернём как было для других тестов.
    localStorage.removeItem("shalter.playbackRate");
  });
});

describe("стикеры и эмодзи", () => {
  it("ссылка в тексте и карточка — во встроенном браузере, статья — быстрым просмотром", async () => {
    const preview = { url: "https://news.ru/a", title: "Новость", description: "Подробности", siteName: "Новости" };
    const linked = msg("читай https://news.ru/a", { linkPreview: preview } as Partial<Message>);
    fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([linked]),
      [`GET /api/link-check?url=${encodeURIComponent("https://news.ru/a")}`]: { body: { frameable: true } },
    });
    renderChat();
    fireEvent.click(await screen.findByRole("link", { name: "https://news.ru/a" }));
    expect(await screen.findByTitle("news.ru")).toBeTruthy();
    fireEvent.click(screen.getByTitle("Закрыть"));
    expect(screen.getByRole("button", { name: "⚡ Быстрый просмотр" })).toBeTruthy();
  });

  it("@имя участника — профиль с «Написать сообщение»; #тег — поиск по чату", async () => {
    const lena = { ...LENA, username: "lena" };
    const profile = { user: { ...lena, online: false }, isContact: false, inContacts: false, contactName: null, contactNote: null, commonGroupsCount: 1, pinnedChannels: [] };
    const dm = chat({ id: "c_dm", type: "dm", title: "", otherUser: lena as ChatSummary["otherUser"] });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": { body: { chat: chat(), members: [ME, lena], commands: null, paidMessages: null } },
      [HISTORY]: page([msg("спроси @lena про #отпуск")]),
      "GET /api/users/u_lena00000": { body: profile },
      "POST /api/chats": { body: { chat: dm } },
      "GET /api/chats": { body: { chats: [chat(), dm] } },
      [`GET /api/chats/c_1/messages/search?q=${encodeURIComponent("#отпуск")}`]: { body: { messages: [] } },
    });
    const { router } = renderChat();
    fireEvent.click(await screen.findByRole("button", { name: "@lena" }));
    const dialog = await screen.findByRole("complementary", { name: "Профиль" });
    expect(await within(dialog).findByText("@lena")).toBeTruthy();
    expect(within(dialog).getByText("1 общая группа")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Написать" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/chat/c_dm"));
    expect(calls.find((c) => c.key === "POST /api/chats")?.body).toMatchObject({ userId: LENA.id, title: "Лена" });

    await act(() => router.navigate("/chat/c_1"));
    fireEvent.click(await screen.findByRole("button", { name: "#отпуск" }));
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("#отпуск");
    await waitFor(() => expect(calls.some((c) => c.key.includes("/messages/search?q="))).toBe(true));
  });

  it("стикер — сценой, 1–3 эмодзи — крупно, свои эмодзи — сценой в тексте", async () => {
    const sticker = msg("", { type: "sticker", sticker: { emoji: "👋", name: "Привет", scene: "hello" } });
    const jumbo = msg("😐😐");
    const plainJumbo = msg("🧭");
    const custom = msg("смотри [ce:0]", { customEmoji: [{ v: 1, loop: 3, bg: null, layers: [{ type: "emoji", emoji: "🐱", x: 50, y: 50, size: 40 }] }] });
    const inText = msg("ок 👍 едем");
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([sticker, jumbo, plainJumbo, custom, inText]) });
    renderChat();
    await screen.findByText(/смотри/);
    await waitFor(() => expect(bubble(sticker.id).querySelector(".sticker-message .char-scene, .sticker-message .anim-scene")).toBeTruthy());
    // Анимированные Noto — анимацией с подписью, остальные — крупно картинкой.
    expect(within(bubble(jumbo.id)).getByLabelText("😐😐")).toBeTruthy();
    expect(within(bubble(plainJumbo.id)).getByRole("img", { name: "🧭" }).getAttribute("src")).toBe("/img/emoji/1f9ed.png");
    // Эмодзи в тексте — картинкой, текст вокруг — как есть.
    expect(within(bubble(inText.id)).getByRole("img", { name: "👍" }).getAttribute("src")).toBe("/img/emoji/1f44d.png");
    expect(bubble(inText.id).textContent).toContain("ок  едем");
    await waitFor(() => expect(bubble(custom.id).querySelector(".inline-custom-emoji .ce-scene text")?.textContent).toBe("🐱"));
  });

  it("выбор стикера: свои паки, отправка стикера, «выбирает стикер» у собеседника", async () => {
    const pack = { id: "sp_1", name: "Котики", description: null, stickerCount: 1, stickers: [{ id: "st_1", kind: "image", url: "/uploads/cat", emoji: "🐱" }] };
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([]),
      "GET /api/stickers/packs": { body: { packs: [pack], maxStickers: 120 } },
      "POST /api/chats/c_1/messages": (body) => ({ body: { message: msg("", { senderId: ME.id, type: "sticker", sticker: body.sticker }) } }),
      ...typingRoutes,
    });
    renderChat();
    await screen.findByText("Сообщений пока нет — напишите первым");
    fireEvent.click(screen.getByTitle("Стикеры"));
    const panel = screen.getByRole("menu", { name: "Стикеры" });
    expect(await within(panel).findByRole("region", { name: "Котики" })).toBeTruthy();
    expect(calls.some((c) => c.key === "POST /api/chats/c_1/typing" && (c.body as { action: string }).action === "choose_sticker")).toBe(true);

    fireEvent.click(within(panel).getByRole("button", { name: "🐱" }));
    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() => expect(calls.some((c) => c.key === "POST /api/chats/c_1/messages")).toBe(true));
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({ text: "", sticker: { kind: "image", url: "/uploads/cat" } });
  });

  it("в канале кнопки стикеров нет", async () => {
    const channel = chat({ type: "channel", ownerIds: [ME.id], adminIds: [ME.id] });
    fakeApi({ "GET /api/chats/c_1": card(channel), [HISTORY]: page([]) });
    renderChat(channel);
    await screen.findByText("Сообщений пока нет — напишите первым");
    expect(screen.queryByTitle("Стикеры")).toBeNull();
  });
});

describe("ещё в меню сообщения", () => {
  it("«Выбрать»: отметка нажатием, удаление выбранных у себя; Esc снимает выбор", async () => {
    const a = msg("первое");
    const b = msg("второе");
    const c = msg("третье");
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: () => page([a, b, c].filter((m) => !calls.some((x) => x.key === `DELETE /api/chats/c_1/messages/${m.id}`))),
      [`DELETE /api/chats/c_1/messages/${a.id}`]: { body: { ok: true, id: a.id, forEveryone: false } },
      [`DELETE /api/chats/c_1/messages/${c.id}`]: { body: { ok: true, id: c.id, forEveryone: false } },
    });
    renderChat();
    await screen.findByText("первое");

    openMenu(a.id);
    fireEvent.click(screen.getByRole("button", { name: "Выбрать" }));
    expect(screen.getByText("Выбрано: 1")).toBeTruthy();
    // В режиме выбора нажатие отмечает, а правая кнопка не открывает меню.
    fireEvent.click(screen.getByText("третье"));
    expect(screen.getByText("Выбрано: 2")).toBeTruthy();
    fireEvent.contextMenu(bubble(b.id));
    expect(screen.getByText("Выбрано: 3")).toBeTruthy();
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByText("второе"));

    fireEvent.click(screen.getByTitle("Удалить"));
    const dialog = screen.getByRole("dialog", { name: "Удалить сообщений: 2" });
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(bubbles()).toEqual([b.id]));
    expect(calls.filter((x) => x.key.startsWith("DELETE")).map((x) => x.body)).toEqual([{ forEveryone: false }, { forEveryone: false }]);
    expect(screen.queryByText(/Выбрано/)).toBeNull();

    openMenu(b.id);
    fireEvent.click(screen.getByRole("button", { name: "Выбрать" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText(/Выбрано/)).toBeNull();
  });

  it("«Прочитали: N» у своего в группе — кто и во сколько", async () => {
    const mine = msg("моё", { senderId: ME.id, readByIds: [ME.id, LENA.id] });
    fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([mine]),
      [`GET /api/chats/c_1/messages/${mine.id}/readers`]: { body: { readers: [{ user: LENA, readAt: new Date().toISOString() }] } },
    });
    renderChat();
    await screen.findByText("моё");
    openMenu(mine.id);
    fireEvent.click(screen.getByRole("button", { name: "Прочитали: 1" }));
    const readers = screen.getByRole("menu", { name: "Прочитали" });
    expect(await within(readers).findByText(/^Лена · сегодня в \d\d:\d\d$/)).toBeTruthy();
  });

  it("ответ с выделенной частью — цитатой в поле; свайп влево пальцем — ответ", async () => {
    const theirs = msg("первая строка и вторая");
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([theirs]), ...typingRoutes });
    renderChat();
    const text = await screen.findByText("первая строка и вторая");
    const input = screen.getByRole("textbox", { name: "Сообщение" }) as HTMLTextAreaElement;

    const range = document.createRange();
    range.setStart(text.firstChild!, 0);
    range.setEnd(text.firstChild!, 13);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    openMenu(theirs.id);
    fireEvent.click(within(screen.getByRole("menu")).getByRole("button", { name: "Ответить" }));
    expect(screen.getByText("Ответ Лена")).toBeTruthy();
    expect(input.value).toBe("> первая строка\n");
    window.getSelection()!.removeAllRanges();

    fireEvent.click(screen.getByTitle("Отменить ответ"));
    expect(screen.queryByText("Ответ Лена")).toBeNull();
    const row = bubble(theirs.id);
    fireEvent.pointerDown(row, { pointerType: "touch", clientX: 300, clientY: 100 });
    fireEvent.pointerMove(row, { pointerType: "touch", clientX: 280, clientY: 101 });
    fireEvent.pointerMove(row, { pointerType: "touch", clientX: 240, clientY: 102 });
    fireEvent.pointerUp(row, { pointerType: "touch", clientX: 240, clientY: 102 });
    expect(screen.getByText("Ответ Лена")).toBeTruthy();
  });

  it("«Ответить лично» — личка с автором и цитатой в черновике", async () => {
    const theirs = msg("встречаемся в 7");
    const dm = chat({ id: "c_dm", type: "dm", title: null, memberIds: [ME.id, LENA.id], otherUser: LENA as never, unreadCount: 0 });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([theirs]),
      "POST /api/chats": { body: { chat: dm } },
      "POST /api/chats/c_dm/draft": { body: { ok: true } },
      "GET /api/chats": () => ({ body: { chats: calls.some((x) => x.key === "POST /api/chats") ? [chat(), { ...dm, draft: "> встречаемся в 7\n" }] : [chat()] } }),
      "GET /api/chats/c_dm": card({ ...dm, draft: "> встречаемся в 7\n" }),
      "GET /api/chats/c_dm/messages?limit=60": page([]),
    });
    renderChat();
    await screen.findByText("встречаемся в 7");
    openMenu(theirs.id);
    fireEvent.click(screen.getByRole("button", { name: "Ответить лично" }));

    await waitFor(() => expect(screen.getByRole("region", { name: "Лена" })).toBeTruthy());
    expect(calls.find((x) => x.key === "POST /api/chats")?.body).toMatchObject({ userId: LENA.id, title: "Лена" });
    expect(calls.find((x) => x.key === "POST /api/chats/c_dm/draft")?.body).toEqual({ text: "> встречаемся в 7\n" });
    expect((screen.getByRole("textbox", { name: "Сообщение" }) as HTMLTextAreaElement).value).toBe("> встречаемся в 7\n");
  });

  it("«Перевести» — окно с переводом; язык запоминается в настройках", async () => {
    const theirs = msg("Hello there");
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([theirs]),
      "POST /api/translate": (body) => ({ body: { translated: body.target === "de" ? "Hallo" : "Привет", detectedLang: "en" } }),
      "PATCH /api/settings": { body: { settings: {} } },
    });
    renderChat();
    await screen.findByText("Hello there");
    openMenu(theirs.id);
    fireEvent.click(screen.getByRole("button", { name: "Перевести" }));

    const dialog = screen.getByRole("dialog", { name: "Перевод" });
    expect(await within(dialog).findByText("Привет")).toBeTruthy();
    expect(within(dialog).getByText("Перевод с английского")).toBeTruthy();
    expect(calls.find((x) => x.key === "POST /api/translate")?.body).toEqual({ text: "Hello there", target: "ru" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Язык перевода" }));
    fireEvent.click(screen.getByRole("button", { name: "Deutsch" }));
    expect(await within(dialog).findByText("Hallo")).toBeTruthy();
    expect(calls.find((x) => x.key === "PATCH /api/settings")?.body).toEqual({ translateLanguage: "de" });
  });

  it("«Кратко» — сводка под длинным сообщением, повтор прячет", async () => {
    const long = msg("Очень длинный текст. ".repeat(25));
    fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([long]),
      [`GET /api/chats/c_1/messages/${long.id}/summary`]: { body: { summary: "Коротко о главном" } },
    });
    renderChat();
    await screen.findByText(/Очень длинный текст/);
    openMenu(long.id);
    fireEvent.click(screen.getByRole("button", { name: "Кратко" }));
    expect(await screen.findByText("Коротко о главном")).toBeTruthy();

    openMenu(long.id);
    fireEvent.click(screen.getByRole("button", { name: "Скрыть сводку" }));
    expect(screen.queryByText("Коротко о главном")).toBeNull();
  });

  it("«Пожаловаться» — причина и подробности уходят жалобой", async () => {
    const theirs = msg("купи крипту");
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([theirs]), "POST /api/reports": { body: { report: {} } } });
    renderChat();
    await screen.findByText("купи крипту");
    openMenu(theirs.id);
    fireEvent.click(screen.getByRole("button", { name: "Пожаловаться" }));
    const dialog = screen.getByRole("dialog", { name: "Пожаловаться на сообщение от Лена" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Мошенничество" }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Подробности" }), { target: { value: "развод" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Отправить жалобу" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.find((x) => x.key === "POST /api/reports")?.body).toEqual({ targetType: "message", targetId: theirs.id, reason: "scam", details: "развод" });
  });

  it("личка: чужое — «Удалить за звёзды» после подтверждения с ценой", async () => {
    const dm = chat({ type: "dm", title: null, otherUser: LENA as never });
    const theirs = msg("лишнее");
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(dm),
      [HISTORY]: () => page(calls.some((x) => x.key.startsWith("POST /api/stars/delete")) ? [] : [theirs]),
      "GET /api/stars": { body: { balance: 50, userId: ME.id, messagePriceStars: 0, packs: [], costs: { boost: 10, boostMinutes: 60, delete: 5, maxMessagePrice: 100 } } },
      [`POST /api/stars/delete/${theirs.id}`]: { body: { ok: true, balance: 45 } },
    });
    renderChat(dm);
    await screen.findByText("лишнее");
    openMenu(theirs.id);
    expect(menuItems()).not.toContain("Ответить лично");
    fireEvent.click(screen.getByRole("button", { name: "Удалить за звёзды" }));
    const ask = await screen.findByRole("dialog", { name: "Удалить сообщение у обоих за 5 ⭐?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(bubbles()).toEqual([]));
    expect(calls.some((x) => x.key === `POST /api/stars/delete/${theirs.id}`)).toBe(true);
  });
});

describe("темы и ветки", () => {
  const TOPIC = { id: "topic_a", chatId: "c_1", title: "Поездка", icon: "🎉", color: "#f80", closed: false, createdBy: LENA.id, createdAt: "2026-10-20T10:00:00.000Z", messageCount: 1, lastMessageAt: "2026-10-22T10:00:00.000Z" };
  const topicsOn = () => chat({ topicsEnabled: true });

  it("вкладки тем: лента темы, отправка в тему, закрытая тема — без поля ввода", async () => {
    const all = msg("в общем чате");
    const inTopic = msg("про поездку", { topicId: TOPIC.id });
    const sent = msg("едем!", { senderId: ME.id, topicId: TOPIC.id });
    let topics = [TOPIC];
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(topicsOn()),
      [HISTORY]: () => page(calls.some((c) => c.key === "POST /api/chats/c_1/messages") ? [all, inTopic, sent] : [all, inTopic]),
      [`${HISTORY}&topic=${TOPIC.id}`]: () => page(calls.some((c) => c.key === "POST /api/chats/c_1/messages") ? [inTopic, sent] : [inTopic]),
      "GET /api/chats/c_1/topics": () => ({ body: { enabled: true, topics } }),
      "POST /api/chats/c_1/messages": { body: { message: sent } },
      ...typingRoutes,
    });
    renderChat(topicsOn());
    await screen.findByText("в общем чате");

    const tabs = await screen.findByRole("tablist", { name: "Темы" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Все", "#Общее", "🎉Поездка"]);
    fireEvent.click(within(tabs).getByRole("tab", { name: /Поездка/ }));
    await waitFor(() => expect(bubbles()).toEqual([inTopic.id]));

    const input = screen.getByRole("textbox", { name: "Сообщение" });
    fireEvent.change(input, { target: { value: "едем!" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(bubbles()).toEqual([inTopic.id, sent.id]));
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({ text: "едем!", topicId: TOPIC.id });

    // Тему закрыли — писать в неё может только админ.
    topics = [{ ...TOPIC, closed: true }];
    ws.start();
    act(() => FakeSocket.last().open());
    act(() => FakeSocket.last().receive({ type: "topics:updated", chatId: "c_1" }));
    expect(await screen.findByText("Тема закрыта — писать в неё могут только администраторы")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Сообщение" })).toBeNull();

    // Во «Всех» — и то, что отправили в тему.
    fireEvent.click(within(tabs).getByRole("tab", { name: "Все" }));
    await waitFor(() => expect(bubbles()).toEqual([all.id, inTopic.id, sent.id]));
  });

  it("новая тема: окно, создание и переход в неё", async () => {
    const created = { ...TOPIC, id: "topic_b", title: "Подарки", icon: "", messageCount: 0 };
    let topics = [TOPIC];
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(topicsOn()),
      [HISTORY]: page([msg("привет")]),
      [`${HISTORY}&topic=topic_b`]: page([]),
      "GET /api/chats/c_1/topics": () => ({ body: { enabled: true, topics } }),
      "POST /api/chats/c_1/topics": () => {
        topics = [...topics, created];
        return { body: { topic: created } };
      },
    });
    renderChat(topicsOn());
    fireEvent.click(await screen.findByTitle("Новая тема"));
    const dialog = screen.getByRole("dialog", { name: "Новая тема" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Создать" }));
    expect(within(dialog).getByText("Введите название")).toBeTruthy();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Название темы" }), { target: { value: "Подарки" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Создать" }));

    expect(await screen.findByRole("tab", { name: "Подарки", selected: true })).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/topics")?.body).toEqual({ title: "Подарки", icon: "" });
    expect(await screen.findByText("Сообщений пока нет — напишите первым")).toBeTruthy();
  });

  it("ветка: «N ответов» под сообщением, ответ уходит в ветку, чужой приходит событием", async () => {
    const root = msg("куда едем?", { commentCount: 1 });
    const first = msg("на море", { threadRootId: root.id });
    const mine = msg("в горы", { senderId: ME.id, threadRootId: root.id });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([root]),
      [`GET /api/chats/c_1/messages/${root.id}/thread`]: { body: { root, replies: [first] } },
      "POST /api/chats/c_1/messages": { body: { message: mine } },
    });
    renderChat();
    fireEvent.click(await screen.findByRole("button", { name: "💬 1 ответ" }));

    const panel = screen.getByRole("complementary", { name: "Тема" });
    expect(await within(panel).findByText("на море")).toBeTruthy();
    expect(within(panel).getByText("Ответы (1)")).toBeTruthy();
    const input = within(panel).getByRole("textbox", { name: "Сообщение" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, { target: { value: "в горы" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await within(panel).findByText("в горы")).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({ text: "в горы", threadRootId: root.id });
    expect((input as HTMLTextAreaElement).value).toBe("");
    // Ответ в ветке — не в ленте чата и не в черновике.
    expect(feedBubbles()).toEqual([root.id]);
    expect(calls.some((c) => c.key === "POST /api/chats/c_1/draft")).toBe(false);

    ws.start();
    act(() => FakeSocket.last().open());
    act(() => FakeSocket.last().receive({ type: "thread:message", chatId: "c_1", rootId: root.id, message: msg("а я дома", { threadRootId: root.id }) }));
    expect(await within(panel).findByText("а я дома")).toBeTruthy();
    expect(within(panel).getByText("Ответы (3)")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Тема" })).toBeNull();
  });

  it("ветка: фото с подписью и без «Отправить позже»", async () => {
    fakeXhr();
    const root = msg("покажите море");
    const sent = msg("вот", { senderId: ME.id, threadRootId: root.id, attachments: [{ kind: "image", url: "/uploads/a" }] });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([root]),
      [`GET /api/chats/c_1/messages/${root.id}/thread`]: { body: { root, replies: [] } },
      "POST /api/chats/c_1/messages": { body: { message: sent } },
      ...typingRoutes,
    });
    renderChat();
    await screen.findByText("покажите море");
    openMenu(root.id);
    fireEvent.click(screen.getByRole("button", { name: "Ответить в теме" }));
    const panel = screen.getByRole("complementary", { name: "Тема" });
    await within(panel).findByText("Пока нет ответов — начните тему первым");

    fireEvent.click(within(panel).getByTitle("Вложение"));
    expect(within(screen.getByRole("menu")).queryByRole("button", { name: "Отправить позже" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });

    fireEvent.change(within(panel).getByRole("textbox", { name: "Сообщение" }), { target: { value: "вот" } });
    fireEvent.change(within(panel).getByTestId("attach-media"), { target: { files: [new File(["x"], "1.png", { type: "image/png" })] } });
    fireEvent.click(within(panel).getByTitle("Отправить (правый клик — другие варианты)"));
    await waitFor(() => expect(FakeXhr.requests).toHaveLength(1));
    act(() => FakeXhr.requests[0]!.respond(200, { url: "/uploads/a", name: "1.png" }));

    await waitFor(() => expect(within(panel).getByText("Ответы (1)")).toBeTruthy());
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({
      text: "вот",
      threadRootId: root.id,
      attachments: [{ kind: "image", url: "/uploads/a" }],
    });
    expect(feedBubbles()).toEqual([root.id]);
  });

  it("«Ответить в теме» из меню открывает ветку", async () => {
    const root = msg("вопрос");
    fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([root]),
      [`GET /api/chats/c_1/messages/${root.id}/thread`]: { body: { root, replies: [] } },
    });
    renderChat();
    await screen.findByText("вопрос");
    openMenu(root.id);
    fireEvent.click(screen.getByRole("button", { name: "Ответить в теме" }));
    expect(await screen.findByText("Пока нет ответов — начните тему первым")).toBeTruthy();
  });
});

describe("геолокация и контакт из скрепки", () => {
  const sentRoute = { "POST /api/chats/c_1/messages": (body: Record<string, unknown>) => ({ body: { message: msg("", { senderId: ME.id, attachments: body.attachments as never }) } }) };
  const stubGeo = (getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback) => void) => {
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    Object.defineProperty(navigator, "geolocation", { value: { getCurrentPosition }, configurable: true });
  };
  const attach = (name: string) => {
    fireEvent.click(screen.getByTitle("Вложение"));
    fireEvent.click(screen.getByRole("button", { name }));
  };

  it("GPS отдал координаты — геолокация уходит сразу", async () => {
    stubGeo((ok) => ok({ coords: { latitude: 55.75, longitude: 37.62 } } as GeolocationPosition));
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([msg("привет")]), ...sentRoute });
    renderChat();
    await screen.findByText("привет");
    attach("Геолокация");
    await waitFor(() => expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({ attachments: [{ kind: "location", meta: { lat: 55.75, lng: 37.62 } }] }));
  });

  it("GPS запрещён — окно: примерное место по IP", async () => {
    stubGeo((_ok, fail) => fail({ code: 1 } as GeolocationPositionError));
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([msg("привет")]),
      "GET /api/geo/ip": { body: { lat: 59.9, lng: 30.3, city: "Санкт-Петербург" } },
      ...sentRoute,
    });
    renderChat();
    await screen.findByText("привет");
    attach("Геолокация");
    const dialog = await screen.findByRole("dialog", { name: "Геолокация" });
    expect(within(dialog).getByText(/Нет доступа к геолокации/)).toBeTruthy();
    fireEvent.click(await within(dialog).findByRole("button", { name: "📍 Отправить примерное — Санкт-Петербург" }));
    await waitFor(() => expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({ attachments: [{ kind: "location", meta: { lat: 59.9, lng: 30.3 } }] }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("контакт: свои контакты и участники чата", async () => {
    const OLEG = { id: "u_oleg00000", name: "Олег", phone: "+79990000003" };
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([msg("привет")]),
      "GET /api/contacts": { body: { contacts: [{ id: "ct_1_a", ownerId: ME.id, userId: OLEG.id, addedAt: "2026-10-01T10:00:00.000Z", localName: null, note: null, user: OLEG }] } },
      ...sentRoute,
    });
    renderChat();
    await screen.findByText("привет");
    attach("Контакт");
    const dialog = await screen.findByRole("dialog", { name: "Отправить контакт" });
    await within(dialog).findByRole("button", { name: /Олег/ });
    expect(within(dialog).getAllByRole("button").map((b) => b.textContent)).toEqual(["ООлег", "ЛЛена", "Отмена"]);
    fireEvent.click(within(dialog).getByRole("button", { name: /Олег/ }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({ attachments: [{ kind: "contact", meta: { userId: OLEG.id, name: "Олег", phone: OLEG.phone } }] })
    );
  });
});

describe("варианты отправки", () => {
  const sendRoute = {
    "POST /api/chats/c_1/messages": (body: Record<string, unknown>) => ({
      body: { message: msg(String(body.text), { senderId: ME.id, ...(body.effect ? { effect: String(body.effect) } : {}) }) },
    }),
  };
  const type = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Сообщение" }), { target: { value } });
  const sendMenu = () => fireEvent.contextMenu(screen.getByRole("button", { name: /^Отправить \(/ }));

  it("длинный текст — несколькими сообщениями", async () => {
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([msg("привет")]), ...sendRoute, ...typingRoutes });
    renderChat();
    await screen.findByText("привет");
    type(`${"а".repeat(3000)}\n${"б".repeat(3000)}`);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Сообщение" }), { key: "Enter" });
    await waitFor(() => expect(calls.filter((c) => c.key === "POST /api/chats/c_1/messages")).toHaveLength(2));
    expect(calls.filter((c) => c.key === "POST /api/chats/c_1/messages").map((c) => String((c.body as { text: string }).text).length)).toEqual([3000, 3000]);
  });

  it("правой кнопкой: без звука; в личке — с эффектом", async () => {
    const dm = chat({ type: "dm", title: null, otherUser: LENA as never });
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(dm), [HISTORY]: page([msg("привет")]), ...sendRoute, ...typingRoutes });
    renderChat(dm);
    await screen.findByText("привет");
    type("тихо");
    sendMenu();
    fireEvent.click(screen.getByRole("button", { name: "Отправить без звука" }));
    await waitFor(() => expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages")?.body).toMatchObject({ text: "тихо", silent: true }));

    type("ура");
    sendMenu();
    fireEvent.click(screen.getByRole("button", { name: "Отправить с эффектом" }));
    fireEvent.click(await screen.findByRole("button", { name: /Праздник/ }));
    await waitFor(() => expect(calls.filter((c) => c.key === "POST /api/chats/c_1/messages")[1]?.body).toMatchObject({ text: "ура", effect: "🎉" }));
    expect(await screen.findByTitle("Повторить эффект")).toBeTruthy();
  });

  it("отправить позже: время и повтор, поле очищается, затем список запланированных", async () => {
    const at = new Date(Date.now() + 3 * 3600_000);
    const local = new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    const item = { id: "sch_1", chatId: "c_1", senderId: ME.id, text: "напомнить", replyToId: null, topicId: null, repeat: "week", sendAt: new Date(local).toISOString(), createdAt: new Date().toISOString() };
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([msg("привет")]),
      "POST /api/chats/c_1/messages/scheduled": { body: { scheduled: item } },
      "GET /api/chats/c_1/messages/scheduled": { body: { scheduled: [item] } },
      ...typingRoutes,
    });
    renderChat();
    await screen.findByText("привет");
    type("напомнить");
    sendMenu();
    fireEvent.click(within(screen.getByRole("menu")).getByRole("button", { name: "Отправить позже" }));
    const dialog = screen.getByRole("dialog", { name: "Отправить позже" });
    // В группе «когда будет в сети» нет.
    expect(within(dialog).queryByRole("button", { name: "Отправить, когда будет в сети" })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Когда отправить"), { target: { value: local } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Повтор" }), { target: { value: "week" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Запланировать" }));

    const list = await screen.findByRole("dialog", { name: "Запланированные сообщения" });
    expect(await within(list).findByText("напомнить")).toBeTruthy();
    expect(within(list).getByText(/🔁 Каждую неделю/)).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/messages/scheduled")?.body).toEqual({
      text: "напомнить",
      replyToId: null,
      topicId: null,
      sendAt: new Date(local).toISOString(),
      repeat: "week",
      whenOnline: false,
    });
    expect((screen.getByRole("textbox", { name: "Сообщение" }) as HTMLTextAreaElement).value).toBe("");
  });

  it("Hugo: находки над полем, исправление и повторная проверка", async () => {
    let checks = 0;
    fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([msg("привет")]),
      "POST /api/hugo/check": () => {
        checks += 1;
        return { body: { matches: checks === 1 ? [{ offset: 0, length: 6, message: "Орфографическая ошибка", short: "", replacements: ["привет", "превед"], type: "misspelling" }] : [], language: "ru" } };
      },
      ...typingRoutes,
    });
    renderChat();
    await screen.findByText("привет");
    type("превет всем");
    fireEvent.click(screen.getByTitle("Вложение"));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("button", { name: "Проверить текст (Hugo)" }));
    const panel = await screen.findByRole("region", { name: "Проверка текста" });
    expect(within(panel).getByText("Hugo нашёл 1 ошибку")).toBeTruthy();
    fireEvent.click(within(panel).getAllByRole("button", { name: "привет" })[0]!);
    expect((screen.getByRole("textbox", { name: "Сообщение" }) as HTMLTextAreaElement).value).toBe("привет всем");
    expect(await screen.findByText("Ошибок не нашлось")).toBeTruthy();
  });
});

describe("меню чата в шапке", () => {
  const openMenu = () => fireEvent.click(within(document.querySelector("header")!).getByRole("button", { name: "Ещё" }));
  const pick = (name: string | RegExp) => fireEvent.click(within(screen.getByRole("menu", { name: "Меню чата" })).getByRole("button", { name }));
  const listed = (client: QueryClient) => client.getQueryData(chatQueries.list().queryKey)?.[0];

  it("уведомления: срок из списка, затем «Включить уведомления»", async () => {
    const until = "2099-10-27T10:00:00.000Z";
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([]),
      "POST /api/chats/c_1/mute": (body) => ({ body: { chat: { ...chat(), muted: !body.off, mutedUntil: body.off ? null : until } } }),
    });
    const { client } = renderChat();
    await screen.findByText("2 участника");

    openMenu();
    pick("Отключить уведомления");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Отключить уведомления" })).getByRole("button", { name: "На 8 часов" }));
    await waitFor(() => expect(listed(client)?.mutedUntil).toBe(until));
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/mute")?.body).toEqual({ hours: 8 });

    openMenu();
    pick("Включить уведомления");
    await waitFor(() => expect(listed(client)?.muted).toBe(false));
    expect(calls.filter((c) => c.key === "POST /api/chats/c_1/mute").at(-1)?.body).toEqual({ off: true });
  });

  it("админ группы включает и выключает темы", async () => {
    const admin = chat({ adminIds: [ME.id] });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(admin),
      [HISTORY]: page([msg("привет")]),
      "POST /api/chats/c_1/topics/enabled": (body) => ({
        body: { chat: body.enabled ? { ...admin, topicsEnabled: true } : admin, enabled: body.enabled, topics: [] },
      }),
    });
    renderChat(admin);
    await screen.findByText("привет");

    openMenu();
    pick("Включить темы");
    const tabs = await screen.findByRole("tablist", { name: "Темы" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Все", "#Общее"]);

    openMenu();
    pick("Выключить темы");
    fireEvent.click(await screen.findByRole("button", { name: "Выключить" }));
    await waitFor(() => expect(screen.queryByRole("tablist", { name: "Темы" })).toBeNull());
    expect(calls.filter((c) => c.key === "POST /api/chats/c_1/topics/enabled").map((c) => c.body)).toEqual([{ enabled: true }, { enabled: false }]);
  });

  it("очистить историю у себя — лента пустеет; архивировать — сразу в списке", async () => {
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: () => page(calls.some((c) => c.key === "POST /api/chats/c_1/clear") ? [] : [msg("старое")]),
      "POST /api/chats/c_1/clear": { body: { ok: true } },
      "PATCH /api/chats/c_1": { body: { chat: chat({ archived: true }) } },
      "GET /api/chats": { body: { chats: [chat()] } },
    });
    const { client } = renderChat();
    await screen.findByText("старое");

    openMenu();
    pick("Очистить историю");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Очистить историю чата" })).getByRole("button", { name: "Очистить только у себя" }));
    await waitFor(() => expect(screen.queryByText("старое")).toBeNull());
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/clear")?.body).toEqual({ forEveryone: false });

    openMenu();
    pick("Архивировать");
    expect(listed(client)?.archived).toBe(true);
    expect(calls.find((c) => c.key === "PATCH /api/chats/c_1")?.body).toEqual({ archived: true });
  });

  it("фон чата: «Только у меня» — в настройки, «Сбросить» у всех — общий фон чата", async () => {
    const SETTINGS = { chatWallpapers: {}, chatWallpaper: "default", chatWallpaperImage: null };
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(chat({ wallpaper: { id: "dots" } })),
      [HISTORY]: page([]),
      "GET /api/settings": { body: { settings: SETTINGS } },
      "POST /api/chats/c_1/wallpaper": (body) =>
        body.forEveryone ? { body: { chat: chat({ wallpaper: body.wallpaper }) } } : { body: { settings: { ...SETTINGS, chatWallpapers: { c_1: body.wallpaper } } } },
    });
    renderChat(chat({ wallpaper: { id: "dots" } }));
    await screen.findByText("2 участника");
    const feed = () => screen.getByRole("log", { name: "Сообщения" }).parentElement!.parentElement!;
    await waitFor(() => expect(feed().className).toMatch(/dots/));

    openMenu();
    pick("Фон чата");
    const dialog = screen.getByRole("dialog", { name: "Фон чата" });
    expect(within(dialog).getByTitle("Точки").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(dialog).getByTitle("Лес"));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Поменять фон" })).getByRole("button", { name: "Только у меня" }));
    await waitFor(() => expect(feed().className).toMatch(/forest/));
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/wallpaper")?.body).toEqual({ wallpaper: { id: "forest" }, forEveryone: false, label: null });

    openMenu();
    pick("Фон чата");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Фон чата" })).getByRole("button", { name: "Сбросить" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Сбросить фон" })).getByRole("button", { name: "У всех участников" }));
    await waitFor(() => expect(calls.filter((c) => c.key === "POST /api/chats/c_1/wallpaper")).toHaveLength(2));
    expect(calls.at(-1)?.body).toEqual({ wallpaper: null, forEveryone: true, label: null });
    // Свой фон этого чата важнее общего.
    expect(feed().className).toMatch(/forest/);
  });

  it("запланированные сообщения — список из меню", async () => {
    fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([]), "GET /api/chats/c_1/messages/scheduled": { body: { scheduled: [] } } });
    renderChat();
    await screen.findByText("2 участника");
    openMenu();
    pick("Запланированные сообщения");
    expect(await screen.findByText("Нет запланированных сообщений")).toBeTruthy();
  });

  it("личка: запрет пересылки без Premium — причина; «Удалить чат» у себя — из списка и на главную", async () => {
    const dm = chat({ type: "dm", title: null, otherUser: { ...LENA, online: false } as ChatSummary["otherUser"], protectedBy: [] });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(dm),
      [HISTORY]: page([]),
      "POST /api/chats/c_1/protect": { status: 402, body: { error: "Запрет пересылки доступен с Premium", premiumHelps: true } },
      "POST /api/chats/c_1/delete-for-me": { body: { ok: true } },
    });
    const { client, router } = renderChat(dm);
    await screen.findByText("был(а) недавно");

    openMenu();
    pick("Запретить пересылку");
    expect(await screen.findByText("Запрет пересылки доступен с Premium")).toBeTruthy();

    openMenu();
    pick("Удалить чат");
    const dialog = screen.getByRole("dialog", { name: "Удалить чат" });
    expect(within(dialog).getByText("Удалить чат с Лена?")).toBeTruthy();
    expect(within(dialog).getByRole("checkbox", { name: "Также удалить для Лена" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Удалить" }));
    expect(await screen.findByText("Список чатов")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/");
    expect(calls.some((c) => c.key === "POST /api/chats/c_1/delete-for-me")).toBe(true);
    expect(client.getQueryData(chatQueries.list().queryKey)).toEqual([]);
  });

  it("участник группы: «Покинуть группу»", async () => {
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(), [HISTORY]: page([]), "POST /api/chats/c_1/leave": { body: { ok: true, deleted: false } } });
    renderChat();
    await screen.findByText("2 участника");
    openMenu();
    pick("Группа: выйти или удалить");
    const dialog = screen.getByRole("dialog", { name: "Удалить группу" });
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Покинуть группу" }));
    expect(await screen.findByText("Список чатов")).toBeTruthy();
    expect(calls.some((c) => c.key === "POST /api/chats/c_1/leave")).toBe(true);
  });
});

describe("поиск по чату", () => {
  it("находки с автором; переход к старому — история подгружается, сообщение подсвечено", async () => {
    const old = msg("билеты на поезд", { createdAt: "2026-09-01T10:00:00.000Z" });
    const recent = msg("привет");
    const older = new URLSearchParams({ limit: "60", before: recent.createdAt, beforeId: recent.id });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([recent], { hasMore: true }),
      [`GET /api/chats/c_1/messages?${older}`]: page([old], { hasMore: false }),
      "GET /api/chats/c_1/messages/search?q=%D0%B1%D0%B8%D0%BB%D0%B5%D1%82": { body: { messages: [old] } },
      "GET /api/chats/c_1/messages/search?q=%D0%B7%D0%BE%D0%BD%D1%82": { body: { messages: [] } },
    });
    renderChat();
    await screen.findByText("привет");

    fireEvent.click(within(document.querySelector("header")!).getByRole("button", { name: "Ещё" }));
    fireEvent.click(screen.getByRole("button", { name: "Поиск по чату" }));
    const field = screen.getByRole("searchbox", { name: "Найти в этом чате" });
    fireEvent.change(field, { target: { value: "зонт" } });
    expect(await screen.findByText("Ничего не найдено")).toBeTruthy();

    fireEvent.change(field, { target: { value: "билет" } });
    const hit = await screen.findByRole("button", { name: /Лена.*билеты на поезд/ });
    fireEvent.click(hit);
    expect(screen.queryByRole("search")).toBeNull();
    await waitFor(() => expect(bubbles()).toEqual([old.id, recent.id]));
    await waitFor(() => expect(document.querySelector(`[data-message-id="${old.id}"]`)!.closest("[class*=highlight]")).toBeTruthy());
    expect(calls.filter((c) => c.key.includes("/search?")).length).toBe(2);
  });

  it("найденное не в открытой теме — переход во «Все»", async () => {
    const TOPIC = { id: "topic_a", chatId: "c_1", title: "Поездка", icon: "🎉", color: "#f80", closed: false, createdBy: LENA.id, createdAt: "2026-10-20T10:00:00.000Z" };
    const general = msg("билеты в общем");
    const inTopicMsg = msg("про поездку", { topicId: TOPIC.id });
    const c = chat({ topicsEnabled: true });
    fakeApi({
      "GET /api/chats/c_1": card(c),
      [HISTORY]: page([general, inTopicMsg]),
      [`${HISTORY}&topic=${TOPIC.id}`]: page([inTopicMsg]),
      "GET /api/chats/c_1/topics": { body: { enabled: true, topics: [TOPIC] } },
      "GET /api/chats/c_1/messages/search?q=%D0%B1%D0%B8%D0%BB%D0%B5%D1%82": { body: { messages: [general] } },
    });
    renderChat(c);
    const tabs = await screen.findByRole("tablist", { name: "Темы" });
    fireEvent.click(within(tabs).getByRole("tab", { name: /Поездка/ }));
    await waitFor(() => expect(bubbles()).toEqual([inTopicMsg.id]));

    fireEvent.click(within(document.querySelector("header")!).getByRole("button", { name: "Ещё" }));
    fireEvent.click(screen.getByRole("button", { name: "Поиск по чату" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Найти в этом чате" }), { target: { value: "билет" } });
    fireEvent.click(await screen.findByRole("button", { name: /билеты в общем/ }));
    await waitFor(() => expect(bubbles()).toEqual([general.id, inTopicMsg.id]));
    expect(within(tabs).getByRole("tab", { name: "Все" }).getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(document.querySelector(`[data-message-id="${general.id}"]`)!.closest("[class*=highlight]")).toBeTruthy());
  });
});

describe("информация о чате", () => {
  const openInfo = () => {
    fireEvent.click(within(document.querySelector("header")!).getByRole("button", { name: "Ещё" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Меню чата" })).getByRole("button", { name: "Информация о чате" }));
    return screen.getByRole("complementary", { name: "Информация о чате" });
  };
  const dm = () => chat({ type: "dm", title: "", memberIds: [ME.id, LENA.id], otherUser: { ...LENA, online: true } as ChatSummary["otherUser"] });

  it("личка: профиль собеседника, автоудаление, блокировка и жалоба", async () => {
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(dm()),
      [HISTORY]: page([]),
      "GET /api/users/u_lena00000": {
        body: {
          user: { ...LENA, username: "lena", bio: "Люблю котов", phone: "+79990001122" },
          isContact: false,
          inContacts: false,
          contactName: null,
          contactNote: null,
          commonGroupsCount: 3,
          pinnedChannels: [],
        },
      },
      "PATCH /api/chats/c_1": (body) => ({ body: { chat: { ...dm(), autoDeleteSeconds: body.autoDeleteSeconds } } }),
      "POST /api/users/u_lena00000/block": { body: { user: null } },
      "POST /api/reports": { body: { ok: true } },
    });
    const { client } = renderChat(dm());
    await screen.findByText("в сети");
    const panel = openInfo();
    expect(within(panel).getByRole("heading", { name: "Профиль" })).toBeTruthy();
    expect(await within(panel).findByText("@lena")).toBeTruthy();
    expect(within(panel).getByText("+79990001122")).toBeTruthy();
    expect(within(panel).getByText("Люблю котов")).toBeTruthy();
    expect(within(panel).getByText("3 общие группы")).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "Автоудаление сообщений: Выключено" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Автоудаление сообщений" })).getByRole("button", { name: "1 неделя" }));
    expect(await within(panel).findByRole("button", { name: "Автоудаление сообщений: 1 неделя" })).toBeTruthy();
    expect(calls.find((c) => c.key === "PATCH /api/chats/c_1")?.body).toEqual({ autoDeleteSeconds: 7 * 24 * 3600 });

    fireEvent.click(within(panel).getByRole("button", { name: "Заблокировать" }));
    expect(await screen.findByText("Вы заблокировали этого пользователя")).toBeTruthy();
    expect(client.getQueryData(sessionQueries.current().queryKey)?.user?.blockedUserIds).toEqual([LENA.id]);
    expect(calls.find((c) => c.key === "POST /api/users/u_lena00000/block")?.body).toEqual({ blocked: true });
    expect(within(panel).getByRole("button", { name: "Разблокировать" })).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "Пожаловаться" }));
    const report = screen.getByRole("dialog", { name: "Пожаловаться на Лена" });
    fireEvent.click(within(report).getByRole("button", { name: "Отправить жалобу" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Пожаловаться на Лена" })).toBeNull());
    expect(calls.find((c) => c.key === "POST /api/reports")?.body).toEqual({ targetType: "user", targetId: LENA.id, reason: "spam", details: "" });

    fireEvent.click(within(panel).getByTitle("Закрыть"));
    expect(screen.queryByRole("complementary", { name: "Информация о чате" })).toBeNull();
  });

  it("группа: описание, ссылка, участники с ролями, уведомления", async () => {
    const group = chat({ ownerId: LENA.id, description: "Наш семейный чат", isPublic: true, username: "family", memberTitles: {} });
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(group),
      [HISTORY]: page([]),
      "POST /api/chats/c_1/mute": { body: { chat: { ...group, muted: true, mutedUntil: null } } },
    });
    renderChat(group);
    await screen.findByText("2 участника");
    const panel = openInfo();
    expect(within(panel).getByRole("heading", { name: "Группа" })).toBeTruthy();
    expect(within(panel).getByText("Наш семейный чат")).toBeTruthy();
    expect(within(panel).getByText("https://shalter.ru/u/family")).toBeTruthy();
    // Автоудаление в группе ставят только админы.
    expect(within(panel).queryByRole("button", { name: /Автоудаление/ })).toBeNull();

    const members = within(panel).getByRole("region", { name: "Участники" });
    const rows = (await within(members).findAllByText(/^(Лена|Аня)$/)).map((el) => el.textContent);
    expect(rows).toEqual(["Лена", "Аня"]);
    expect(within(members).getByText(/владелец/)).toBeTruthy();
    expect(within(members).getByText("это вы")).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "Отключить уведомления" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Отключить уведомления" })).getByRole("button", { name: "Навсегда" }));
    expect(await within(panel).findByRole("button", { name: "Включить уведомления" })).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/chats/c_1/mute")?.body).toEqual({ forever: true });
    expect(within(panel).getByRole("button", { name: "Пожаловаться на группу" })).toBeTruthy();
  });

  describe("бусты, статистика, похожие каналы, пункты админа Shalter", () => {
    it("бусты: уровень, окно и буст раз в сутки", async () => {
      const group = chat({ points: 12, votes: {} });
      const { calls } = fakeApi({
        "GET /api/chats/c_1": card(group),
        [HISTORY]: page([]),
        "POST /api/chats/c_1/vote": { body: { chat: { ...group, points: 13, votes: { [ME.id]: new Date().toISOString() } } } },
      });
      const { client } = renderChat(group);
      await screen.findByText("2 участника");
      let info = openInfo();
      expect(within(info).getByTitle("12 баллов").textContent).toBe("★ Ур. 1");
      const boost = within(info).getByRole("button", { name: /Бусты · уровень 1/ });
      expect(boost.textContent).toContain("12 бустов · до уровня 2 ещё 38");
      expect(boost.textContent).toContain("Premium");

      // Без Premium — только объяснение.
      fireEvent.click(boost);
      let dialog = screen.getByRole("dialog", { name: "Нужно больше бустов" });
      expect(within(dialog).getByText("Ещё 38 бустов — и группу получит уровень 2. Бустить можно раз в сутки.")).toBeTruthy();
      expect(within(dialog).getByRole("progressbar", { name: "Бусты" }).getAttribute("aria-valuenow")).toBe("12");
      expect(within(dialog).getByRole("button", { name: "Бусты — с Shalter Premium" })).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: "Закрыть" }));

      act(() => client.setQueryData(sessionQueries.current().queryKey, { user: { ...ME, isPremium: true } } as never));
      info = screen.getByRole("complementary", { name: "Информация о чате" });
      fireEvent.click(await within(info).findByRole("button", { name: /Бусты · уровень 1.*Бустнуть/ }));
      dialog = screen.getByRole("dialog", { name: "Нужно больше бустов" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Бустнуть группу" }));
      dialog = await screen.findByRole("dialog", { name: "Вы уже бустили сегодня" });
      expect((within(dialog).getByRole("button", { name: "Буст через сутки" }) as HTMLButtonElement).disabled).toBe(true);
      expect(within(dialog).getByRole("progressbar", { name: "Бусты" }).getAttribute("aria-valuenow")).toBe("13");
      expect(calls.filter((c) => c.key === "POST /api/chats/c_1/vote")).toHaveLength(1);
      expect(within(info).getByRole("button", { name: /Бусты · уровень 1/ }).textContent).toContain("13 бустов · до уровня 2 ещё 37");
    });

    it("канал: статистика, похожие каналы с подпиской, верификация админом Shalter", async () => {
      const channel = chat({ type: "channel", ownerId: ME.id, points: 0, votes: {} });
      const other = chat({ id: "c_2", type: "channel", title: "Соседний" });
      const { calls } = fakeApi({
        "GET /api/chats/c_1": card(channel),
        [HISTORY]: page([]),
        "GET /api/premium/me": { body: { isPremium: false, premiumForever: false, isAdmin: true, plans: {}, starsBalance: 0 } },
        "POST /api/admin/chats/c_1/verify": { body: { chat: { ...channel, isVerified: true } } },
        "GET /api/channels/c_1/similar": {
          body: { channels: [{ id: "c_2", title: "Соседний", isVerified: false, subscriberCount: 15300, isMember: false }] },
        },
        "POST /api/channels/c_2/subscribe": { body: { ok: true } },
        "GET /api/chats": { body: { chats: [channel, other] } },
        "GET /api/channels/c_1/stats": {
          body: {
            subscribers: 1234,
            posts: 2,
            views: 30,
            comments: 1,
            reactions: 5,
            averageViews: 15,
            firstPostAt: null,
            lastPostAt: null,
            byDay: [
              { date: "2026-10-25", posts: 1, views: 10 },
              { date: "2026-10-26", posts: 1, views: 20 },
            ],
            top: [{ id: "m_1", text: "", createdAt: "2026-10-26T10:00:00.000Z", views: 20, commentCount: 1 }],
          },
        },
      });
      const { router } = renderChat(channel);
      const info = openInfo();
      fireEvent.click(await within(info).findByRole("button", { name: "Верифицировать канал" }));
      expect(await within(info).findByRole("button", { name: "Снять галочку верификации" })).toBeTruthy();
      expect(within(info).getByTitle("Подтверждённый аккаунт")).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/admin/chats/c_1/verify")?.body).toEqual({ verified: true });

      fireEvent.click(within(info).getByRole("button", { name: "Статистика канала" }));
      const stats = screen.getByRole("complementary", { name: "Статистика" });
      expect(await within(stats).findByText("1 234")).toBeTruthy();
      expect(within(stats).getByText("подписчика")).toBeTruthy();
      expect(within(stats).getByTitle("26.10: 20 просмотров, постов — 1")).toBeTruthy();
      expect(within(stats).getByText("Без текста")).toBeTruthy();
      expect(within(stats).getByText("20 просмотров · 1 комментарий · 26.10")).toBeTruthy();
      fireEvent.click(within(stats).getByTitle("Назад"));

      const similar = await within(screen.getByRole("complementary", { name: "Информация о чате" })).findByRole("region", { name: "Похожие каналы" });
      expect(within(similar).getByText("15.3K")).toBeTruthy();
      fireEvent.click(within(similar).getByTitle("Соседний"));
      await waitFor(() => expect(router.state.location.pathname).toBe("/chat/c_2"));
      expect(calls.some((c) => c.key === "POST /api/channels/c_2/subscribe")).toBe(true);
    });

    it("личка: админ Shalter выдаёт Premium; обычному пункты не видны", async () => {
      const dmChat = chat({ type: "dm", title: "", otherUser: { ...LENA, isPremium: false } as ChatSummary["otherUser"] });
      const { calls } = fakeApi({
        "GET /api/chats/c_1": card(dmChat),
        [HISTORY]: page([]),
        "GET /api/premium/me": { body: { isPremium: false, premiumForever: false, isAdmin: true, plans: {}, starsBalance: 0 } },
        "POST /api/premium/grant": { body: { user: { ...LENA, isPremium: true } } },
      });
      renderChat(dmChat);
      const info = openInfo();
      expect(within(info).queryByRole("button", { name: /Бусты/ })).toBeNull();
      fireEvent.click(await within(info).findByRole("button", { name: "Выдать Shalter Premium (30 дней)" }));
      expect(await within(info).findByRole("button", { name: "Забрать Shalter Premium" })).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/premium/grant")?.body).toEqual({ userId: LENA.id, premium: true });
    });

    it("не админу Shalter и подписчику — без верификации и статистики", async () => {
      const channel = chat({ type: "channel", ownerId: LENA.id, points: 0, votes: {} });
      fakeApi({
        "GET /api/chats/c_1": card(channel),
        [HISTORY]: page([]),
        "GET /api/premium/me": { body: { isPremium: false, premiumForever: false, isAdmin: false, plans: {}, starsBalance: 0 } },
        "GET /api/channels/c_1/similar": { body: { channels: [] } },
      });
      renderChat(channel);
      const info = openInfo();
      await waitFor(() => expect(within(info).getByRole("button", { name: /Бусты · уровень 0/ })).toBeTruthy());
      expect(within(info).queryByRole("button", { name: /Верифицировать/ })).toBeNull();
      expect(within(info).queryByRole("button", { name: "Статистика канала" })).toBeNull();
      expect(within(info).queryByRole("region", { name: "Похожие каналы" })).toBeNull();
    });
  });

  describe("управление участниками", () => {
    const OLYA = { id: "u_olya00000", name: "Оля", username: "olya" };
    /** Сервер: роли меняются по запросам, карточка отдаёт текущее состояние. */
    function server(start: ChatSummary) {
      let state = start;
      let members: object[] = [ME, LENA];
      const reply = (patch: Partial<ChatSummary>) => {
        state = { ...state, ...patch };
        return { body: { chat: state } };
      };
      return fakeApi({
        "GET /api/chats/c_1": () => ({ body: { chat: state, members, commands: null, paidMessages: null } }),
        [HISTORY]: page([]),
        "POST /api/chats/c_1/members": (body) => {
          if (body.role === "promote") return reply({ adminIds: [...state.adminIds, String(body.userId)] });
          if (body.role === "add") {
            members = [...members, OLYA];
            return reply({ memberIds: [...state.memberIds, String(body.userId)], membersCount: state.membersCount + 1 });
          }
          return reply({});
        },
        "POST /api/chats/c_1/title": (body) => reply({ memberTitles: { ...state.memberTitles, [String(body.userId)]: body.title } }),
        "POST /api/chats/c_1/restrict": (body) => reply({ restrictions: body.until ? { [String(body.userId)]: body.until } : {} }),
        "GET /api/contacts": { body: { contacts: [{ user: LENA }, { user: OLYA }] } },
      });
    }
    const memberMenu = async (panel: HTMLElement, name: string) => {
      const members = within(panel).getByRole("region", { name: "Участники" });
      const row = (await within(members).findByText(name)).closest<HTMLElement>('[class*="_member_"]')!;
      fireEvent.click(within(row).getByTitle("Действия с участником"));
      return screen.getByRole("menu", { name });
    };

    it("владелец: админ, тег, запрет писать и передача прав", async () => {
      const { calls } = server(chat({ ownerId: ME.id }));
      renderChat(chat({ ownerId: ME.id }));
      await screen.findByText("2 участника");
      const panel = openInfo();

      fireEvent.click(within(await memberMenu(panel, "Лена")).getByRole("button", { name: "Сделать администратором" }));
      expect(await within(panel).findByText(/админ/)).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/members")?.body).toEqual({ userId: LENA.id, role: "promote" });

      fireEvent.click(within(await memberMenu(panel, "Лена")).getByRole("button", { name: "Изменить тег" }));
      const ask = screen.getByRole("dialog", { name: /Тег для Лена/ });
      fireEvent.change(within(ask).getByRole("textbox"), { target: { value: "Сестра" } });
      fireEvent.click(within(ask).getByRole("button", { name: "Готово" }));
      expect(await within(panel).findByText(/Сестра/)).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/title")?.body).toEqual({ userId: LENA.id, title: "Сестра" });

      fireEvent.click(within(await memberMenu(panel, "Лена")).getByRole("button", { name: "Запретить писать" }));
      fireEvent.click(within(screen.getByRole("dialog", { name: "Запретить писать: Лена" })).getByRole("button", { name: "Навсегда" }));
      expect(await within(panel).findByTitle("Не может писать")).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/restrict")?.body).toEqual({ userId: LENA.id, until: "forever" });
      expect(within(await memberMenu(panel, "Лена")).getByRole("button", { name: "Разрешить писать" })).toBeTruthy();
      fireEvent.keyDown(document, { key: "Escape" });

      fireEvent.click(within(await memberMenu(panel, "Лена")).getByRole("button", { name: "Передать права владельца" }));
      fireEvent.click(within(screen.getByRole("dialog", { name: /Передать Лена права владельца группы/ })).getByRole("button", { name: "Передать" }));
      await waitFor(() => expect(calls.filter((c) => c.key === "POST /api/chats/c_1/members").at(-1)?.body).toEqual({ userId: LENA.id, role: "transfer" }));
    });

    it("админ добавляет участников из контактов", async () => {
      const { calls } = server(chat({ adminIds: [ME.id], ownerId: LENA.id }));
      renderChat(chat({ adminIds: [ME.id], ownerId: LENA.id }));
      await screen.findByText("2 участника");
      const panel = openInfo();
      // Владельца админ не трогает.
      const members = within(panel).getByRole("region", { name: "Участники" });
      await within(members).findByText("Лена");
      expect(within(members).queryByTitle("Действия с участником")).toBeNull();

      fireEvent.click(within(panel).getByTitle("Добавить участника"));
      const dialog = screen.getByRole("dialog", { name: "Добавить участников" });
      // Кто уже в чате — не предлагаем.
      const olya = await within(dialog).findByRole("button", { name: /Оля/ });
      expect(within(dialog).queryByRole("button", { name: /Лена/ })).toBeNull();
      const add = within(dialog).getByRole("button", { name: "Добавить" });
      expect((add as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(olya);
      fireEvent.click(add);
      expect(await within(members).findByText("Оля")).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/members")?.body).toEqual({ userId: OLYA.id, role: "add" });
      expect(screen.queryByRole("dialog", { name: "Добавить участников" })).toBeNull();
    });

    it("участник: без меню и добавления, но свой тег", async () => {
      const { calls } = server(chat({ ownerId: LENA.id }));
      renderChat(chat({ ownerId: LENA.id }));
      await screen.findByText("2 участника");
      const panel = openInfo();
      const members = within(panel).getByRole("region", { name: "Участники" });
      await within(members).findByText("Лена");
      expect(within(members).queryByTitle("Действия с участником")).toBeNull();
      expect(within(panel).queryByTitle("Добавить участника")).toBeNull();

      fireEvent.click(within(members).getByTitle("Мой тег"));
      const ask = screen.getByRole("dialog", { name: /Ваш тег в группе/ });
      fireEvent.change(within(ask).getByRole("textbox"), { target: { value: "Младшая" } });
      fireEvent.click(within(ask).getByRole("button", { name: "Готово" }));
      expect(await within(members).findByText(/Младшая/)).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/title")?.body).toEqual({ userId: ME.id, title: "Младшая" });
    });
  });
  describe("редактирование группы", () => {
    const OLYA = { id: "u_olya00000", name: "Оля", username: "olya" };
    const PERMS = { sendMessages: true, sendMedia: true, sendStickers: true, sendPolls: true, addMembers: true, pinMessages: true, createTopics: true, setOwnTag: true };
    /** Сервер: настройки меняются по запросам; выключенные флаги, как настоящий, не присылает. */
    function server(start: ChatSummary) {
      let state = start;
      let permissions = PERMS;
      const reply = (patch: Partial<ChatSummary>) => {
        state = Object.fromEntries(Object.entries({ ...state, ...patch }).filter(([, v]) => v !== false && v !== undefined)) as ChatSummary;
        return { body: { chat: state } };
      };
      return fakeApi({
        "GET /api/chats/c_1": () => ({ body: { chat: state, members: [ME, LENA], commands: null, paidMessages: null } }),
        [HISTORY]: page([]),
        "PATCH /api/chats/c_1": (body) => reply(body as Partial<ChatSummary>),
        "GET /api/chats/c_1/permissions": () => ({ body: { permissions, fields: [{ id: "sendMedia", label: "Отправлять фото и файлы" }, { id: "setOwnTag", label: "Ставить себе тег" }] } }),
        "POST /api/chats/c_1/permissions": (body) => {
          permissions = body.permissions as typeof PERMS;
          return { body: { ...reply({ permissions }).body, permissions } };
        },
        "POST /api/chats/c_1/slow-mode": (body) => ({ body: { ...reply({ slowModeSeconds: Number(body.seconds) || undefined }).body, slowModeSeconds: Number(body.seconds) } }),
        "POST /api/chats/c_1/settings": (body) => reply(body as Partial<ChatSummary>),
        "POST /api/chats/c_1/public": (body) => reply({ isPublic: body.isPublic ? true : undefined, username: body.isPublic ? String(body.username) : undefined }),
        "POST /api/chats/c_1/invite": () => ({ body: { code: "AbCdEfGhIjKlMnOpQrStUv", ...reply({ inviteCode: "AbCdEfGhIjKlMnOpQrStUv" }).body } }),
        "POST /api/chats/c_1/welcome": (body) => ({ body: { ...reply({ welcomeText: String(body.text) || undefined }).body, welcomeText: String(body.text) } }),
        "GET /api/chats/c_1/join-requests": { body: { requests: [{ chatId: "c_1", userId: OLYA.id, createdAt: "2026-10-25T10:00:00.000Z", user: OLYA }] } },
        "POST /api/chats/c_1/join-requests/u_olya00000": () => ({
          body: { ok: true, approved: true, ...reply({ memberIds: [...state.memberIds, OLYA.id], membersCount: state.membersCount + 1 }).body },
        }),
        "GET /api/chats/c_1/banned": { body: { users: [{ ...OLYA, id: "u_bad000000", name: "Спамер", username: undefined }] } },
        "POST /api/chats/c_1/members": () => reply({ bannedIds: [] }),
        "POST /api/chats/c_1/reactions": (body) => reply({ allowedReactions: body.reactions as string[] | null }),
        "POST /api/chats/c_1/discussion": (body) => {
          const discussion = body.action === "unlink" ? null : { ...chat({ id: "c_talk", title: "Семья · Обсуждение" }) };
          return { body: { ...reply({ linkedDiscussionChatId: discussion?.id }).body, discussion } };
        },
        "POST /api/chats/c_1/comment-price": (body) => ({ body: { ...reply({ commentPriceStars: Number(body.stars) }).body, commentPriceStars: Number(body.stars) } }),
        "GET /api/chats/c_1/admin-log": {
          body: {
            entries: Array.from({ length: 100 }, (_, i) =>
              i === 0
                ? { id: 200, actorId: ME.id, action: "slow_mode", details: { seconds: 300 }, createdAt: "2026-10-25T10:00:00.000Z" }
                : { id: 200 - i, actorId: ME.id, action: "member_ban", targetId: OLYA.id, createdAt: "2026-10-25T09:00:00.000Z" }
            ),
            users: [ME, OLYA],
          },
        },
        "GET /api/chats/c_1/admin-log?beforeId=101": {
          body: { entries: [{ id: 1, actorId: LENA.id, action: "chat_title", details: { value: "Семья" }, createdAt: "2026-10-20T10:00:00.000Z" }], users: [LENA] },
        },
        "GET /api/chats/c_1/features": {
          body: {
            colors: [
              { hex: "#2196F3", name: "Синий", level: 0, unlocked: true },
              { hex: "#E91E63", name: "Розовый", level: 3, unlocked: false },
            ],
            points: 0,
          },
        },
      });
    }
    const openEditor = async () => {
      await screen.findByText("2 участника");
      fireEvent.click(within(openInfo()).getByRole("button", { name: "Редактировать группу" }));
      return screen.getByRole("complementary", { name: "Изменить группу" });
    };
    const nav = (panel: HTMLElement, name: RegExp) => fireEvent.click(within(panel).getByRole("button", { name }));

    it("название, описание и цвет — одним сохранением, только изменённое", async () => {
      const group = chat({ ownerId: ME.id, avatarColor: "#78909C" });
      const { calls } = server(group);
      renderChat(group);
      const panel = await openEditor();
      const title = within(panel).getByRole("textbox", { name: "Название группы" });
      fireEvent.change(title, { target: { value: "  " } });
      fireEvent.click(within(panel).getByRole("button", { name: "Сохранить" }));
      expect(title.getAttribute("aria-invalid")).toBe("true");
      expect(calls.some((c) => c.key === "PATCH /api/chats/c_1")).toBe(false);

      fireEvent.change(title, { target: { value: "Родня" } });
      fireEvent.change(within(panel).getByRole("textbox", { name: "Описание" }), { target: { value: "Все свои" } });
      fireEvent.click(await within(panel).findByTitle("Розовый — с 3-го уровня"));
      expect(await screen.findByText("Цвет «Розовый» открывается на 3-м уровне бустов")).toBeTruthy();
      fireEvent.click(within(panel).getByTitle("Синий"));
      fireEvent.click(within(panel).getByRole("button", { name: "Сохранить" }));

      const info = await screen.findByRole("complementary", { name: "Информация о чате" });
      expect(within(info).getByText("Все свои")).toBeTruthy();
      expect(calls.find((c) => c.key === "PATCH /api/chats/c_1")?.body).toEqual({ title: "Родня", description: "Все свои", avatarColor: "#2196F3" });
      expect(screen.getByText("Сохранено")).toBeTruthy();
    });

    it("тип, ссылка, заявки, права, медленный режим и приветствие", async () => {
      const group = chat({ adminIds: [ME.id], ownerId: LENA.id, approveJoins: true });
      const { calls } = server(group);
      renderChat(group);
      const panel = await openEditor();

      nav(panel, /Тип группы/);
      fireEvent.click(within(panel).getByRole("radio", { name: /Публичная группа/ }));
      fireEvent.change(within(panel).getByRole("textbox", { name: "Юзернейм" }), { target: { value: "@my family!" } });
      fireEvent.click(within(panel).getByRole("button", { name: "Сохранить" }));
      expect(await within(panel).findByRole("button", { name: /Тип группы.*Публичный/ })).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/public")?.body).toEqual({ isPublic: true, username: "myfamily" });

      nav(panel, /Пригласительные ссылки.*по заявкам/);
      expect(within(panel).getByText("Ссылка ещё не создана")).toBeTruthy();
      fireEvent.click(within(panel).getByRole("button", { name: "Создать ссылку" }));
      expect(await within(panel).findByText("shalter.ru/join/AbCdEfGhIjKlMnOpQrStUv")).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/invite")?.body).toEqual({ revoke: false });
      // Выключенный флаг сервер не присылает — переключатель всё равно гаснет.
      const approve = within(panel).getByRole("button", { name: /Заявки на вступление/ });
      expect(approve.getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(approve);
      await waitFor(() => expect(approve.getAttribute("aria-pressed")).toBe("false"));
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/settings")?.body).toEqual({ approveJoins: false });
      fireEvent.click(within(panel).getByTitle("Назад"));

      nav(panel, /Права участников/);
      fireEvent.click(await within(panel).findByRole("button", { name: "Отправлять фото и файлы" }));
      await waitFor(() => expect(within(panel).getByRole("button", { name: "Отправлять фото и файлы" }).getAttribute("aria-pressed")).toBe("false"));
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/permissions")?.body).toEqual({ permissions: { ...PERMS, sendMedia: false } });
      fireEvent.click(within(panel).getByRole("radio", { name: "30 секунд" }));
      await waitFor(() => expect(within(panel).getByRole("radio", { name: "30 секунд" }).getAttribute("aria-checked")).toBe("true"));
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/slow-mode")?.body).toEqual({ seconds: 30 });
      fireEvent.click(within(panel).getByTitle("Назад"));
      expect(within(panel).getByRole("button", { name: /Права участников.*медленный режим/ })).toBeTruthy();

      nav(panel, /Приветствие.*Выкл/);
      fireEvent.change(within(panel).getByRole("textbox", { name: "Текст приветствия" }), { target: { value: "Привет, {name}!" } });
      fireEvent.click(within(panel).getByRole("button", { name: "Сохранить" }));
      expect(await within(panel).findByRole("button", { name: /Приветствие.*Вкл/ })).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/welcome")?.body).toEqual({ text: "Привет, {name}!" });
      expect(screen.getByText("Приветствие сохранено")).toBeTruthy();
    });

    it("заявки и заблокированные", async () => {
      const group = chat({ ownerId: ME.id, bannedIds: ["u_bad000000"] });
      const { calls } = server(group);
      renderChat(group);
      const panel = await openEditor();

      nav(panel, /Заявки на вступление/);
      fireEvent.click(await within(panel).findByRole("button", { name: "Принять" }));
      expect(await within(panel).findByText("Новых заявок нет")).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/join-requests/u_olya00000")?.body).toEqual({ approve: true });
      expect(screen.getByText("Участник добавлен")).toBeTruthy();
      fireEvent.click(within(panel).getByTitle("Назад"));

      nav(panel, /Заблокированные/);
      fireEvent.click(await within(panel).findByRole("button", { name: "Разблокировать" }));
      expect(await within(panel).findByText("Никого не заблокировано")).toBeTruthy();
      expect(calls.find((c) => c.key === "POST /api/chats/c_1/members")?.body).toEqual({ userId: "u_bad000000", role: "unban" });

      // Назад со списка — к редактированию, с него — к информации.
      fireEvent.click(within(panel).getByTitle("Назад"));
      fireEvent.click(within(panel).getByTitle("Назад"));
      expect(screen.getByRole("complementary", { name: "Информация о чате" })).toBeTruthy();
    });

    it("недавние действия — страницами", async () => {
      const group = chat({ ownerId: ME.id });
      server(group);
      renderChat(group);
      const panel = await openEditor();
      nav(panel, /Недавние действия/);
      const log = await within(panel).findByRole("list", { name: "Недавние действия" });
      expect(within(log).getAllByRole("listitem")[0]!.textContent).toContain(`${ME.name} включил(а) медленный режим: 5 мин`);
      expect(within(log).getAllByText(/заблокировал\(а\) Оля/)).toHaveLength(99);
      fireEvent.click(within(panel).getByRole("button", { name: "Показать ещё" }));
      expect(await within(log).findByText(/изменил\(а\) название на «Семья»/)).toBeTruthy();
      expect(within(panel).queryByRole("button", { name: "Показать ещё" })).toBeNull();
    });

    describe("канал", () => {
      const channel = (patch: Partial<ChatSummary> = {}) => chat({ type: "channel", ownerId: ME.id, ...patch });
      const openChannelEditor = () => {
        fireEvent.click(within(openInfo()).getByRole("button", { name: "Редактировать канал" }));
        return screen.getByRole("complementary", { name: "Изменить канал" });
      };

      it("реакции: все или только выбранные", async () => {
        const { calls } = server(channel());
        renderChat(channel());
        const panel = openChannelEditor();
        expect(within(panel).queryByRole("button", { name: /Права участников/ })).toBeNull();
        const identity = within(panel).getByRole("button", { name: /Отправлять от имени аккаунта/ });
        expect(identity.getAttribute("aria-pressed")).toBe("false");
        fireEvent.click(identity);
        await waitFor(() => expect(calls.find((c) => c.key === "POST /api/chats/c_1/settings")?.body).toEqual({ signMessages: true }));
        nav(panel, /Реакции.*Все/);
        fireEvent.click(within(panel).getByRole("radio", { name: "Только выбранные" }));
        await waitFor(() => expect(calls.filter((c) => c.key === "POST /api/chats/c_1/reactions").map((c) => c.body)).toEqual([{ reactions: [] }]));
        fireEvent.click(within(panel).getByRole("button", { name: "👍" }));
        expect(within(panel).getByRole("button", { name: "👍" }).getAttribute("aria-pressed")).toBe("true");
        expect(within(panel).getByText("Разрешено: 1")).toBeTruthy();
        await waitFor(() => expect(calls.filter((c) => c.key === "POST /api/chats/c_1/reactions").at(-1)?.body).toEqual({ reactions: ["👍"] }));
        fireEvent.click(within(panel).getByTitle("Назад"));
        expect(await within(panel).findByRole("button", { name: /Реакции.*1/ })).toBeTruthy();

        nav(panel, /Реакции/);
        fireEvent.click(within(panel).getByRole("radio", { name: "Все реакции" }));
        await waitFor(() => expect(calls.filter((c) => c.key === "POST /api/chats/c_1/reactions").at(-1)?.body).toEqual({ reactions: null }));
      });

      it("комментарии: переключатель создаёт обсуждение, цена и отключение", async () => {
        const { calls } = server(channel());
        renderChat(channel());
        const panel = openChannelEditor();
        // История канала — строкой в правке канала (editChatDialog.js).
        expect(within(panel).getByRole("button", { name: /Добавить историю канала/ })).toBeTruthy();
        const comments = within(panel).getByRole("button", { name: /Комментарии.*Включение создаст группу обсуждения/ });
        expect(comments.getAttribute("aria-pressed")).toBe("false");
        fireEvent.click(comments);
        expect(await screen.findByText("Комментарии включены")).toBeTruthy();
        expect(comments.getAttribute("aria-pressed")).toBe("true");
        expect(calls.find((c) => c.key === "POST /api/chats/c_1/discussion")?.body).toEqual({ action: "create" });
        expect(calls.find((c) => c.key === "POST /api/chats/c_1/settings")?.body).toEqual({ commentsOff: false });
        fireEvent.click(comments);
        await waitFor(() => expect(comments.getAttribute("aria-pressed")).toBe("false"));
        expect(within(panel).getByRole("button", { name: /Под постами комментариев нет/ })).toBeTruthy();

        nav(panel, /Обсуждение.*Вкл/);
        expect(within(panel).queryByRole("button", { name: "Создать группу обсуждения" })).toBeNull();
        fireEvent.click(within(panel).getByRole("button", { name: "Выбрать другую группу" }));
        const picker = screen.getByRole("dialog", { name: "Какую группу связать с каналом" });
        expect(within(picker).getByText("У вас пока нет групп — создайте её, и она появится здесь")).toBeTruthy();
        fireEvent.click(within(picker).getByRole("button", { name: "Отмена" }));

        fireEvent.change(within(panel).getByRole("spinbutton", { name: /Звёзд за комментарий/ }), { target: { value: "15" } });
        fireEvent.click(within(panel).getByRole("button", { name: "Сохранить цену" }));
        expect(await screen.findByText(withEmoji("Комментарии стоят 15 ⭐"))).toBeTruthy();
        expect(calls.find((c) => c.key === "POST /api/chats/c_1/comment-price")?.body).toEqual({ stars: 15 });

        fireEvent.click(within(panel).getByRole("button", { name: "Отключить комментарии" }));
        fireEvent.click(await screen.findByRole("button", { name: "Отключить" }));
        expect(await within(panel).findByRole("button", { name: "Создать группу обсуждения" })).toBeTruthy();
        expect(calls.filter((c) => c.key === "POST /api/chats/c_1/discussion").at(-1)?.body).toEqual({ action: "unlink" });
      });
    });

    it("не админу редактировать нечего", async () => {
      server(chat({ ownerId: LENA.id }));
      renderChat(chat({ ownerId: LENA.id }));
      await screen.findByText("2 участника");
      expect(within(openInfo()).queryByRole("button", { name: /Редактировать/ })).toBeNull();
    });
  });
});

describe("звонки из чата", () => {
  const dm = () => chat({ type: "dm", title: null, otherUser: LENA as never });
  const placed = (body: Record<string, unknown>) => ({
    body: { call: { id: "cl_1", chatId: "c_1", kind: body.kind, callerId: ME.id, status: "ongoing", startedAt: "2026-10-26T10:00:00.000Z", durationSec: 0, participantIds: [ME.id, LENA.id] } },
  });

  afterEach(async () => {
    if (getCall()) await hangup();
  });

  it("личка: «Позвонить» — звонок собеседнику и экран звонка", async () => {
    fakeRtc();
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(dm()), [HISTORY]: page([]), "POST /api/calls": placed, "PATCH /api/calls/cl_1": { body: {} } });
    const { router } = renderChat(dm());
    const header = await screen.findByRole("banner");
    expect(within(header).getByTitle("Видеозвонок")).toBeTruthy();
    fireEvent.click(within(header).getByTitle("Позвонить"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/call/cl_1"));
    expect(calls.find((c) => c.key === "POST /api/calls")?.body).toEqual({ chatId: "c_1", kind: "audio", ringAll: false });
  });

  it("Избранное и бот — без кнопок звонка", async () => {
    fakeApi({ "GET /api/chats/c_1": card(chat({ type: "dm", title: null, isSaved: true } as never)), [HISTORY]: page([]) });
    renderChat(chat({ type: "dm", title: null, isSaved: true } as never));
    const header = await screen.findByRole("banner");
    expect(within(header).queryByTitle("Позвонить")).toBeNull();
  });

  it("группа: звонок всем; идёт голосовой чат — кнопка «Голосовой чат · N», иначе «Начать голосовой чат» в меню", async () => {
    fakeRtc();
    const room = { id: "cl_room", chatId: "c_1", kind: "voice-room", callerId: LENA.id, status: "ongoing", startedAt: "2026-10-26T10:00:00.000Z", durationSec: 0, participantIds: [LENA.id] };
    const { calls } = fakeApi({
      "GET /api/chats/c_1": card(),
      [HISTORY]: page([]),
      "GET /api/calls/room/c_1": { body: { call: null } },
      "POST /api/calls": placed,
      "PATCH /api/calls/cl_1": { body: {} },
      "POST /api/calls/cl_1/leave": { body: {} },
    });
    const { router } = renderChat();
    const header = await screen.findByRole("banner");
    fireEvent.click(within(header).getByTitle("Ещё"));
    expect(await screen.findByRole("button", { name: /Начать голосовой чат/ })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    ws.start();
    FakeSocket.last().open();
    act(() => FakeSocket.last().receive({ type: "voicechat:updated", chatId: "c_1", call: room }));
    expect(await within(header).findByTitle("Присоединиться к голосовому чату")).toBeTruthy();
    expect(within(header).getByText("Голосовой чат · 1")).toBeTruthy();

    fireEvent.click(within(header).getByTitle("Видеозвонок всем в группе"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/call/cl_1"));
    expect(calls.find((c) => c.key === "POST /api/calls")?.body).toEqual({ chatId: "c_1", kind: "video", ringAll: true });
  });

  it("запись о видеозвонке — «Перезвонить» видеозвонком", async () => {
    fakeRtc();
    const log = msg("📹 Видеозвонок · 1:05", { type: "call" as Message["type"], senderId: LENA.id });
    const { calls } = fakeApi({ "GET /api/chats/c_1": card(dm()), [HISTORY]: page([log]), "POST /api/calls": placed, "PATCH /api/calls/cl_1": { body: {} } });
    const { router } = renderChat(dm());
    fireEvent.click(await screen.findByTitle("Перезвонить"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/call/cl_1"));
    expect(calls.find((c) => c.key === "POST /api/calls")?.body).toEqual({ chatId: "c_1", kind: "video", ringAll: false });
  });

  it("звонок не разрешён — предлагает создать ссылку, экран остаётся при отказе", async () => {
    fakeApi({ "GET /api/chats/c_1": card(dm()), [HISTORY]: page([]), "POST /api/calls": { status: 403, body: { error: "Пользователь ограничил звонки" } } });
    const { router } = renderChat(dm());
    fireEvent.click(within(await screen.findByRole("banner")).getByTitle("Позвонить"));
    expect(await screen.findByText("Пользователь не принимает входящие звонки. Отправить ему ссылку-приглашение?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Не сейчас" }));
    expect(router.state.location.pathname).toBe("/chat/c_1");
  });
});
