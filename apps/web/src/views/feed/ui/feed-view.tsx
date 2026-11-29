import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";

import { openSharePayload } from "@/features/share-inbox";
import { StoriesBar } from "@/features/stories";

import { chatQueries, type ChatSummary, useChats } from "@/entities/chat";
import { type Message, messageQueries } from "@/entities/message";
import { ReportDialog } from "@/entities/report";
import type { SelfUser } from "@/entities/session";

import { uploadFile } from "@/shared/api";
import { Avatar, Icon, MediaViewer, Menu, toast, type MenuItem, type ViewerItem } from "@/shared/ui";

import { addToSocialCollection, archiveSocialPost, createSocialCollection, createSocialComment, createSocialPost, deleteSocialComment, deleteSocialPost, feedQueries, followSocialUser, pinSocialPost, reactToMessage, repostSocialPost, restoreSocialPost, socialCommentsQuery, socialFeedInfiniteQuery, socialStateQuery, subscribeChannel, toggleSocialCommentLike, toggleSocialLike, toggleSocialSave, updateSocialComment, updateSocialPost } from "../api/feed";

import styles from "./feed-view.module.css";

type FeedPost = {
  chat: ChatSummary;
  message: Message;
  text: string;
  createdAt: string;
  views: number;
  comments: number;
  attachments: Message["attachments"];
  kind: "text" | "media" | "clip";
};

const formatDate = (value: string) => new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" }).format(new Date(value));

function RichCaption({ text, onMention, onHashtag }: { text: string; onMention: (name: string) => void; onHashtag: (tag: string) => void }) {
  const parts = text.split(/([@#][\p{L}\p{N}_.-]+)/gu);
  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith("@") && part.length > 1) {
          const name = part.slice(1);
          return <a key={`${part}-${index}`} href={`/u/${encodeURIComponent(name)}`} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onMention(name); }}>{part}</a>;
        }
        if (part.startsWith("#") && part.length > 1) {
          const tag = part.slice(1);
          return <a key={`${part}-${index}`} href={`/explore?q=${encodeURIComponent(tag)}`} onClick={(event) => { event.preventDefault(); event.stopPropagation(); onHashtag(tag); }}>{part}</a>;
        }
        return <span key={`${part}-${index}`}>{part}</span>;
      })}
    </>
  );
}

function postFromMessage(chat: ChatSummary, message: Message): FeedPost | null {
  if (!message || (!message.text?.trim() && !message.attachments?.length)) return null;
  return {
    chat,
    message,
    text: message.text?.trim() || "Медиа-публикация",
    createdAt: message.createdAt,
    views: message.views ?? 0,
    comments: message.commentCount ?? 0,
    attachments: message.attachments ?? [],
    kind: message.attachments?.some((attachment) => (attachment as { kind?: string }).kind === "video") ? "clip" : message.attachments?.length ? "media" : "text",
  };
}

