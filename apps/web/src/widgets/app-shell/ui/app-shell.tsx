import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router";

import { MainMenuHost, openMainMenu } from "@/features/accounts";
import { CallDock, IncomingCall } from "@/features/call";
import { LiveHost } from "@/features/live";
import { openPwaInstallDialog, PwaInstallDialog } from "@/features/pwa-install";
import { UploadTasksHost } from "@/features/send-message";
import { StoryViewerHost } from "@/features/stories";

import { useGameWindows } from "@/entities/game";
import { useGiftShopRequest } from "@/entities/gift";
import type { SelfUser } from "@/entities/session";
import { usePurchaseWindows } from "@/entities/stars";
import { getAvatarImage } from "@/entities/user";

import { useAppUpdate } from "@/shared/lib/app-update";
import { isLowEndDevice } from "@/shared/lib/device-profile";
import { Avatar, Icon, type IconName, NowPlayingBar } from "@/shared/ui";

import styles from "./app-shell.module.css";

// Эти overlay-экраны не должны попадать в первый чанк: они открываются только
// по действию пользователя. Сама оболочка чатов и входящий звонок остаются
// синхронными, поэтому уведомления не ждут загрузки ленивых разделов.
const loadDownloads = () => import("@/features/downloads");
const loadGames = () => import("@/features/games");
const loadGiftShop = () => import("@/features/gifts");
const loadPurchase = () => import("@/features/purchase");
const DownloadsDialog = lazy(() => loadDownloads().then((m) => ({ default: m.DownloadsDialog })));
const GamesHost = lazy(() => loadGames().then((m) => ({ default: m.GamesHost })));
const GiftShopHost = lazy(() => loadGiftShop().then((m) => ({ default: m.GiftShopHost })));
const PurchaseHost = lazy(() => loadPurchase().then((m) => ({ default: m.PurchaseHost })));

type Props = {
  user: SelfUser;
  /** Слева: список чатов или боковой раздел (на компьютере). */
  sidebar: ReactNode;
  /** Боковой раздел на компьютере (настройки, контакты…) — поверх списка чатов. */
  side?: ReactNode;
  /** Справа: чат и остальные экраны. */
  main: ReactNode;
  /** На телефоне виден экран справа, а не список. */
  mainOpen: boolean;
};

/** Поле, у которого открывается экранная клавиатура. */
function isEditable(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly;
  if (el instanceof HTMLInputElement) return !el.readOnly && !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(el.type);
  return el.isContentEditable;
}

/**
 * Клавиатура на телефоне: пока в фокусе поле ввода, оболочка закреплена ровно на видимой части
 * окна (visualViewport): высота — в --vvh, сдвиг сверху — в --vvt. iOS Safari не ужимает страницу
 * под клавиатуру, а сдвигает видимую область и двигает её за курсором при наборе; раньше мы
 * в ответ прокручивали страницу обратно (scrollTo), iOS — снова к курсору, и экран дёргался на
 * каждом символе, а поле ввода уезжало под клавиатуру. Теперь страницу не трогаем, а оболочка
 * едет вместе с видимой областью. На Android окно ужимается само, там --vvt = 0.
 * Класс снимаем не сразу: переход фокуса между полями и кнопками панели не перестраивает оболочку.
 */
function useKeyboardViewport() {
  useEffect(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    // На Android Capacitor WebView окно уже получает adjustResize. Повторное
    // position:fixed + visualViewport resize здесь даёт двойное изменение высоты:
    // при каждом символе поле наезжает вверх, затем возвращается вниз. Android
    // оставляем нативному resize, а visualViewport используем для iOS/PWA.
    const capacitor = (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    const androidNative = /Android/i.test(navigator.userAgent) && !!capacitor?.isNativePlatform?.();
    if (androidNative) return;
    let frame = 0;
    let blurTimer: ReturnType<typeof setTimeout> | undefined;
    let lastHeight = "";
    let lastTop = "";
    const apply = () => {
      frame = 0;
      if (!vv) return;
      const height = `${Math.round(vv.height)}px`;
      // Не двигаем оболочку вслед за caret/автопрокруткой iOS: offsetTop меняется
      // во время набора и из-за этого поле прыгало между верхом и низом экрана.
      const top = "0px";
      if (height !== lastHeight) {
        lastHeight = height;
        root.style.setProperty("--vvh", height);
      }
      if (top !== lastTop) {
        lastTop = top;
        root.style.setProperty("--vvt", top);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const open = () => {
      if (root.classList.contains("keyboard-open")) return;
      apply();
      root.classList.add("keyboard-open");
      vv?.addEventListener("resize", schedule);
    };
    const close = () => {
      if (!root.classList.contains("keyboard-open")) return;
      root.classList.remove("keyboard-open");
      vv?.removeEventListener("resize", schedule);
      root.style.removeProperty("--vvh");
      root.style.removeProperty("--vvt");
      lastHeight = "";
      lastTop = "";
      // Не сбрасываем scroll страницы: оболочка сама ограничена viewport,
      // а принудительный scrollTo(0, 0) уводил пользователя в начало длинных экранов.
    };
    const onFocus = (e: FocusEvent) => {
      clearTimeout(blurTimer);
      if (isEditable(e.target)) open();
    };
    const onBlur = () => {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (!isEditable(document.activeElement)) close();
      }, 150);
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onBlur);
      clearTimeout(blurTimer);
      cancelAnimationFrame(frame);
      close();
    };
  }, []);
}

