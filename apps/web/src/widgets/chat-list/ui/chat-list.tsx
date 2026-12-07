import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { type DragEvent, type HTMLAttributes, lazy, type ReactNode, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useMatch, useNavigate } from "react-router";

import { openMainMenu } from "@/features/accounts";
import { ChatRowMenu, useChatListActions } from "@/features/chat-actions";
import { chatAdsQueries, ChatListSponsoredAd, type ServedAd } from "@/features/chat-ads";
import { CreateCommunityDialog } from "@/features/community-editor";
import { NewChatButton } from "@/features/create-chat";
import { SearchBox, SearchResults } from "@/features/global-search";
import { NewBotFlow } from "@/features/my-bots";
import { StoriesBar } from "@/features/stories";

import { type ChatFolder, ChatRow, type ChatSummary, chatTitle, hasUnread, sortChats, useChatFolders, useChats } from "@/entities/chat";
import { communityActivity, communityQueries, type JoinedCommunity, memberChatsOf, setCommunityPanel, useCommunityPanel, useOpenCommunity } from "@/entities/community";
import { useSession } from "@/entities/session";

import { http, useWsEvent, type WsEvents } from "@/shared/api";
import { applyUpdate, useAppUpdate } from "@/shared/lib/app-update";
import { CHAT_TAB_EVENT } from "@/shared/lib/chat-tab-event";
import { errorText } from "@/shared/lib/error-text";
import { useTimeFormat } from "@/shared/lib/time-format";
import { Icon, Menu, toast } from "@/shared/ui";

import { chatsInTab, emptyTextFor, tabsFor } from "../lib/tabs";
import { useChatListSync } from "../model/use-chat-list-sync";
import { useConnectionTitle } from "../model/use-connection-title";
import { useUnreadOnly } from "../model/use-unread-only";

import styles from "./chat-list.module.css";
import { CommunityPanel, CommunityRow } from "./community-panel";

/** Высота строки чата (аватар 54 + отступы 7 + 7); точную меряет виртуализатор. */
const ROW_HEIGHT = 68;

// Загрузки открываются только по кнопке и не должны утяжелять первый чанк списка чатов.
const DownloadsDialog = lazy(() => import("@/features/downloads").then((m) => ({ default: m.DownloadsDialog })));

const NO_FOLDERS: ChatFolder[] = [];

type Row = { kind: "archive"; chats: ChatSummary[] } | { kind: "chat"; chat: ChatSummary } | { kind: "community"; community: JoinedCommunity } | { kind: "ad"; ad: ServedAd };

const NO_COMMUNITIES: JoinedCommunity[] = [];

function rowKey(row: Row): string {
  return row.kind === "chat" ? row.chat.id : row.kind === "community" ? `community:${row.community.id}` : row.kind === "ad" ? `ad:${row.ad.id}` : "archive";
}

/**
 * tweb-style glide for rows that keep their identity while the list is resorted.
 * The slot gets its final position immediately; WAAPI only animates the visual
 * delta, so layout and scroll anchoring stay synchronous and cheap.
 */
