import { type ReactNode, Suspense, useEffect, useState } from "react";
import { Route, Routes, useLocation } from "react-router";

import { HomeView } from "@/views/home";
import { QrScanView } from "@/views/qr-scan";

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

// Экраны — отдельными чанками (как import() в public/js/app.js): оболочка и список чатов
// появляются раньше, а основные разделы прогреваются сразу после первого кадра.
const loadChat = () => import("@/views/chat");
const preloadCommonRoutes = () => [
  loadChat,
  () => import("@/views/calls"),
  () => import("@/views/contacts"),
  () => import("@/views/archive"),
  () => import("@/views/settings"),
];
const ChatView = lazyLoadedView(() => loadChat().then((m) => m.ChatView));
const CallView = lazyLoadedView(() => import("@/views/call").then((m) => m.CallView));
const CallJoinView = lazyLoadedView(() => import("@/views/call").then((m) => m.CallJoinView));
const FeedView = lazyLoadedView(() => import("@/views/feed").then((m) => m.FeedView));
const ReelsView = lazyLoadedView(() => import("@/views/reels").then((m) => m.ReelsView));
const NotificationsView = lazyLoadedView(() => import("@/views/notifications").then((m) => m.NotificationsView));
const ExploreView = lazyLoadedView(() => import("@/views/explore").then((m) => m.ExploreView));
const SocialProfileView = lazyLoadedView(() => import("@/views/social-profile").then((m) => m.SocialProfileView));
const CallsView = lazyLoadedView(() => import("@/views/calls").then((m) => m.CallsView));
const UsernameView = lazyLoadedView(() => import("@/views/username").then((m) => m.UsernameView));
const JoinView = lazyLoadedView(() => import("@/views/join").then((m) => m.JoinView));
const SettingsView = lazyLoadedView(() => import("@/views/settings").then((m) => m.SettingsView));
const ContactsView = lazyLoadedView(() => import("@/views/contacts").then((m) => m.ContactsView));
const ArchiveView = lazyLoadedView(() => import("@/views/archive").then((m) => m.ArchiveView));
const NearbyView = lazyLoadedView(() => import("@/views/nearby").then((m) => m.NearbyView));
const DiscoverChannelsView = lazyLoadedView(() => import("@/views/discover-channels").then((m) => m.DiscoverChannelsView));
const CommunityView = lazyLoadedView(() => import("@/views/community").then((m) => m.CommunityView));
const FolderInviteView = lazyLoadedView(() => import("@/views/folder-invite").then((m) => m.FolderInviteView));

// Пока чанк экрана грузится, занимаем всю отведённую ему область. Пустой fallback на
// /settings оставлял под ним список и домашний экран с «Выберите чат».
const RouteLoader = () => (
  <div className={styles.routeLoader} role="status" aria-label="Загрузка">
    <span />
    <div className={styles.routeSkeleton} aria-hidden="true">
      <i /><i /><i />
    </div>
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

const mainRoutes = (user: SelfUser) => [
  <Route key="home" index element={<HomeView />} />,
  <Route key="feed" path="feed" element={lazyView(<FeedView me={user} />)} />,
  <Route key="reels" path="reels" element={lazyView(<ReelsView />)} />,
  <Route key="notifications" path="notifications" element={lazyView(<NotificationsView />)} />,
  <Route key="explore" path="explore" element={lazyView(<ExploreView />)} />,
  <Route key="social-profile" path="social-profile/:userId" element={lazyView(<SocialProfileView />)} />,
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
  // QR-сканер открывается сразу, без общего серого экрана ожидания чанка.
  <Route key="qr-scan" path="qr-scan" element={<QrScanView />} />,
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
  // Экран чата — заранее, в простое: первый открытый чат не ждёт загрузки кода.
  useEffect(() => {
    const timers: number[] = [];
    const prefetch = () => {
      const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
      // На 2G/3G и при Save-Data не конкурируем с текущими чатами за канал.
      if (connection?.saveData || connection?.effectiveType === "slow-2g" || connection?.effectiveType === "2g" || connection?.effectiveType === "3g") return;
      // На слабом устройстве заранее готовим только код чата. Так первый чат
      // открывается без пустого экрана, но четыре тяжёлых раздела не грузятся
      // одновременно и не отнимают кадры у текущего списка.
      const loaders = isLowEndDevice() ? [loadChat] : preloadCommonRoutes();
      loaders.forEach((load, index) => {
        timers.push(window.setTimeout(() => void load().catch(() => {}), index * 40));
      });
    };
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(prefetch, { timeout: 500 });
      return () => {
        window.cancelIdleCallback(id);
        timers.forEach((timer) => window.clearTimeout(timer));
      };
    }
    const t = setTimeout(prefetch, 120);
    return () => {
      clearTimeout(t);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);
  const side = desktop && isSidePath(location.pathname);
  const socialMode = /^\/(feed|reels|explore|notifications|social-profile)(\/|$)/.test(location.pathname);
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
        socialMode={socialMode}
        side={side ? <Routes>{sideRoutes()}</Routes> : null}
        main={<Routes location={side ? shownMain : location}>{mainRoutes(user)}</Routes>}
      />
      {/* Профиль человека — панель поверх всего, открывается откуда угодно (openUserProfile). */}
      <UserProfileHost />
      <ShareInboxHost />
    </ActualPathProvider>
  );
}