export function FeedView({ me }: { me: SelfUser }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const showChannels = useMemo(() => false, []);
  const chatsQuery = useChats();
  const discoverQuery = useQuery(feedQueries.channels());
  const [tab, setTab] = useState<"for-you" | "following">("following");
  const [filter, setFilter] = useState<"all" | "text" | "media" | "clip">("all");
  const [liked, setLiked] = useState<Set<string>>(() => new Set());
  const [saved, setSaved] = useState<Set<string>>(() => new Set());
  const channels = useMemo(() => (chatsQuery.data ?? []).filter((chat) => chat.type === "channel"), [chatsQuery.data]);
  const following = useMemo(() => channels.filter((chat) => chat.memberIds.includes(me.id)), [channels, me.id]);
  const sourceChannels = tab === "following" ? following : channels;
  const historyQueries = useQueries({ queries: sourceChannels.slice(0, 24).map((channel) => messageQueries.history(channel.id)) });
  const posts = useMemo(() => historyQueries.flatMap((query, index) => (query.data?.messages ?? []).filter((message) => message.type !== "system").map((message) => postFromMessage(sourceChannels[index]!, message))).filter((post): post is FeedPost => !!post).filter((post) => filter === "all" || post.kind === filter).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 60), [filter, historyQueries, sourceChannels]);
  const suggestions = useMemo(() => (discoverQuery.data ?? []).filter((channel) => !channel.isMember).slice(0, 4), [discoverQuery.data]);

  const subscribe = async (channelId: string) => {
    await subscribeChannel(channelId);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: chatQueries.list().queryKey }),
      queryClient.invalidateQueries({ queryKey: feedQueries.channels().queryKey }),
    ]);
  };

  const toggle = (set: Set<string>, id: string, setter: (next: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setter(next);
  };

  const toggleLike = async (post: FeedPost) => {
    toggle(liked, post.message.id, setLiked);
    await reactToMessage(post.chat.id, post.message.id, "❤️");
    await queryClient.invalidateQueries({ queryKey: messageQueries.chatHistories(post.chat.id) });
  };

  return (
    <div className={styles.view}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Shalter</p>
          <h1>Лента</h1>
        </div>
        <button type="button" className={styles.explore} onClick={() => void navigate("/explore")}>
          <Icon name="Search" size={18} />
          <span>Обзор</span>
        </button>
      </header>

      <div className={styles.content}>
        <div className={styles.socialOnly}><StoriesBar me={me} variant="social" /><SocialFeed me={me} /></div>
        {showChannels ? <>
        <div className={styles.feedHead}>
          <div>
            <h2>Новости</h2>
            <span>{posts.length ? `${posts.length} публикаций` : "Публикации каналов"}</span>
          </div>
          <div className={styles.tabs} role="tablist" aria-label="Режим ленты">
            <button type="button" className={tab === "for-you" ? styles.tabActive : ""} onClick={() => setTab("for-you")}>Для вас</button>
            <button type="button" className={tab === "following" ? styles.tabActive : ""} onClick={() => setTab("following")}>Подписки</button>
          </div>
        </div>
        <div className={styles.filters} aria-label="Фильтры ленты">
          {(["all", "text", "media", "clip"] as const).map((value) => (
            <button key={value} type="button" className={filter === value ? styles.filterActive : ""} onClick={() => setFilter(value)}>
              {value === "all" ? "Все" : value === "text" ? "Текст" : value === "media" ? "Фото и файлы" : "Клипы"}
            </button>
          ))}
        </div>

        {chatsQuery.isPending || historyQueries.some((query) => query.isPending) ? <div className={styles.empty}>Загружаем новости…</div> : posts.length ? (
          <div className={styles.posts}>
            {posts.map((post) => {
              const key = post.chat.id;
              const isLiked = liked.has(key);
              const isSaved = saved.has(key);
              return (
                <article key={key} className={styles.post}>
                  <button type="button" className={styles.postAuthor} onClick={() => void navigate(post.chat.username && !post.chat.memberIds.includes(me.id) ? `/u/${post.chat.username}` : `/chat/${post.chat.id}`)}>
                    <Avatar name={post.chat.title ?? "Канал"} color={post.chat.avatarColor} image={post.chat.avatarImage} emoji={post.chat.avatarEmoji} size={44} />
                    <span className={styles.authorText}>
                      <strong>{post.chat.title || "Канал"}{post.chat.isVerified ? <Icon name="Verified" size={14} /> : null}</strong>
                      <small>{post.chat.username ? `@${post.chat.username}` : "Канал Shalter"} · {formatDate(post.createdAt)}</small>
                    </span>
                    {!post.chat.memberIds.includes(me.id) ? <span className={styles.followPill} onClick={(event) => { event.stopPropagation(); void subscribe(post.chat.id); }}>Подписаться</span> : null}
                    <Icon name="MoreVertical" size={19} />
                  </button>
                  <button type="button" className={styles.postBody} onClick={() => void navigate(`/chat/${post.chat.id}`)}>
                    <p>{post.text}</p>
                    <Attachments attachments={post.attachments} />
                  </button>
                  <div className={styles.actions}>
                    <button type="button" aria-label={isLiked ? "Убрать лайк" : "Поставить лайк"} className={isLiked ? styles.actionActive : undefined} onClick={() => void toggleLike(post)}><Icon name="Star" size={20} /><span>{post.views + (isLiked ? 1 : 0)}</span></button>
                    <button type="button" aria-label="Открыть комментарии" onClick={() => void navigate(`/chat/${post.chat.id}`)}><Icon name="MessageCircle" size={20} /><span>{post.comments}</span></button>
                    <button type="button" aria-label={isSaved ? "Убрать из сохранённых" : "Сохранить"} className={`${styles.save} ${isSaved ? styles.actionActive : ""}`} onClick={() => toggle(saved, key, setSaved)}><Icon name="Bookmark" size={20} /></button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className={styles.emptyState}>
            <span className={styles.emptyIcon}><Icon name="Megaphone" size={28} /></span>
            <h3>Лента пока пустая</h3>
            <p>Подпишитесь на публичные каналы, и их новые публикации появятся здесь.</p>
            <button type="button" onClick={() => void navigate("/discover-channels")}>Найти каналы</button>
          </div>
        )}

        {suggestions.length ? (
          <section className={styles.suggestions} aria-label="Рекомендации каналов">
            <div className={styles.feedHead}>
              <div><h2>Вам может понравиться</h2><span>Публичные каналы Shalter</span></div>
              <button type="button" className={styles.allChannels} onClick={() => void navigate("/discover-channels")}>Все</button>
            </div>
            <div className={styles.suggestionGrid}>
              {suggestions.map((channel) => (
                <article key={channel.id} className={styles.suggestion}>
                  <button type="button" className={styles.suggestionProfile} onClick={() => void navigate(channel.username ? `/u/${channel.username}` : `/chat/${channel.id}`)}>
                    <Avatar name={channel.title ?? "Канал"} color={channel.avatarColor} image={channel.avatarImage} emoji={channel.avatarEmoji} size={42} />
                    <strong>{channel.title || "Канал"}</strong>
                    <span>{channel.username ? `@${channel.username}` : "Публичный канал"}</span>
                  </button>
                  <button type="button" className={styles.subscribeButton} onClick={() => void subscribe(channel.id)}>Подписаться</button>
                </article>
              ))}
            </div>
          </section>
        ) : null}
        </> : null}
      </div>
    </div>
  );
}

function SocialFeed({ me }: { me: SelfUser }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"following" | "recommended">(() => {
    if (typeof window === "undefined") return "following";
    return window.localStorage.getItem("shalter.social-feed-tab") === "recommended" ? "recommended" : "following";
  });
  const [commentPostId, setCommentPostId] = useState<string | null>(null);
  const [section, setSection] = useState<"feed" | "archive" | "drafts" | "deleted">("feed");
  const [caption, setCaption] = useState("");
  const [attachments, setAttachments] = useState<Record<string, unknown>[]>([]);
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const attachmentPickerRef = useRef<HTMLDivElement>(null);
  const [publishing, setPublishing] = useState(false);
  const [visibility, setVisibility] = useState<"public" | "followers">("public");
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editingCaption, setEditingCaption] = useState("");
  const [location, setLocation] = useState("");
  const [viewer, setViewer] = useState<{ items: ViewerItem[]; index: number } | null>(null);
  const [reportPostId, setReportPostId] = useState<string | null>(null);
  const [postMenu, setPostMenu] = useState<{ postId: string; at: { x: number; y: number } } | null>(null);
  const [reposted, setReposted] = useState<Set<string>>(() => new Set());
  const query = useInfiniteQuery(socialFeedInfiniteQuery(tab));
  const refreshPosts = async () => {
    await queryClient.invalidateQueries({ queryKey: ["feed", "social"] });
    await queryClient.refetchQueries({ queryKey: ["feed", "social"], type: "active" });
  };
  useEffect(() => {
    window.localStorage.setItem("shalter.social-feed-tab", tab);
  }, [tab]);
  useEffect(() => {
    if (!attachmentMenuOpen) return;
    const close = (event: PointerEvent) => {
      if (!attachmentPickerRef.current?.contains(event.target as Node)) setAttachmentMenuOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [attachmentMenuOpen]);
  const stateQuery = useQuery({ ...socialStateQuery(section === "feed" ? "archive" : section), enabled: section !== "feed" });
  const posts = section === "feed" ? query.data?.pages.flatMap((page) => page.posts) ?? [] : stateQuery.data?.posts ?? [];
  const pickMedia = async (files: FileList | null) => {
    if (!files) return;
    try {
      const picked = [...files].slice(0, 10 - attachments.length);
      const uploaded = await Promise.all(picked.map(async (file) => {
        const kind = file.type.startsWith("video/") ? "video" : "image";
        const item = await uploadFile(file, kind);
        return { kind, url: item.url, name: item.name ?? file.name, mimeType: item.mimeType ?? file.type };
      }));
      setAttachments((current) => [...current, ...uploaded]);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Не удалось загрузить вложение", { error: true });
    }
  };
  const addStructuredAttachment = (kind: string, label: string) => {
    const title = window.prompt(label, "");
    if (!title?.trim()) return;
    setAttachments((current) => [...current, { kind, meta: { title: title.trim() } }]);
    setAttachmentMenuOpen(false);
  };
  const publish = async (event: React.FormEvent) => {
    event.preventDefault();
    if ((!caption.trim() && !attachments.length) || publishing) return;
    setPublishing(true);
    try {
      await createSocialPost({ caption, attachments, visibility, location: location.trim() ? { name: location.trim() } : null });
      setCaption("");
      setAttachments([]);
      setLocation("");
      await queryClient.invalidateQueries({ queryKey: ["feed", "social"] });
      await queryClient.refetchQueries({ queryKey: ["feed", "social", "infinite", tab], type: "active" });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Не удалось опубликовать запись", { error: true });
    } finally {
      setPublishing(false);
    }
  };
  return (
    <>
      <form className={styles.createPost} onSubmit={(event) => void publish(event)}>
        <textarea value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2200} placeholder="Что нового? Добавьте @упоминание или #хэштег" aria-label="Подпись публикации" />
        <div className={styles.socialMetaFields}><input value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Геолокация (необязательно)" aria-label="Геолокация публикации" /></div>
        {attachments.length ? <div className={styles.createAttachments}>{attachments.map((attachment, index) => <div className={styles.createAttachment} key={`${String(attachment.url ?? attachment.kind)}-${index}`}>{typeof attachment.url === "string" ? <img src={attachment.url} alt="" /> : <span className={styles.structuredAttachment}><Icon name={attachment.kind === "poll" ? "BarChart" : attachment.kind === "checklist" ? "CheckCheck" : attachment.kind === "location" ? "MapPin" : attachment.kind === "contact" ? "User" : "Sticker"} size={20} /><small>{String((attachment.meta as { title?: unknown } | undefined)?.title ?? attachment.kind ?? "Вложение")}</small></span>}<button type="button" aria-label="Удалить вложение" onClick={() => setAttachments((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button></div>)}</div> : null}
        <div className={styles.createActions}>
          <div ref={attachmentPickerRef} className={styles.attachmentPicker}>
            <button type="button" className={styles.mediaPicker} aria-label="Добавить вложение" onClick={() => setAttachmentMenuOpen((open) => !open)}><Icon name="Paperclip" size={16} /><span>Вложение</span></button>
            {attachmentMenuOpen ? <div className={styles.attachmentMenu} aria-label="Вложения публикации">
              <label><Icon name="Image" size={16} />Фото или видео<input type="file" accept="image/*,video/*" capture="environment" multiple onChange={(event) => { void pickMedia(event.target.files); event.currentTarget.value = ""; setAttachmentMenuOpen(false); }} /></label>
              <button type="button" onClick={() => addStructuredAttachment("poll", "Вопрос опроса")}><Icon name="BarChart" size={16} />Опрос</button>
              <button type="button" onClick={() => addStructuredAttachment("checklist", "Название чек-листа")}><Icon name="CheckCheck" size={16} />Чек-лист</button>
              <button type="button" onClick={() => addStructuredAttachment("location", "Название места")}><Icon name="MapPin" size={16} />Геолокация</button>
              <button type="button" onClick={() => addStructuredAttachment("contact", "Имя контакта")}><Icon name="User" size={16} />Контакт</button>
              <button type="button" onClick={() => addStructuredAttachment("sticker", "Описание стикера")}><Icon name="Sticker" size={16} />Стикер</button>
            </div> : null}
          </div>
          <select value={visibility} onChange={(event) => setVisibility(event.target.value as "public" | "followers")} aria-label="Видимость публикации"><option value="public">Для всех</option><option value="followers">Только подписчикам</option></select>
          <button type="submit" disabled={publishing || (!caption.trim() && !attachments.length)}>{publishing ? "Публикуем…" : "Опубликовать"}</button>
        </div>
      </form>
      <div className={styles.filters} aria-label="Разделы публикаций">
        {(["feed", "archive", "drafts", "deleted"] as const).map((value) => <button key={value} type="button" className={section === value ? styles.filterActive : ""} onClick={() => setSection(value)}>{value === "feed" ? "Лента" : value === "archive" ? "Архив" : value === "drafts" ? "Черновики" : "Недавно удалённые"}</button>)}
      </div>
      <div className={styles.feedHead}>
        <div><h2>Публикации</h2><span>{posts.length ? `${posts.length} публикаций` : "Ваша социальная лента"}</span></div>
        <div className={styles.tabs} role="tablist" aria-label="Режим социальной ленты">
          <button type="button" className={tab === "following" ? styles.tabActive : ""} onClick={() => setTab("following")}>Подписки</button>
          <button type="button" className={tab === "recommended" ? styles.tabActive : ""} onClick={() => setTab("recommended")}>Рекомендации</button>
        </div>
      </div>
      {query.isPending ? <div className={styles.empty}>Загружаем публикации…</div> : posts.length ? <div className={styles.posts}>
        {posts.map((post) => <article key={post.id} className={styles.post}>
          <div className={styles.postHeader}>
          <div className={styles.postAuthor} role="button" tabIndex={0} onClick={() => void navigate(`/social-profile/${encodeURIComponent(post.author.id)}`)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void navigate(`/social-profile/${encodeURIComponent(post.author.id)}`); } }}>
            <Avatar name={post.author.name} color={post.author.avatarColor} image={post.author.avatarImage} emoji={post.author.avatarEmoji} size={44} />
            <span className={styles.authorText}><strong>{post.author.name}</strong><small>{post.author.username ? `@${post.author.username}` : "Пользователь"}</small></span>
          </div>
            {post.author.id !== me.id && !post.followingAuthor ? <button type="button" className={styles.followPill} onClick={() => void followSocialUser(post.author.id, true).then(() => refreshPosts())}>Подписаться</button> : null}
            <button type="button" className={styles.postMenuButton} aria-label="Действия с публикацией" onClick={(event) => { event.stopPropagation(); setPostMenu({ postId: post.id, at: { x: event.clientX, y: event.clientY } }); }}><Icon name="MoreVertical" size={20} /></button>
          </div>
          {editingPostId === post.id ? <form className={styles.editPost} onSubmit={(event) => { event.preventDefault(); void updateSocialPost(post.id, { caption: editingCaption, attachments: post.attachments, visibility: post.visibility, draft: false }).then(() => { setEditingPostId(null); return refreshPosts(); }); }}><textarea value={editingCaption} onChange={(event) => setEditingCaption(event.target.value)} maxLength={2200} aria-label="Редактировать подпись" /><div><button type="submit">Сохранить</button><button type="button" onClick={() => setEditingPostId(null)}>Отмена</button></div></form> : null}
          <div className={styles.postBody}><p><RichCaption text={post.caption} onMention={(name) => void navigate(`/u/${encodeURIComponent(name)}`)} onHashtag={(tag) => void navigate(`/explore?q=${encodeURIComponent(tag)}`)} /></p>{post.hashtags?.length ? <div className={styles.hashtags}>{post.hashtags.map((tag) => <a key={tag} href={`/explore?q=${encodeURIComponent(tag)}`} onClick={(event) => { event.preventDefault(); void navigate(`/explore?q=${encodeURIComponent(tag)}`); }}>#{tag}</a>)}</div> : null}{post.location ? <small className={styles.location}>📍 {String((post.location as { name?: string }).name ?? "")}</small> : null}<SocialAttachments attachments={post.attachments} onOpen={(index) => setViewer({ items: post.attachments.flatMap((item) => typeof item.url === "string" ? [{ kind: String(item.kind) === "video" ? "video" : "image", url: item.url, name: typeof item.name === "string" ? item.name : "Медиа" } as ViewerItem] : []), index })} /></div>
          <div className={styles.actions}>
            <button type="button" className={post.liked ? styles.actionActive : ""} aria-pressed={post.liked} aria-label={post.liked ? "Убрать лайк" : "Поставить лайк"} onClick={() => void toggleSocialLike(post.id).then(() => refreshPosts())}><Icon name="Heart" size={20} /><span>{post.likeCount}</span></button>
            <button type="button" className={commentPostId === post.id ? styles.actionActive : ""} aria-pressed={commentPostId === post.id} aria-label="Открыть комментарии" onClick={() => setCommentPostId((current) => current === post.id ? null : post.id)}><Icon name="MessageCircle" size={20} /><span>{post.commentCount}</span></button>
            <button type="button" className={post.saved ? styles.actionActive : ""} aria-pressed={post.saved} aria-label={post.saved ? "Убрать из сохранённых" : "Сохранить"} onClick={() => void toggleSocialSave(post.id).then(() => refreshPosts())}><Icon name="Bookmark" size={20} /></button>
            <button type="button" aria-label="Добавить в коллекцию" onClick={() => { const name = window.prompt("Название коллекции"); if (!name?.trim()) return; void createSocialCollection(name).then((result) => addToSocialCollection((result as { collection: { id: string } }).collection.id, post.id, true)).then(() => void queryClient.invalidateQueries({ queryKey: ["feed", "social"] })); }}>Коллекция</button>
            <button type="button" className={reposted.has(post.id) ? styles.actionActive : ""} aria-pressed={reposted.has(post.id)} aria-label="Репост" onClick={() => void repostSocialPost(post.id).then(() => { setReposted((current) => new Set(current).add(post.id)); return refreshPosts(); })}>Репост</button>
            <button type="button" aria-label="Отправить в чат" onClick={() => openSharePayload({ text: post.caption || "Публикация Shalter", url: `${window.location.origin}/feed?post=${encodeURIComponent(post.id)}`, file: null })}>Отправить</button>
            {post.author.id !== me.id ? <button type="button" aria-label="Пожаловаться на публикацию" onClick={() => setReportPostId(post.id)}>Пожаловаться</button> : null}
          </div>
          {commentPostId === post.id ? <SocialComments postId={post.id} viewerId={me.id} /> : null}
        </article>)}
        {query.hasNextPage ? <button type="button" className={styles.loadMore} onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>{query.isFetchingNextPage ? "Загружаем…" : "Показать ещё"}</button> : null}
      </div> : <div className={styles.emptyState}><h3>Социальная лента пока пуста</h3><p>Подпишитесь на пользователей или создайте первую публикацию.</p></div>}
      {viewer ? <MediaViewer items={viewer.items} index={viewer.index} onClose={() => setViewer(null)} /> : null}
      {postMenu ? (() => {
        const selected = posts.find((post) => post.id === postMenu.postId);
        if (!selected) return null;
        const items: MenuItem[] = selected.author.id === me.id
          ? [
              { label: selected.status === "draft" ? "Продолжить редактирование" : "Изменить публикацию", icon: "Edit", onClick: () => { setEditingPostId(selected.id); setEditingCaption(selected.caption); } },
              ...(section === "feed" && selected.status === "published" ? ([{ label: selected.pinned ? "Открепить" : "Закрепить", icon: "Pin", onClick: () => void pinSocialPost(selected.id, !selected.pinned).then(() => refreshPosts()) }, { label: "Архивировать", icon: "Archive", onClick: () => void archiveSocialPost(selected.id, true).then(() => refreshPosts()) }] satisfies MenuItem[]) : []),
              ...(section === "archive" || section === "deleted" ? ([{ label: "Восстановить", icon: "RotateCw", onClick: () => void restoreSocialPost(selected.id).then(() => refreshPosts()) }] satisfies MenuItem[]) : []),
              { label: "Удалить публикацию", icon: "Trash", danger: true, onClick: () => { if (window.confirm("Удалить публикацию?")) void deleteSocialPost(selected.id).then(() => refreshPosts()); } },
            ]
          : [
              { label: "Поделиться публикацией", icon: "Share", onClick: () => openSharePayload({ text: selected.caption || "Публикация Shalter", url: `${window.location.origin}/feed?post=${encodeURIComponent(selected.id)}`, file: null }) },
              { label: "Пожаловаться", icon: "Info", danger: true, onClick: () => setReportPostId(selected.id) },
            ];
        return <Menu at={postMenu.at} label="Действия с публикацией" items={items} onClose={() => setPostMenu(null)} />;
      })() : null}
      {reportPostId ? <ReportDialog target={{ type: "social_post", id: reportPostId }} targetLabel="публикацию" onClose={() => setReportPostId(null)} /> : null}
    </>
  );
}

function SocialComments({ postId, viewerId }: { postId: string; viewerId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const query = useQuery(socialCommentsQuery(postId));
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    try {
      await createSocialComment(postId, text.trim(), replyTo);
      setText("");
      setReplyTo(null);
      await queryClient.invalidateQueries({ queryKey: socialCommentsQuery(postId).queryKey });
      await queryClient.invalidateQueries({ queryKey: ["feed", "social"] });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Не удалось отправить комментарий", { error: true });
    }
  };
  const saveEdit = async (event: React.FormEvent, commentId: string) => {
    event.preventDefault();
    if (!editingText.trim()) return;
    try {
      await updateSocialComment(postId, commentId, editingText.trim());
      setEditingId(null);
      setEditingText("");
      await queryClient.invalidateQueries({ queryKey: socialCommentsQuery(postId).queryKey });
      await queryClient.invalidateQueries({ queryKey: ["feed", "social"] });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Не удалось изменить комментарий", { error: true });
    }
  };
  const comments = query.data?.comments ?? [];
  const roots = comments.filter((comment) => !comment.parentId);
  const children = (id: string) => comments.filter((comment) => comment.parentId === id);
  const renderComment = (comment: (typeof comments)[number], nested = false) => <div key={comment.id} className={`${styles.comment} ${nested ? styles.commentReply : ""}`}>
    <div className={styles.commentText}><strong>{comment.author.name}</strong>{editingId === comment.id ? <form className={styles.commentEdit} onSubmit={(event) => void saveEdit(event, comment.id)}><input value={editingText} onChange={(event) => setEditingText(event.target.value)} maxLength={1000} autoFocus /><button type="submit">Сохранить</button><button type="button" onClick={() => setEditingId(null)}>Отмена</button></form> : <p><RichCaption text={comment.text} onMention={(name) => void navigate(`/u/${encodeURIComponent(name)}`)} onHashtag={(tag) => void navigate(`/explore?q=${encodeURIComponent(tag)}`)} /></p>}</div>
    <div className={styles.commentActions}>
      <button type="button" onClick={() => void toggleSocialCommentLike(postId, comment.id).then(() => void queryClient.invalidateQueries({ queryKey: socialCommentsQuery(postId).queryKey }))}>{comment.liked ? "♥" : "♡"} {comment.likeCount || ""}</button>
      <button type="button" onClick={() => { setReplyTo(comment.id); setText(comment.author.username ? `@${comment.author.username} ` : ""); }}>Ответить</button>
      {comment.author.id === viewerId ? <><button type="button" onClick={() => { setEditingId(comment.id); setEditingText(comment.text); }}>Изменить</button><button type="button" className={styles.commentDanger} onClick={() => { if (!window.confirm("Удалить комментарий?")) return; void deleteSocialComment(postId, comment.id).then(async () => { await queryClient.invalidateQueries({ queryKey: socialCommentsQuery(postId).queryKey }); await queryClient.invalidateQueries({ queryKey: ["feed", "social"] }); }).catch((error: unknown) => toast(error instanceof Error ? error.message : "Не удалось удалить комментарий", { error: true })); }}>Удалить</button></> : null}
    </div>
    {children(comment.id).map((reply) => renderComment(reply, true))}
  </div>;
  return <section className={styles.comments} aria-label="Комментарии">
    {query.isPending ? <div className={styles.commentLoading}>Загружаем комментарии…</div> : roots.map((comment) => renderComment(comment))}
    {!query.isPending && !comments.length ? <div className={styles.commentLoading}>Пока нет комментариев</div> : null}
    {replyTo ? <div className={styles.replying}>Ответ на комментарий <button type="button" onClick={() => setReplyTo(null)}>Отменить</button></div> : null}
    <form className={styles.commentForm} onSubmit={(event) => void submit(event)}>
      <input value={text} onChange={(event) => setText(event.target.value)} placeholder={replyTo ? "Ответить на комментарий…" : "Добавить комментарий…"} maxLength={1000} aria-label="Текст комментария" />
      <button type="submit" disabled={!text.trim()}>Отправить</button>
    </form>
  </section>;
}


function SocialAttachments({ attachments, onOpen }: { attachments: Record<string, unknown>[]; onOpen?: (index: number) => void }) {
  const media = attachments.filter((attachment) => typeof attachment.url === "string");
  const extras = attachments.filter((attachment) => typeof attachment.url !== "string");
  return <div className={media.length > 1 ? `${styles.mediaGrid} ${media.length === 2 ? styles.mediaGridTwo : ""}` : styles.attachments} aria-label={`${media.length} медиа`}>
    {media.map((attachment, index) => <button key={`${attachment.url}-${index}`} type="button" className={styles.mediaButton} onClick={() => onOpen?.(index)}>
      {String(attachment.kind) === "video" ? <video className={styles.media} src={String(attachment.url)} muted playsInline preload="metadata" /> : <img className={styles.media} src={String(attachment.url)} alt={typeof attachment.name === "string" ? attachment.name : `Медиа ${index + 1}`} loading="lazy" />}
    </button>)}
    {media.length > 1 ? <span className={styles.carouselCount}>{media.length}</span> : null}
    {extras.map((attachment, index) => <div className={styles.structuredPostAttachment} key={`${String(attachment.kind)}-${index}`}><Icon name={attachment.kind === "poll" ? "BarChart" : attachment.kind === "checklist" ? "CheckCheck" : attachment.kind === "location" ? "MapPin" : attachment.kind === "contact" ? "User" : "Sticker"} size={18} /><span>{String((attachment.meta as { title?: unknown } | undefined)?.title ?? attachment.kind ?? "Вложение")}</span></div>)}
  </div>;
}

function Attachments({ attachments }: { attachments: Message["attachments"] }) {
  if (!attachments?.length) return null;
  const media = attachments.filter((attachment) => ["image", "video"].includes(String((attachment as { kind?: string }).kind)));
  const others = attachments.filter((attachment) => !["image", "video"].includes(String((attachment as { kind?: string }).kind)));
  return (
    <div className={styles.attachments}>
      {media.map((raw, index) => {
        const attachment = raw as { kind?: string; url?: string; thumbUrl?: string; posterUrl?: string; name?: string };
        if (!attachment.url) return null;
        return attachment.kind === "video" ? <video key={`${attachment.url}-${index}`} className={styles.media} src={attachment.url} poster={attachment.posterUrl ?? attachment.thumbUrl} controls playsInline preload="metadata" /> : <img key={`${attachment.url}-${index}`} className={styles.media} src={attachment.url} alt={attachment.name ?? "Вложение"} loading="lazy" />;
      })}
      {others.length ? <div className={styles.otherAttachments}>{others.map((raw, index) => { const attachment = raw as { kind?: string; name?: string }; return <span key={index}><Icon name={attachment.kind === "voice" || attachment.kind === "audio" ? "Mic" : "Paperclip"} size={17} />{attachment.name ?? attachment.kind ?? "Вложение"}</span>; })}</div> : null}
    </div>
  );
}