function GlideRow({
  top,
  rowKey: key,
  animate,
  index,
  className,
  measure,
  children,
  slotProps,
}: {
  top: number;
  rowKey: string;
  animate: boolean;
  index: number;
  className: string;
  measure?: (node: HTMLElement | null) => void;
  children: ReactNode;
  slotProps?: HTMLAttributes<HTMLDivElement>;
}) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const previous = useRef<{ key: string; top: number } | null>(null);

  useLayoutEffect(() => {
    const node = nodeRef.current;
    const old = previous.current;
    previous.current = { key, top };
    if (!node || !old || old.key !== key || old.top === top || !animate || typeof node.animate !== "function") return;
    const animation = node.animate(
      [{ transform: `translateY(${old.top - top}px)` }, { transform: "translateY(0)" }],
      { duration: 120, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
    animation.finished.catch(() => {});
    return () => animation.cancel();
  }, [animate, key, top]);

  return (
    <div
      {...slotProps}
      ref={(node) => {
        nodeRef.current = node;
        measure?.(node);
      }}
      className={className}
      data-index={index}
      data-row-key={key}
      style={{ transform: `translateY(${top}px)` }}
    >
      {children}
    </div>
  );
}

/** Список чатов в оболочке: вкладки, архив, «только непрочитанные». Живёт событиями сокета. */
export function ChatList({ meId }: { meId: string }) {
  useChatListSync(meId);
  const chatsQuery = useChats();
  // Сменили 12/24 часа — строки перерисуются с новым временем.
  useTimeFormat();
  const folders = useChatFolders().data ?? NO_FOLDERS;
  const chats = chatsQuery.data;
  const connection = useConnectionTitle();
  const currentId = useMatch("/chat/:chatId")?.params.chatId;
  const navigate = useNavigate();

  const [tab, setTab] = useState("all");
  const [showArchive, setShowArchive] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [unreadOnly, toggleUnreadOnly] = useUnreadOnly();
  const me = useSession().data?.user;
  const listAd = useQuery(chatAdsQueries.list()).data?.ad ?? null;
  const listActions = useChatListActions();
  const [rowMenu, setRowMenu] = useState<{ chat: ChatSummary; at: { x: number; y: number } } | null>(null);
  const [tabMenu, setTabMenu] = useState<{ tabId: string; at: { x: number; y: number } } | null>(null);
  const appUpdate = useAppUpdate();
  // Закреплённые перетаскиваются мышью (makePinnedDraggable): кого тянем и куда встанет.
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  // Поиск: запрос уходит, когда набор затих на 150 мс (как в chatList.js).
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const loginAlertKey = `shalter:new-device:${meId}`;
  const [newDevice, setNewDevice] = useState<WsEvents["session:new-device"] | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(loginAlertKey) || "null") as WsEvents["session:new-device"] | null;
    } catch {
      return null;
    }
  });
  useWsEvent("session:new-device", (event) => {
    localStorage.setItem(loginAlertKey, JSON.stringify(event));
    setNewDevice(event);
  });
  const dismissNewDevice = () => {
    localStorage.removeItem(loginAlertKey);
    setNewDevice(null);
  };
  const rejectNewDevice = async () => {
    if (!newDevice) return;
    try {
      await http.delete(`/api/sessions/${encodeURIComponent(newDevice.sessionId)}`);
      dismissNewDevice();
    } catch (error) {
      toast(errorText(error, "Не удалось завершить чужой сеанс"), { error: true });
    }
  };
  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 150);
    return () => clearTimeout(t);
  }, [search]);
  const clearSearch = () => {
    setSearch("");
    setQuery("");
  };
  const searching = !!search.trim();

  // Сообщества: строки среди чатов и панель вместо списка (communityList.js).
  const client = useQueryClient();
  const communitiesQuery = useQuery(communityQueries.joined());
  const communities = communitiesQuery.data ?? NO_COMMUNITIES;
  const communityChatIds = useMemo(() => new Set(communities.flatMap((community) => [...community.chatIds, community.generalChatId].filter(Boolean))), [communities]);
  const externalChats = useMemo(() => chats?.filter((chat) => !communityChatIds.has(chat.id)), [chats, communityChatIds]);
  useWsEvent("community:updated", ({ communityId }) => {
    void client.invalidateQueries({ queryKey: communityQueries.detail(communityId).queryKey });
    void client.invalidateQueries({ queryKey: communityQueries.joined().queryKey });
  });
  const panelId = useCommunityPanel();
  const panelCommunity = communities.find((c) => c.id === panelId) ?? null;
  // Чат из сообщества — значок на аватаре строки открывает панель сообщества.
  const communityBadge = (chatId: string) => {
    const cm = communities.find((c) => c.chatIds.includes(chatId));
    return cm ? { title: cm.title, onOpen: () => setCommunityPanel(cm.id) } : null;
  };
  const openCommunity = useOpenCommunity();
  const [creatingCommunity, setCreatingCommunity] = useState(false);
  const [creatingBot, setCreatingBot] = useState(false);
  // Ушли со списка чатов на другой экран — панель сообщества закрывается (как в chatList.js).
  const { pathname } = useLocation();
  const lastPath = useRef(pathname);
  const returnPosition = useRef<{ key: string | null; top: number; offset: number } | null>(null);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (pathname !== "/" && !pathname.startsWith("/chat/")) setCommunityPanel(null);
  }, [pathname]);

  const tabs = tabsFor(folders);
  // Ctrl/⌘+1…9 из горячих клавиш оболочки — вкладка по номеру.
  useEffect(() => {
    const onTab = (e: Event) => {
      const t = tabs[(e as CustomEvent<number>).detail];
      if (!t) return;
      setShowArchive(false);
      setTab(t.id);
    };
    window.addEventListener(CHAT_TAB_EVENT, onTab);
    return () => window.removeEventListener(CHAT_TAB_EVENT, onTab);
  }, [tabs]);
  // Папку удалили — возвращаемся на «Все».
  const activeTab = tabs.some((t) => t.id === tab) ? tab : "all";

  const rows = useMemo<Row[]>(() => {
    if (!chats || !externalChats) return [];
    if (showArchive) return sortChats(externalChats.filter((c) => c.archived)).map((chat) => ({ kind: "chat", chat }));
    let list = sortChats(chatsInTab(activeTab, externalChats, folders));
    if (unreadOnly) list = list.filter((c) => hasUnread(c) || c.id === currentId);
    const archived = externalChats.filter((c) => c.archived);
    const head: Row[] = activeTab === "all" && archived.length && !unreadOnly ? [{ kind: "archive", chats: sortChats(archived) }] : [];
    // Сообщества — только во вкладке «Все». В «Группы» и «Каналы» не попадают;
    // открываются только по нажатию на само сообщество. В фильтре непрочитанных остаётся
    // одна строка сообщества, если новое есть хотя бы в одном внутреннем чате.
    const shown = activeTab !== "all" ? [] : unreadOnly ? communities.filter((community) => memberChatsOf(community, chats).some(hasUnread)) : communities;
    const notArchived = chats.filter((c) => !c.archived);
    const out: Row[] = [
      ...head,
      ...shown.filter((cm) => cm.pinned).map((community): Row => ({ kind: "community", community })),
      ...list.filter((chat) => chat.pinned).map((chat): Row => ({ kind: "chat", chat })),
    ];
    const queue = shown
      .filter((cm) => !cm.pinned)
      .map((cm) => ({ cm, at: communityActivity(cm, notArchived) }))
      .sort((a, b) => b.at.localeCompare(a.at));
    const flush = (beforeAt: string | null) => {
      while (queue.length && (beforeAt === null || queue[0]!.at >= beforeAt)) out.push({ kind: "community", community: queue.shift()!.cm });
    };
    for (const chat of list.filter((item) => !item.pinned)) {
      flush(chat.lastMessage?.createdAt ?? chat.createdAt ?? "");
      out.push({ kind: "chat", chat });
    }
    flush(null);
    if (out.length && listAd && activeTab === "all" && !showArchive && !unreadOnly) out.splice(Math.min(2, out.length), 0, { kind: "ad", ad: listAd });
    return out;
  }, [chats, externalChats, folders, activeTab, showArchive, unreadOnly, currentId, communities, listAd]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef<number | null>(null);
  const scrollingRef = useRef(false);
  const scrollingTimer = useRef<number | null>(null);
  const didInitialScroll = useRef(false);
  // eslint-disable-next-line react-hooks/incompatible-library -- виртуализатор сам следит за прокруткой
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    // Пять строк с каждой стороны скрывают подгрузку при быстром свайпе, не удерживая
    // десятки превью медиа в DOM на слабом телефоне.
    overscan: 6,
    getItemKey: (i) => rows[i] ? rowKey(rows[i]) : i,
  });

  // На телефоне колонка списка получает display:none, пока открыт чат. ResizeObserver
  // виртуализатора в этот момент видит нулевую высоту; после возврата старый scrollTop мог
  // указывать уже на середину или конец списка. Запоминаем строку, которой коснулись, и её
  // место в окне, затем восстанавливаем именно её — даже если чат поднялся из-за сообщения.
  const previousChatId = useRef(currentId);
  // После выхода/смены аккаунта виртуализатор мог сохранить offset старого списка.
  // Сбрасываем его до расчёта новых строк, чтобы первый закреплённый чат не оказался выше окна.
  useLayoutEffect(() => {
    didInitialScroll.current = false;
    returnPosition.current = null;
    previousChatId.current = undefined;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    virtualizer.scrollToOffset(0, { align: "start" });
  }, [meId, virtualizer]);
  const rememberReturnPosition = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const offset = scroller.scrollTop;
    // Диапазон виртуализатора обновляется после scroll. Поэтому всегда сохраняем и сырой offset:
    // он остаётся надёжным запасным вариантом при резком свайпе за текущий overscan.
    const item = virtualizer.getVirtualItems().find((candidate) => candidate.end > offset);
    returnPosition.current = {
      key: item && rows[item.index] ? rowKey(rows[item.index]!) : null,
      top: item ? item.start - offset : 0,
      offset,
    };
  }, [rows, virtualizer]);
  const rememberDuringScroll = useCallback(() => {
    if (scrollFrame.current !== null) return;
    scrollFrame.current = window.requestAnimationFrame(() => {
      scrollFrame.current = null;
      rememberReturnPosition();
    });
  }, [rememberReturnPosition]);
  const onListScroll = useCallback(() => {
    scrollingRef.current = true;
    if (scrollingTimer.current !== null) window.clearTimeout(scrollingTimer.current);
    scrollingTimer.current = window.setTimeout(() => {
      scrollingRef.current = false;
      scrollingTimer.current = null;
    }, 120);
    rememberDuringScroll();
  }, [rememberDuringScroll]);
  useEffect(() => () => {
    if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current);
    if (scrollingTimer.current !== null) window.clearTimeout(scrollingTimer.current);
  }, []);
  // Cleanup layout-эффекта выполняется перед тем, как маршрут скроет мобильную колонку. Так
  // прямой переход из меню («Избранное») сохраняет позицию без клика по строке списка.
  useLayoutEffect(() => {
    if (currentId) return;
    return rememberReturnPosition;
  }, [currentId, rememberReturnPosition]);
  useLayoutEffect(() => {
    const before = previousChatId.current;
    previousChatId.current = currentId;
    // Якорь уже сохранён до смены маршрута. После прямого перехода из меню колонка на телефоне
    // может быть скрыта, поэтому повторное измерение здесь затёрло бы его нулевыми метриками.
    if (!before && currentId) return;
    if (!before || currentId || !returnPosition.current || !scrollRef.current) return;
    const pinnedRow = rows.some((row) => row.kind === "chat" && row.chat.id === before && row.chat.pinned);
    // Возврат из закреплённого чата должен вернуть его в видимую область.
    // Иначе сохранённый offset списка мог оставить пользователя ниже закреплённых
    // строк после display:none на мобильном экране — сверху оказывались обычные чаты.
    const saved = pinnedRow
      ? { key: before, top: 0, offset: 0 }
      : returnPosition.current;
    returnPosition.current = saved;
    // Нативное значение возвращаем сразу: после display:none оно могло стать нулевым.
    scrollRef.current.scrollTop = saved.offset;
    virtualizer.scrollToOffset(saved.offset, { align: "start" });
    requestAnimationFrame(() => {
      const scroller = scrollRef.current;
      const slot =
        scroller && saved.key
          ? [...scroller.querySelectorAll<HTMLElement>("[data-row-key]")].find((el) => el.dataset.rowKey === saved.key)
          : undefined;
      if (!scroller || !slot) return;
      const slotRect = slot.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      if (!slotRect.height && !scrollerRect.height) return;
      scroller.scrollTop += slotRect.top - scrollerRect.top - saved.top;
    });
  }, [currentId, rememberReturnPosition, rows, virtualizer]);

  // При первой отрисовке или когда список изменился — прокручиваем к верхнему видимому элементу,
  // чтобы пользователь видел начало списка, а не конец (виртуализатор при этом сам не ставит
  // scrollTop в 0: без этого новое содержимое появлялось бы снизу при долгой загрузке).
  useEffect(() => {
    if (didInitialScroll.current || !scrollRef.current || rows.length === 0) return;
    didInitialScroll.current = true;
    virtualizer.scrollToOffset(0, { align: "start" });
  }, [virtualizer, rows.length]);

  const virtualRows = virtualizer.getVirtualItems().filter((item) => rows[item.index]);
  // Некоторые WebView сообщают нулевую высоту колонки при возврате из чата.
  // Первые строки доступны и до того, как виртуализатор снова измерит область.
  const visibleRows = virtualRows.length ? virtualRows : rows.slice(0, 12).map((row, index) => ({
    key: rowKey(row),
    index,
    start: index * ROW_HEIGHT,
  }));

  const archivedCount = externalChats?.filter((c) => c.archived).length ?? 0;

  const pinnedDrag = (chatId: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      setDragging(chatId);
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", chatId);
    },
    onDragOver: (e: DragEvent) => {
      if (!dragging || dragging === chatId) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      setDropAt({ id: chatId, after: e.clientY > r.top + r.height / 2 });
    },
    onDragLeave: () => setDropAt((d) => (d?.id === chatId ? null : d)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const target = dropAt;
      setDropAt(null);
      if (dragging && target && dragging !== chatId) void listActions.reorderPinned(dragging, chatId, target.after);
    },
    onDragEnd: () => {
      setDragging(null);
      setDropAt(null);
    },
  });
  return (
    <div className={styles.pane}>
      <div className={styles.panel}>
        <div className={styles.titleBar} role="status" aria-live="polite">
          <span>Shalter</span>
          {connection ? <span className={styles.connectionState}><span className={styles.spinner} />{connection}</span> : null}
        </div>

        <div className={styles.searchRow}>
          {/* Меню ☰ как в tweb (SidebarHeader в chatList.js): аккаунты, разделы, тема. */}

          <button
            type="button"
            className={styles.menuButton}
            title="Меню"
            aria-label="Меню"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openMainMenu({ x: r.left, y: r.bottom + 6 });
            }}
          >
            <Icon name="Menu" size={20} />
          </button>
          <SearchBox value={search} onChange={setSearch} onClear={clearSearch} results={() => scrollRef.current} />
          {/* Загрузки — отдельной кнопкой на главном экране, как в chatList.js. */}
          <button type="button" className={styles.menuButton} title="Загрузки" aria-label="Загрузки" onClick={() => setDownloadsOpen(true)}>
            <Icon name="Download" size={20} />
          </button>
        </div>
        {downloadsOpen ? (
          <Suspense fallback={null}>
            <DownloadsDialog onClose={() => setDownloadsOpen(false)} />
          </Suspense>
        ) : null}
        {/* Вышла новая версия — обновиться одним нажатием, без переустановки PWA. */}
        {appUpdate.available ? (
          <button type="button" className={styles.updatePill} disabled={appUpdate.updating} onClick={() => void applyUpdate()}>
            <Icon name="RotateCw" size={14} />
            {appUpdate.updating ? "Обновляем…" : "Обновить Shalter"}
          </button>
        ) : null}

        {newDevice && !searching ? (
          <section className={styles.loginAlert} aria-label="Вход с нового устройства">
            <span className={styles.loginAlertIcon}><Icon name="Monitor" size={22} /></span>
            <button type="button" className={styles.loginAlertDetails} onClick={() => navigate("/settings/devices")}>
              <strong>Вход с нового устройства</strong>
              <span>{newDevice.device} · {newDevice.location}</span>
              <span className={styles.loginAlertLink}>Подробности</span>
            </button>
            <div className={styles.loginAlertActions}>
              <button type="button" className={styles.loginAlertDanger} onClick={() => void rejectNewDevice()}>Это не я</button>
              <button type="button" onClick={dismissNewDevice}>Это я</button>
            </div>
          </section>
        ) : null}

      {/* Полоса историй — между поиском и вкладками, как StoriesBar в chatList.js; пока ищут — скрыта. */}
      {me && !searching ? <StoriesBar me={me} /> : null}

      {searching || panelCommunity ? null : showArchive ? (
        <div className={styles.archiveHead}>
          <button type="button" className={styles.archiveBack} title="Назад к чатам" onClick={() => setShowArchive(false)}>
            <Icon name="ChevronLeft" size={20} />
          </button>
          <span className={styles.archiveTitle}>Архив</span>
          <span className={styles.archiveCount}>{archivedCount ? String(archivedCount) : ""}</span>
        </div>
      ) : (
        <div className={styles.tabsBar}>
          <div className={styles.tabs}>
            {tabs.map((t) => {
              const unread = externalChats ? chatsInTab(t.id, externalChats, folders).filter(hasUnread).length : 0;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={t.id === activeTab}
                  className={t.id === activeTab ? `${styles.tab} ${styles.tabActive}` : styles.tab}
                  onClick={() => setTab(t.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setTabMenu({ tabId: t.id, at: { x: e.clientX, y: e.clientY } });
                  }}
                >
                  {t.name}
                  {unread ? <span className={styles.tabCount}>{unread}</span> : null}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className={unreadOnly ? `${styles.filterButton} ${styles.filterOn}` : styles.filterButton}
            title={unreadOnly ? "Показать все чаты" : "Только непрочитанные"}
            aria-pressed={unreadOnly}
            onClick={toggleUnreadOnly}
          >
            <Icon name="Filter" size={16} />
          </button>
        </div>
      )}

      {!searching && panelCommunity ? (
        <CommunityPanel
          community={panelCommunity}
          chats={chats ?? []}
          meId={meId}
          renderChat={(c) => (
            <ChatRow
              chat={c}
              meId={meId}
              openPath={c.id === panelCommunity.generalChatId ? `/chat/${c.id}?community=${encodeURIComponent(panelCommunity.id)}` : undefined}
              onMenu={(at) => setRowMenu({ chat: c, at })}
            />
          )}
        />
      ) : null}
      <div
        ref={scrollRef}
        className={styles.scroll}
        role="list"
        aria-label="Список чатов"
        hidden={!searching && !!panelCommunity}
        onScroll={onListScroll}
      >
        {searching ? (
          query ? (
            <SearchResults
              query={query}
              meId={meId}
              chats={chats ?? []}
              onDone={clearSearch}
              renderChat={(c) => (
                // Открыли найденный чат — поиск закрывается; «⋮» его не трогает.
                <span onClickCapture={(e) => void ((e.target as Element).closest("a") && clearSearch())}>
                  <ChatRow chat={c} meId={meId} onMenu={(at) => setRowMenu({ chat: c, at })} />
                </span>
              )}
            />
          ) : null
        ) : chatsQuery.isError && !chats ? (
          <p className={styles.error} role="alert">
            <span>{errorText(chatsQuery.error, "Не удалось загрузить чаты")}</span>
            <button type="button" className={styles.retry} onClick={() => void chatsQuery.refetch()}>Повторить</button>
          </p>
        ) : !chats ? (
          <ChatListSkeleton />
        ) : rows.length === 0 ? (
          <Empty
            title={showArchive ? null : unreadOnly ? "Всё прочитано" : activeTab === "all" || activeTab === "personal" ? "Чатов пока нет" : "Здесь пока пусто"}
            text={emptyText(showArchive, unreadOnly, activeTab, folders)}
          />
        ) : (
          <div className={styles.rows} style={{ height: virtualizer.getTotalSize() || rows.length * ROW_HEIGHT }}>
            {visibleRows.map((item) => {
              const row = rows[item.index]!;
              return (
                <GlideRow
                  key={item.key}
                  rowKey={rowKey(row)}
                  top={item.start}
                  animate={!scrollingRef.current}
                  index={item.index}
                  measure={row.kind === "chat" ? undefined : virtualizer.measureElement}
                  className={[styles.rowSlot, dropAt && row.kind === "chat" && dropAt.id === row.chat.id ? (dropAt.after ? styles.dropAfter : styles.dropBefore) : ""].filter(Boolean).join(" ")}
                  slotProps={row.kind === "chat" && row.chat.pinned ? pinnedDrag(row.chat.id) : undefined}
                >
                  {row.kind === "archive" ? (
                    <ArchiveRow chats={row.chats} onOpen={() => setShowArchive(true)} />
                  ) : row.kind === "community" ? (
                    <CommunityRow community={row.community} chats={chats ?? []} meId={meId} active={panelId === row.community.id} />
                  ) : row.kind === "ad" ? (
                    <ChatListSponsoredAd ad={row.ad} />
                  ) : (
                    <ChatRow
                      chat={row.chat}
                      meId={meId}
                      community={communityBadge(row.chat.id)}
                      onMenu={(at) => setRowMenu({ chat: row.chat, at })}
                      onSwipe={(action) => void (action === "mute" ? listActions.toggleMute(row.chat) : listActions.toggleArchive(row.chat))}
                    />
                  )}
                </GlideRow>
              );
            })}
          </div>
        )}
      </div>
      {me && !searching && !showArchive && !panelCommunity ? <NewChatButton me={me} onNewCommunity={() => setCreatingCommunity(true)} onNewBot={() => setCreatingBot(true)} /> : null}
      {creatingBot ? <NewBotFlow onClose={() => setCreatingBot(false)} /> : null}
      {creatingCommunity ? <CreateCommunityDialog onCreated={(c) => void openCommunity(c.id)} onClose={() => setCreatingCommunity(false)} /> : null}
      {rowMenu && me ? <ChatRowMenu chat={rowMenu.chat} me={me} at={rowMenu.at} onClose={() => setRowMenu(null)} /> : null}
      {tabMenu && externalChats ? <TabMenu at={tabMenu.at} chats={chatsInTab(tabMenu.tabId, externalChats, folders)} onReadAll={(list) => void listActions.readAll(list)} onClose={() => setTabMenu(null)} /> : null}
      </div>
    </div>
  );
}

function ChatListSkeleton() {
  return (
    <div className={styles.skeletonList} role="status" aria-label="Загрузка списка чатов">
      {Array.from({ length: 6 }, (_, index) => (
        <div className={styles.skeletonRow} key={index}>
          <span className={styles.skeletonAvatar} />
          <span className={styles.skeletonCopy}><span /><span /></span>
        </div>
      ))}
      <span className={styles.skeletonHint}>Загружаем чаты…</span>
    </div>
  );
}

/** Правая кнопка на вкладке — «Прочитать все (N)», как openTabMenu в chatList.js. */
function TabMenu({ at, chats, onReadAll, onClose }: { at: { x: number; y: number }; chats: readonly ChatSummary[]; onReadAll: (list: readonly ChatSummary[]) => void; onClose: () => void }) {
  const unread = chats.filter(hasUnread);
  return (
    <Menu
      at={at}
      label="Вкладка"
      items={[{ icon: "CheckCheck", label: unread.length ? `Прочитать все (${unread.length})` : "Всё прочитано", onClick: unread.length ? () => onReadAll(unread) : undefined }]}
      onClose={onClose}
    />
  );
}

function emptyText(archive: boolean, unreadOnly: boolean, tab: string, folders: readonly ChatFolder[]) {
  if (archive) return "В архиве пусто";
  if (unreadOnly) return "Непрочитанных чатов здесь нет — фильтр можно выключить кнопкой справа от вкладок";
  return emptyTextFor(tab, folders);
}

function Empty({ title, text }: { title: string | null; text: string }) {
  return (
    <div className={styles.empty} role="status">
      {title ? <p className={styles.emptyTitle}>{title}</p> : null}
      {text ? <p className={styles.emptyText}>{text}</p> : null}
    </div>
  );
}

/** Строка «Архив» над чатами вкладки «Все»: имена архивных чатов и сколько в них непрочитанных. */
function ArchiveRow({ chats, onOpen }: { chats: ChatSummary[]; onOpen: () => void }) {
  const unread = chats.filter(hasUnread).length;
  return (
    <button type="button" className={styles.archiveRow} onClick={onOpen}>
      <span className={styles.archiveIcon}>
        <Icon name="Archive" size={24} />
      </span>
      <span className={styles.archiveBody}>
        <span className={styles.archiveName}>Архив</span>
        <span className={styles.archiveLine}>
          <span className={styles.archiveNames}>{chats.map(chatTitle).filter(Boolean).join(", ")}</span>
          {unread ? <span className={styles.archiveUnread}>{unread}</span> : null}
        </span>
      </span>
    </button>
  );
}
