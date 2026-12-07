// Список чатов: живое появление новой лички, счётчик непрочитанных, вкладки-фильтры и папки.
import { test, expect } from "./support/fixtures";
import { createDm, createGroup, sendText } from "../support/seed";
import { chatRow, composer, expectSignedIn, folderTab, messageText } from "./support/ui";

test("новая личка приходит без перезагрузки со счётчиком, открытие чата его сбрасывает", async ({ newUser, openAs }) => {
  const alice = await newUser("Алиса");
  const boris = await newUser("Борис");
  const { page } = await openAs(alice.api, "/");
  await expectSignedIn(page);
  await expect(chatRow(page, "Борис")).toHaveCount(0);

  // Борис пишет первым — чат появляется у Алисы сам, без перезагрузки.
  const chat = await createDm(boris, alice);
  await sendText(boris, chat.id, "Привет от Бориса");
  const row = chatRow(page, "Борис", "Привет от Бориса");
  await expect(row).toBeVisible();
  // Счётчик непрочитанных — в конце строки и на вкладке «Все».
  await expect(row).toHaveAccessibleName(/Привет от Бориса\s*1$/);
  await expect(folderTab(page, "Все")).toHaveAccessibleName(/^Все\s*1$/);

  await sendText(boris, chat.id, "Ещё одно");
  const row2 = chatRow(page, "Борис", "Ещё одно");
  await expect(row2).toHaveAccessibleName(/Ещё одно\s*2$/);

  // Открываем чат — сообщения видны, счётчик пропадает.
  await row2.click();
  await expect(page).toHaveURL(new RegExp(`/chat/${chat.id}$`));
  await expect(messageText(page, "Привет от Бориса")).toBeVisible();
  await expect(messageText(page, "Ещё одно")).toBeVisible();
  await expect(chatRow(page, "Борис", "Ещё одно")).not.toHaveAccessibleName(/\s2$/);
  await expect(folderTab(page, "Все")).toHaveAccessibleName(/^Все$/);

  // Сервер тоже считает чат прочитанным.
  await expect
    .poll(async () => (await alice.api.get("/api/chats")).body.chats.find((c: any) => c.id === chat.id)?.unreadCount)
    .toBe(0);
});

test("вкладки «Личные» / «Группы» и пользовательская папка фильтруют список", async ({ newUser, openAs }) => {
  const alice = await newUser("Алиса");
  const boris = await newUser("Борис");
  const dm = await createDm(alice, boris);
  await sendText(boris, dm.id, "в личке");
  const group = await createGroup(alice, [boris], { title: "Клуб книголюбов" });
  await sendText(alice, group.id, "в группе");
  const folderRes = await alice.api.post("/api/folders", { name: "Работа", chatIds: [group.id] });
  expect(folderRes.status).toBe(200);

  const { page } = await openAs(alice.api, "/");
  await expectSignedIn(page);
  const dmRow = chatRow(page, "Борис", "в личке");
  const groupRow = chatRow(page, "Клуб книголюбов");
  await expect(dmRow).toBeVisible();
  await expect(groupRow).toBeVisible();

  await folderTab(page, "Личные").click();
  await expect(dmRow).toBeVisible();
  await expect(groupRow).toHaveCount(0);

  await folderTab(page, "Группы").click();
  await expect(groupRow).toBeVisible();
  await expect(dmRow).toHaveCount(0);

  // Папка пользователя — отдельная вкладка с выбранными чатами.
  await folderTab(page, "Работа").click();
  await expect(groupRow).toBeVisible();
  await expect(dmRow).toHaveCount(0);

  await folderTab(page, "Все").click();
  await expect(dmRow).toBeVisible();
  await expect(groupRow).toBeVisible();
});

test("узкий экран: чат и список остаются читаемыми при потере сети", async ({ newUser, openAs }) => {
  const alice = await newUser("Алиса");
  const boris = await newUser("Борис");
  const title = "Рабочая группа с очень длинным названием для маленького экрана";
  const group = await createGroup(alice, [boris], { title });
  await sendText(boris, group.id, "Сообщение уже в истории");
  const { page, context } = await openAs(alice.api, "/");
  await page.setViewportSize({ width: 320, height: 640 });
  await chatRow(page, title).click();
  const heading = page.getByRole("heading", { name: title });
  const field = composer(page);
  await expect(heading).toBeVisible();
  await expect(field).toBeVisible();
  await expect(messageText(page, "Сообщение уже в истории")).toBeVisible();
  const menu = page.getByRole("banner").getByRole("button", { name: "Ещё", exact: true });
  const [titleBox, menuBox, fieldBox] = await Promise.all([heading.boundingBox(), menu.boundingBox(), field.boundingBox()]);
  expect(titleBox!.width).toBeGreaterThan(100);
  expect(menuBox!.y).toBeGreaterThanOrEqual(titleBox!.y + titleBox!.height);
  expect(fieldBox!.x + fieldBox!.width).toBeLessThanOrEqual(320);

  await context.setOffline(true);
  try {
    await expect(messageText(page, "Сообщение уже в истории")).toBeVisible();
    await page.getByTitle("Назад к чатам").click();
    await expect(chatRow(page, title)).toBeVisible();
    await expect(page.getByText("Ожидание сети…")).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await expect(chatRow(page, title)).toBeVisible();
});

test("быстрая прокрутка списка: строки сохраняют высоту и не перекрывают соседей", async ({ newUser, openAs }) => {
  const alice = await newUser("Алиса");
  const boris = await newUser("Борис");
  for (let i = 0; i < 12; i++) await createGroup(alice, [boris], { title: `Список ${i + 1}` });
  const { page } = await openAs(alice.api, "/");
  await page.setViewportSize({ width: 360, height: 640 });
  const list = page.getByRole("list", { name: "Список чатов" });
  const slots = list.locator("[data-row-key]");
  await expect(slots.first()).toBeVisible();
  await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect.poll(() => slots.evaluateAll((elements) => {
    const boxes = elements.map((element) => element.getBoundingClientRect());
    return boxes.length >= 2 && boxes.every((box, i) => i === 0 || boxes[i - 1]!.bottom <= box.top + 0.1);
  })).toBe(true);
});
