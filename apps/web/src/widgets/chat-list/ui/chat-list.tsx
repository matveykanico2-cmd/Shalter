import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { type DragEvent, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useMatch, useNavigate } from "react-router";

import { openMainMenu } from "@/features/accounts";
import { ChatRowMenu, useChatListActions } from "@/features/chat-actions";
import { chatAdsQueries, ChatListSponsoredAd, type ServedAd } from "@/features/chat-ads";
import { CreateCommunityDialog } from "@/features/community-editor";
import { NewChatButton } from "@/features/create-chat";
import { SearchBox, SearchResults } from "@/features/global-search";
import { StoriesBar } from "@/features/stories";

import { type ChatFolder, chatQueries, ChatRow, type ChatSummary, chatTitle, hasUnread, sortChats, useChatFolders, useChats } from "@/entities/chat";
import { communityActivity, communityQueries, type JoinedCommunity, memberChatsOf, setCommunityPanel, useCommunityPanel, useOpenCommunity } from "@/entities/community";
import { useSession } from "@/entities/session";

import { http, useWsEvent, type WsEvents } from "@/shared/api";
import { applyUpdate, useAppUpdate } from "@/shared/lib/app-update";
import { CHAT_TAB_EVENT } from "@/shared/lib/chat-tab-event";
import { isLowEndDevice } from "@/shared/lib/device-profile";
import { errorText } from "@/shared/lib/error-text";
import { lazyView } from "@/shared/lib/lazy-view";
import { useTimeFormat } from "@/shared/lib/time-format";
import { askConfirm, Icon, Menu, toast } from "@/shared/ui";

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

const NewBotFlow = lazyView(() => import("@/features/my-bots").then((m) => m.NewBotFlow));

const NO_FOLDERS: ChatFolder[] = [];

type Row = { kind: "archive"; chats: ChatSummary[] } | { kind: "chat"; chat: ChatSummary } | { kind: "community"; community: JoinedCommunity } | { kind: "ad"; ad: ServedAd };

const NO_COMMUNITIES: JoinedCommunity[] = [];