function OverlayLoading({ label = "Открываем окно…" }: { label?: string }) {
  return (
    <div className={styles.updateOverlay} role="status" aria-live="polite" aria-busy="true">
      <div className={styles.updateCard}>
        <span className={styles.updateSpinner} aria-hidden="true" />
        <strong>{label}</strong>
      </div>
    </div>
  );
}

const LINKS: { to: string; icon: IconName; label: string; active: (path: string) => boolean }[] = [
  { to: "/", icon: "Send", label: "Чаты", active: (p) => p === "/" || p.startsWith("/chat") },
  { to: "/contacts", icon: "Users", label: "Контакты", active: (p) => p === "/contacts" },
  { to: "/calls", icon: "Phone", label: "Звонки", active: (p) => p === "/calls" },
  { to: "/archive", icon: "Archive", label: "Архив", active: (p) => p === "/archive" },
];

/**
 * Оболочка как в public/js/app.js: «список | экран», снизу — панель навигации (аккаунт, Чаты,
 * Контакты, Звонки, Архив, Настройки). Остаётся смонтированной при переходах.
 */
export function AppShell({ user, sidebar, side, main, mainOpen }: Props) {
  const { pathname } = useLocation();
  const gameWindows = useGameWindows();
  const giftShopRequest = useGiftShopRequest();
  const purchaseWindows = usePurchaseWindows();
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [optionalHostsReady, setOptionalHostsReady] = useState(false);
  const appUpdate = useAppUpdate();
  const linkClass = (active: boolean) => (active ? `${styles.railButton} ${styles.railActive}` : styles.railButton);

  useKeyboardViewport();

  // Show the chat shell first, then warm optional hosts one chunk at a time.
  // Parallel imports used to compete for bandwidth and parse time on mobile devices.
  useEffect(() => {
    let cancelled = false;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const slowNetwork = connection?.saveData === true || /^(slow-2g|2g|3g)$/.test(connection?.effectiveType ?? "");
    // Keep optional feature bundles off the startup critical path, but still
    // initialize their hosts eventually so feature events are handled.
    const constrainedDevice = isLowEndDevice() || window.matchMedia("(pointer: coarse)").matches;
    const preloadTimeout = slowNetwork ? 60_000 : constrainedDevice ? 30_000 : 8_000;

    const warmOptionalUi = async () => {
      for (const load of [loadGiftShop, loadGames, loadPurchase, loadDownloads]) {
        if (cancelled) return;
        try {
          await load();
        } catch {
          // A failed prefetch is retried naturally when the user opens that feature.
        }
      }
      if (!cancelled) setOptionalHostsReady(true);
    };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }).requestIdleCallback;
    let idleId: number | undefined;
    let fallbackId: number | undefined;
    const warmWhenVisible = () => {
      if (cancelled) return;
      if (document.visibilityState !== "visible") {
        document.addEventListener("visibilitychange", warmWhenVisible, { once: true });
        return;
      }
      document.removeEventListener("visibilitychange", warmWhenVisible);
      if (idle) idleId = idle(() => void warmOptionalUi(), { timeout: 15_000 });
      else void warmOptionalUi();
    };
    if (constrainedDevice) {
      // On iPhone/iPad, requestIdleCallback may fire almost immediately after
      // first paint. Delay optional bundle parsing until the core UI has had
      // time to settle, then let the browser choose an idle frame if available.
      fallbackId = window.setTimeout(warmWhenVisible, preloadTimeout);
    } else if (idle) {
      idleId = idle(() => void warmOptionalUi(), { timeout: preloadTimeout });
    } else {
      fallbackId = window.setTimeout(() => void warmOptionalUi(), preloadTimeout);
    }
    return () => {
      cancelled = true;
      if (idleId !== undefined) window.cancelIdleCallback(idleId);
      if (fallbackId !== undefined) window.clearTimeout(fallbackId);
      document.removeEventListener("visibilitychange", warmWhenVisible);
    };
  }, []);

  // При переходе между чатами textarea размонтируется, но iOS иногда оставляет
  // системную клавиатуру открытой ещё на один экран. Снимаем фокус явно.
  useEffect(() => {
    const active = document.activeElement;
    if (isEditable(active)) (active as HTMLElement).blur();
  }, [pathname]);

  return (
    <div className={mainOpen ? `${styles.shell} ${styles.mainOpen}` : styles.shell}>
      <div className={styles.holidayDecor} aria-hidden="true">
        <span className={styles.holidayStar}>✦</span>
        <span className={styles.holidaySnow}>❄</span>
        <span className={styles.holidayConfetti}>✧</span>
        <span className={styles.holidaySnowSecond}>❄</span>
        <span className={styles.holidayTree}>🎄</span>
        <span className={styles.holidayGift}>🎁</span>
        <span className={styles.holidaySnowThird}>❅</span>
        <span className={styles.holidayLights} />
        <span className={styles.holidayFlake}>❄</span>
        <span className={styles.holidayFlake}>✧</span>
        <span className={styles.holidayFlake}>❅</span>
        <span className={styles.holidayOrnament}>🔔</span>
        <span className={styles.holidayOrnament}>⭐</span>
        <span className={styles.holidayOrnament}>🧦</span>
      </div>
      {/* «Сейчас играет» — над всем приложением, как в ВК и Telegram: звук не прерывается при переходах. */}
      <div className={styles.media}>
        <NowPlayingBar />
      </div>
      <aside className={styles.sidebar}>
        {sidebar}
        {side ? <div className={styles.side}>{side}</div> : null}
      </aside>
      <main className={styles.main}>{main}</main>
      <nav className={styles.rail} aria-label="Навигация">
        <button
          type="button"
          className={styles.account}
          title="Аккаунты"
          aria-label="Аккаунты"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            openMainMenu({ x: r.left, y: r.top });
          }}
        >
          <Avatar name={user.name || user.phone || "?"} color={user.avatarColor} image={getAvatarImage(user)} emoji={user.avatarEmoji} size={34} online eager />
        </button>
        {LINKS.map((l) => (
          <NavLink key={l.to} to={l.to} className={linkClass(l.active(pathname))} title={l.label} aria-label={l.label}>
            <Icon name={l.icon} size={24} />
            <span className={styles.railLabel}>
              {l.label}
              {l.label === "Чаты" && user.isPremium ? <Icon name="Star" size={12} className={styles.premiumChatStar} aria-hidden="true" /> : null}
            </span>
          </NavLink>
        ))}
        <span className={styles.spacer} />
        <NavLink to="/settings" className={linkClass(pathname.startsWith("/settings"))} title="Настройки" aria-label="Настройки">
          <Icon name="Settings" size={24} />
          <span className={styles.railLabel}>Настройки</span>
        </NavLink>
      </nav>
      {/* Главное меню: аватар здесь и «Меню» в шапке списка; extra — разделы со своим окном. */}
      <MainMenuHost me={user} extra={[
          { icon: "Smile", label: "Игры", onClick: () => void import("@/entities/game").then(({ openGamesCatalog }) => openGamesCatalog()) },
          { icon: "Download", label: "Загрузки", onClick: () => setDownloadsOpen(true) },
          { icon: "Download", label: "Установить Shalter", onClick: openPwaInstallDialog },
        ]} />
      <Suspense fallback={<OverlayLoading label="Открываем загрузки…" />}>
        {downloadsOpen ? <DownloadsDialog onClose={() => setDownloadsOpen(false)} /> : null}
      </Suspense>
      <PwaInstallDialog />
      <UploadTasksHost visible={!mainOpen} />
      {/* Звонок живёт вне экранов: звук собеседника, пузырь свёрнутого звонка, входящий. */}
      <CallDock />
      <IncomingCall me={user} />
      {appUpdate.updating ? (
        <div className={styles.updateOverlay} role="status" aria-live="polite" aria-busy="true">
          <div className={styles.updateCard}>
            <span className={styles.updateSpinner} aria-hidden="true" />
            <strong>Обновляется</strong>
            <span>Пожалуйста, подождите. Приложение скоро перезапустится.</span>
          </div>
        </div>
      ) : null}
      {/* Эфир и истории слушают события сразу; тяжёлые окна подключаются после первого кадра. */}
      <LiveHost me={user} />
      <StoryViewerHost me={user} />
      {optionalHostsReady || purchaseWindows.stars || purchaseWindows.donation ? (
        <Suspense fallback={null}>
          <PurchaseHost />
        </Suspense>
      ) : null}
      {optionalHostsReady || giftShopRequest ? (
        <Suspense fallback={null}>
          <GiftShopHost />
        </Suspense>
      ) : null}
      {optionalHostsReady || gameWindows.catalog || gameWindows.game || gameWindows.scores ? (
        <Suspense fallback={null}>
          <GamesHost />
        </Suspense>
      ) : null}
    </div>
  );
}
