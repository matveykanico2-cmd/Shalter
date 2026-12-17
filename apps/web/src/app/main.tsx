import "./styles/index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { markDeviceProfile } from "@/shared/lib/device-profile";
import { installEmojiCopy } from "@/shared/lib/emoji-images";
import { ensurePushSubscribed } from "@/shared/lib/push";
import { capturePwaInstallPrompt } from "@/shared/lib/pwa-install";

import { App } from "./app";

// Сезонный декор включается только в новогодний период и не меняет выбранную тему.
const seasonNow = new Date();
const seasonMonth = seasonNow.getMonth();
const seasonDay = seasonNow.getDate();
if ((seasonMonth === 11 && seasonDay >= 15) || (seasonMonth === 0 && seasonDay <= 10)) {
  document.documentElement.setAttribute("data-winter-season", "");
}

const root = document.getElementById("root");
if (!root) throw new Error("Нет корневого узла #root");

installEmojiCopy();
capturePwaInstallPrompt();
markDeviceProfile();

// Фоновая доставка должна быть готова до полной загрузки оболочки. Разрешение
// здесь не запрашиваем: подписываемся только если пользователь уже разрешил
// уведомления, а обычный запрос остаётся в окне разрешений.
if ("serviceWorker" in navigator && !(window as Window & { Capacitor?: unknown }).Capacitor) {
  // Не брать старый sw.js из HTTP-кэша: именно Service Worker доставляет push,
  // когда вкладка и приложение закрыты.
  void navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then(() => ensurePushSubscribed().catch(() => {})).catch(() => {});
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
);