function rowKey(row: Row): string {
  return row.kind === "chat" ? row.chat.id : row.kind === "community" ? `community:${row.community.id}` : row.kind === "ad" ? `ad:${row.ad.id}` : "archive";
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
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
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
  const selectedChats = useMemo(() => (chats ?? []).filter((chat) => selectedIds.has(chat.id)), [chats, selectedIds]);
  const toggleSelectedChat = (id: string) => setSelectedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const closeSelection = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  };
  const runBulkArchive = async () => {
    await listActions.bulkArchive(selectedChats, !showArchive);
    closeSelection();
  };
  const runBulkDelete = async () => {
    const ok = await askConfirm(`Удалить выбранные чаты у себя? (${selectedChats.length}) Это действие нельзя отменить.`, { okLabel: "Удалить", danger: true });
    if (!ok) return;
    await listActions.bulkDelete(selectedChats);
    closeSelection();
  };
  const runBulkClear = async () => {
    const ok = await askConfirm(`Очистить историю в ${selectedChats.length} чатах только у себя? Сообщения собеседников не удалятся.`, { okLabel: "Очистить", danger: true });
    if (!ok) return;
    await listActions.bulkClear(selectedChats);
    closeSelection();
  };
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
  // Keep row order stable during momentum scrolling; previews and unread counts remain live.
  const [listScrolling, setListScrolling] = useState(false);
  const scrollOrder = useRef<string[] | null>(null);
  const scrollIdleTimer = useRef<number | null>(null);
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

  // Start loading a chat on finger-down, before the click changes routes.
  // This overlaps the first history request with the tap animation on mobile.
  const warmChat = useCallback((chatId: string) => {
    void client.prefetchQuery(chatQueries.card(chatId));
  }, [client]);

  const sortedRows = useMemo<Row[]>(() => {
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

  // A new message may change activity order while the user is mid-swipe. Keep the
  // current order until scrolling settles, then apply the newest activity order once.
  const rows = useMemo<Row[]>(() => {
    if (!listScrolling || !scrollOrder.current) return sortedRows;
    const pending = new Map(sortedRows.map((row) => [rowKey(row), row]));
    const stable: Row[] = [];
    for (const key of scrollOrder.current) {
      const row = pending.get(key);
      if (row) {
        stable.push(row);
        pending.delete(key);
      }
    }
    return [...stable, ...pending.values()];
  }, [sortedRows, listScrolling]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef<number | null>(null);
  const restoreFrame = useRef<number | null>(null);
  const didInitialScroll = useRef(false);
  // eslint-disable-next-line react-hooks/incompatible-library -- виртуализатор сам следит за прокруткой
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    // Держим небольшой запас: строки чатов лёгкие, поэтому их можно заранее
    // отрисовать и измерить до того, как пользователь долистает до них.
    // Быстрые свайпы на телефонах могут перескочить больше одного экрана за кадр.
    // Увеличенный запас не даёт списку на мгновение становиться пустым между кадрами.
    // Слабые телефоны не должны одновременно раскладывать и декодировать много аватаров.
    // Держим небольшой запас для плавного свайпа, не монтируя лишние строки за экраном.
    overscan: isLowEndDevice() ? 3 : 6,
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
  const handleListScroll = useCallback(() => {
    if (!scrollOrder.current) scrollOrder.current = sortedRows.map(rowKey);
    setListScrolling((current) => current ? current : true);
    rememberDuringScroll();
    if (scrollIdleTimer.current !== null) window.clearTimeout(scrollIdleTimer.current);
    scrollIdleTimer.current = window.setTimeout(() => {
      scrollIdleTimer.current = null;
      scrollOrder.current = null;
      setListScrolling(false);
    }, 320);
  }, [rememberDuringScroll, sortedRows]);
  useEffect(() => () => {
    if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current);
    if (scrollIdleTimer.current !== null) window.clearTimeout(scrollIdleTimer.current);
  }, []);
  // Cleanup layout-эффекта выполняется перед тем, как маршрут скроет мобильную колонку. Так
  // прямой переход из меню («Избранное») сохраняет позицию без клика по строке списка.
  useLayoutEffect(() => {
    if (currentId) return;
    // A scroll RAF queued immediately before navigation must not read the hidden
    // mobile list (zero-sized WebView) and overwrite the position we just saved.
    return () => {
      if (scrollFrame.current !== null) {
        window.cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = null;
      }
      rememberReturnPosition();
    };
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
    // Позицию меняет только виртуализатор. Прямой scrollTop параллельно с ним
    // и нативное scroll anchoring вызывали двойную компенсацию и скачки списка.
    virtualizer.scrollToOffset(saved.offset, { align: "start" });
    restoreFrame.current = window.requestAnimationFrame(() => {
      restoreFrame.current = null;
      const scroller = scrollRef.current;
      const slot =
        scroller && saved.key
          ? [...scroller.querySelectorAll<HTMLElement>("[data-row-key]")].find((el) => el.dataset.rowKey === saved.key)
          : undefined;
      if (!scroller || !slot) return;
      const slotRect = slot.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      if (!slotRect.height && !scrollerRect.height) return;
      const correction = slotRect.top - scrollerRect.top - saved.top;
      if (Math.abs(correction) > 1) virtualizer.scrollToOffset(scroller.scrollTop + correction, { align: "start" });
    });
    // A rapid second navigation must not let an old frame move the newly opened list.
    return () => {
      if (restoreFrame.current !== null) window.cancelAnimationFrame(restoreFrame.current);
      restoreFrame.current = null;
    };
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
  // В мобильных WebView виртуализатор иногда на один кадр возвращает пустой диапазон
  // при быстром инерционном скролле/пересчёте viewport. Раньше fallback рисовал первые
  // 12 строк у offset=0: при прокрутке в середине экрана это оставляло пустое окно.
  // Рисуем оценочный диапазон вокруг фактического scrollTop до следующего измерения.
  const visibleRows = virtualRows.length ? virtualRows : (() => {
    const scroller = scrollRef.current;
    const offset = Math.max(0, scroller?.scrollTop ?? 0);
    const viewport = Math.max(ROW_HEIGHT * 8, scroller?.clientHeight ?? 0);
    const startIndex = Math.max(0, Math.floor(offset / ROW_HEIGHT) - 4);
    const endIndex = Math.min(rows.length, startIndex + Math.ceil(viewport / ROW_HEIGHT) + 8);
    return rows.slice(startIndex, endIndex).map((row, index) => ({
      key: rowKey(row),
      index: startIndex + index,
      start: (startIndex + index) * ROW_HEIGHT,
    }));
  })();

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
          <button type="button" className={styles.selectButton} aria-pressed={selectionMode} onClick={() => selectionMode ? closeSelection() : setSelectionMode(true)}>
            {selectionMode ? "Отмена" : "Выбрать"}
          </button>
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
            className={styles.selectButton}
            aria-pressed={selectionMode}
            onClick={() => selectionMode ? closeSelection() : setSelectionMode(true)}
          >
            {selectionMode ? "Отмена" : "Выбрать"}
          </button>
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
      {selectionMode && !searching && !panelCommunity ? (
        <div className={styles.bulkToolbar} role="toolbar" aria-label="Действия с выбранными чатами">
          <span className={styles.bulkCount}>Выбрано: {selectedChats.length}</span>
          <button type="button" onClick={() => setSelectedIds(new Set(rows.flatMap((row) => row.kind === "chat" ? [row.chat.id] : [])))}>
            Все
          </button>
          <button type="button" disabled={!selectedChats.length} onClick={() => void runBulkArchive()}>
            <Icon name="Archive" size={16} /> {showArchive ? "Вернуть" : "В архив"}
          </button>
          <button type="button" disabled={!selectedChats.length} onClick={() => void runBulkClear()}>
            <Icon name="X" size={16} /> Очистить
          </button>
          <button type="button" className={styles.bulkDanger} disabled={!selectedChats.length} onClick={() => void runBulkDelete()}>
            <Icon name="Trash" size={16} /> Удалить
          </button>
          <button type="button" className={styles.bulkCancel} onClick={closeSelection}>Готово</button>
        </div>
      ) : null}
      <div
        ref={scrollRef}
        className={styles.scroll}
        role="list"
        aria-label="Список чатов"
        hidden={!searching && !!panelCommunity}
        onScroll={handleListScroll}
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
          chatsQuery.fetchStatus === "paused" ? (
            <Empty title="Ожидание сети" text="Чаты появятся после подключения" />
          ) : <ChatListSkeleton />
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
                <div
                  key={item.key}
                  data-row-key={rowKey(row)}
                  data-index={item.index}
                  style={{ transform: `translateY(${item.start}px)` }}
                  onPointerDown={row.kind === "chat" && !selectionMode ? () => warmChat(row.chat.id) : undefined}
                  ref={virtualizer.measureElement}
                  className={[styles.rowSlot, dropAt && row.kind === "chat" && dropAt.id === row.chat.id ? (dropAt.after ? styles.dropAfter : styles.dropBefore) : ""].filter(Boolean).join(" ")}
                  {...(row.kind === "chat" && row.chat.pinned ? pinnedDrag(row.chat.id) : {})}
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
                      selected={selectedIds.has(row.chat.id)}
                      onSelect={selectionMode ? () => toggleSelectedChat(row.chat.id) : undefined}
                      onMenu={selectionMode ? undefined : (at) => setRowMenu({ chat: row.chat, at })}
                      onSwipe={selectionMode ? undefined : (action) => void (action === "mute" ? listActions.toggleMute(row.chat) : listActions.toggleArchive(row.chat))}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {me && !searching && !showArchive && !panelCommunity ? <NewChatButton me={me} onNewCommunity={() => setCreatingCommunity(true)} onNewBot={() => setCreatingBot(true)} /> : null}
      {creatingBot ? (
        <Suspense fallback={<p className={styles.dialogLoading} role="status">Загрузка…</p>}>
          <NewBotFlow onClose={() => setCreatingBot(false)} />
        </Suspense>
      ) : null}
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
