import { mkdir } from "node:fs/promises";

import { test, expect } from "./support/fixtures";

const sizes = [
  { name: "mobile-360", width: 360, height: 800 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "desktop-1280", width: 1280, height: 800 },
];

test.describe("social visual smoke", () => {
  for (const size of sizes) {
    test(`основные Instagram-экраны ${size.name}`, async ({ newUser, openAs }, testInfo) => {
      const user = await newUser("Визуальная проверка");
      const session = await openAs(user.api, "/feed");
      await session.page.setViewportSize({ width: size.width, height: size.height });
      await mkdir("../../artifacts/screenshots", { recursive: true });
      const save = (name: string) => session.page.screenshot({ path: `../../artifacts/screenshots/${size.name}-${name}.png`, fullPage: false });

      await expect(session.page.getByRole("heading", { name: "Лента", exact: true })).toBeVisible();
      await expect(session.page.getByRole("status", { name: "Shalter" })).toHaveCount(0);
      await expect(session.page.locator("#boot-splash")).toHaveCount(0);
      await save("feed");
      if (size.width > 720) {
        await session.page.getByRole("button", { name: "Развернуть меню" }).click();
        await expect(session.page.getByRole("button", { name: "Свернуть меню" })).toBeVisible();
        await save("expanded-menu");
        await session.page.getByRole("button", { name: "Свернуть меню" }).click();
      }
      await session.page.getByRole("button", { name: "Аккаунты" }).click();
      await expect(session.page.getByRole("menu", { name: "Меню" })).toBeVisible();
      await save("menu");
      await session.page.keyboard.press("Escape");
      for (const [path, heading, name] of [["/explore", "Explore", "explore"], ["/reels", "Reels", "reels"]] as const) {
        await session.page.goto(path);
        await expect(session.page.getByRole("heading", { name: heading })).toBeVisible();
        await save(name);
      }
      await session.page.goto(`/social-profile/${user.id}`);
      await expect(session.page.getByRole("heading", { name: "Профиль" })).toBeVisible();
      await save("profile");
      await session.context.close();
      testInfo.attach("viewport", { body: `${size.width}x${size.height}`, contentType: "text/plain" });
    });
  }
});
