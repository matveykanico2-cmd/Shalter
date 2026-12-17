import { type ReactNode, Suspense, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";

import { HomeView } from "@/views/home";

import { AppShell } from "@/widgets/app-shell";
import { ChatList } from "@/widgets/chat-list";
import { UserProfileHost } from "@/widgets/user-profile";

import { ActualPathProvider } from "@/features/call";
import { usePhoneBookSync } from "@/features/manage-contacts";
import { ShareInboxHost, ShareRoute } from "@/features/share-inbox";

import type { SelfUser } from "@/entities/session";

import { isLowEndDevice } from "@/shared/lib/device-profile";
import { lazyView as lazyLoadedView } from "@/shared/lib/lazy-view";
import { DESKTOP_QUERY, isSidePath, setMainPath } from "@/shared/lib/side-panel";
import { useMediaQuery } from "@/shared/lib/use-media-query";

import styles from "./app-routes.module.css";
import { AtUsername } from "./at-username";

// Экраны загружаются отдельными чанками; остальные разделы подгружаются только при открытии.
const QrScanView = lazyLoadedView(() => import("@/views/qr-scan").then((m) => m.QrScanView));
const loadChat = () => import("@/views/chat");
const loadCalls = () => import("@/views/calls");
const loadSettings = () => import("@/views/settings");
const loadContacts = () => import("@/views/contacts");
const loadArchive = () => import("@/views/archive");
const ChatView = lazyLoadedView(() => loadChat().then((m) => m.ChatView));
const CallView = lazyLoadedView(() => import("@/views/call").then((m) => m.CallView));
const CallJoinView = lazyLoadedView(() => import("@/views/call").then((m) => m.CallJoinView));
const CallsView = lazyLoadedView(() => loadCalls().then((m) => m.CallsView));
const UsernameView = lazyLoadedView(() => import("@/views/username").then((m) => m.UsernameView));
const JoinView = lazyLoadedView(() => import("@/views/join").then((m) => m.JoinView));
const SettingsView = lazyLoadedView(() => loadSettings().then((m) => m.SettingsView));
const ContactsView = lazyLoadedView(() => loadContacts().then((m) => m.ContactsView));
const ArchiveView = lazyLoadedView(() => loadArchive().then((m) => m.ArchiveView));
const NearbyView = lazyLoadedView(() => import("@/views/nearby").then((m) => m.NearbyView));
const DiscoverChannelsView = lazyLoadedView(() => import("@/views/discover-channels").then((m) => m.DiscoverChannelsView));
const CommunityView = lazyLoadedView(() => import("@/views/community").then((m) => m.CommunityView));
const FolderInviteView = lazyLoadedView(() => import("@/views/folder-invite").then((m) => m.FolderInviteView));

// Пока чанк экрана грузится, занимаем всю отведённую ему область. Пустой fallback на
// /settings оставлял под ним список и домашний экран с «Выберите чат».
const RouteLoader = () => (
  <div className={styles.routeLoader} role="status" aria-label="Загрузка раздела">
    <span className={styles.routeProgress} aria-hidden="true" />
    <div className={styles.routeLoadingLabel}>Открываем раздел…</div>
  </div>
);
const lazyView = (node: ReactNode) => <Suspense fallback={<RouteLoader />}>{node}</Suspense>;

/** Боковые разделы: на компьютере — в колонке списка чатов, на телефоне — во весь экран. */
const sideRoutes = () => [
  <Route key="contacts" path="contacts" element={lazyView(<ContactsView />)} />,
  <Route key="calls" path="calls" element={lazyView(<CallsView />)} />,
  <Route key="archive" path="archive" element={lazyView(<ArchiveView />)} />,
  <Route key="settings" path="settings" element={lazyView(<SettingsView />)} />,
  <Route key="settings-section" path="settings/:section" element={lazyView(<SettingsView />)} />,
];

const mainRoutes = () => [
  <Route key="home" index element={<HomeView />} />,
  <Route key="feed" path="feed" element={<Navigate to="/" replace />} />,
  <Route key="chat" path="chat/:chatId" element={lazyView(<ChatView />)} />,
  <Route key="call" path="call/:callId" element={lazyView(<CallView />)} />,
  <Route key="call-join" path="call-join/:token" element={lazyView(<CallJoinView />)} />,
  // Ссылки как t.me/имя: /u/имя и /@имя.
  <Route key="u" path="u/:username" element={lazyView(<UsernameView />)} />,
  <Route key="join" path="join/:code" element={lazyView(<JoinView />)} />,
  <Route key="nearby" path="nearby" element={lazyView(<NearbyView />)} />,
  <Route key="discover-channels" path="discover-channels" element={lazyView(<DiscoverChannelsView />)} />,
  <Route key="community" path="community/:id" element={lazyView(<CommunityView />)} />,
  <Route key="folder" path="folder/:code" element={lazyView(<FolderInviteView />)} />,
  <Route key="qr-scan" path="qr-scan" element={lazyView(<QrScanView />)} />,
  // Системное «Поделиться»: окно поверх и сразу к чатам.
  <Route key="share" path="share/:token" element={<ShareRoute />} />,
  ...sideRoutes(),
  <Route key="at" path=":username" element={<AtUsername />} />,
  <Route key="rest" path="*" element={<HomeView />} />,
];

/** Оболочка и экраны внутри неё: справа — чат и прочее, слева — список чатов или боковой раздел. */
export function AppRoutes({ user }: { user: SelfUser }) {
  const location = useLocation();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  // Warm route chunks only during idle time. On constrained devices we keep
  // the initial transfer to the chat screen; on capable devices chunks are
  // loaded one at a time so they do not compete with rendering or media traffic.
  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const slowNetwork = connection?.saveData === true || /^(slow-2g|2g|3g)$/.test(connection?.effectiveType ?? "");
    if (slowNetwork) return;

    const constrainedDevice = isLowEndDevice();
    // Do not download every screen during startup. The active route loads its own
    // chunk on demand; only warm the chat screen after the first paint.
    const queue = constrainedDevice ? [] : [loadChat];
    let index = 0;
    let cancelled = false;
    let idleId: number | undefined;
    let timerId: number | undefined;
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

    const scheduleNext = () => {
      if (cancelled || index >= queue.length) return;
      const requestIdle = idleWindow.requestIdleCallback;
      if (typeof requestIdle === "function") {
        idleId = requestIdle.call(idleWindow, runNext, { timeout: 1_500 });
      } else {
        timerId = window.setTimeout(runNext, 700);
      }
    };
    const runNext = () => {
      if (cancelled || index >= queue.length) return;
      const load = queue[index++];
      if (!load) return;
      void load().catch(() => null).finally(scheduleNext);
    };

    // Let the first screen paint before scheduling any optional route code.
    timerId = window.setTimeout(scheduleNext, 1_800);
    return () => {
      cancelled = true;
      const cancelIdle = idleWindow.cancelIdleCallback;
      if (idleId !== undefined && typeof cancelIdle === "function") {
        cancelIdle.call(idleWindow, idleId);
      }
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, []);
  const side = desktop && isSidePath(location.pathname);
  // Пока слева открыт боковой раздел, справа остаётся прежний экран.
  const [mainLocation, setMainLocation] = useState(location);
  useEffect(() => {
    // Сохраняем экран справа во время боковой панели и синхронизируем его после выхода.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!side && mainLocation !== location) setMainLocation(location);
  }, [location, mainLocation, side]);
  const shownMain = side && isSidePath(mainLocation.pathname) ? { ...mainLocation, pathname: "/" } : mainLocation;
  useEffect(() => setMainPath(shownMain.pathname + shownMain.search), [shownMain.pathname, shownMain.search]);
  // Нативное приложение тихо подтягивает новых людей из телефонной книги.
  usePhoneBookSync();

  return (
    <ActualPathProvider pathname={location.pathname}>
      <AppShell
        user={user}
        mainOpen={!side && location.pathname !== "/"}
        sidebar={<ChatList meId={user.id} />}
        side={side ? <Routes>{sideRoutes()}</Routes> : null}
        main={<Routes location={side ? shownMain : location}>{mainRoutes()}</Routes>}
      />
      {/* Профиль человека — панель поверх всего, открывается откуда угодно (openUserProfile). */}
      <UserProfileHost />
      <ShareInboxHost />
    </ActualPathProvider>
  );
}
