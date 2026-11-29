import { socialProfileBody, socialReelsBody } from "@shalter/shared/schemas/social";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";

import { useOpenDm } from "@/features/open-profile";
import { openSharePayload } from "@/features/share-inbox";

import { GiftShelf, openGiftShop } from "@/entities/gift";
import { ReportDialog } from "@/entities/report";
import { useSession } from "@/entities/session";
import { sessionQueries } from "@/entities/session";
import { userQueries } from "@/entities/user";

import { http } from "@/shared/api";
import { errorText } from "@/shared/lib/error-text";
import { Avatar, Icon, MediaViewer, toast,type ViewerItem } from "@/shared/ui";

import { followProfile, profileUsersQuery, setProfileBlocked } from "../api/social-profile";

import styles from "./social-profile-view.module.css";

export function SocialProfileView() {
  const { userId = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = useSession();
  const openDm = useOpenDm();
  const [tab, setTab] = useState<"posts" | "reels" | "reposts" | "highlights" | "followers" | "following" | "gifts">("posts");
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [postViewer, setPostViewer] = useState<{ items: ViewerItem[]; index: number } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const profile = useQuery({ queryKey: ["social", "profile", userId], enabled: Boolean(userId), queryFn: async ({ signal }) => socialProfileBody.parse(await http.get(`/api/social/profiles/${encodeURIComponent(userId)}`, signal)) });
  // Старый профиль уже содержит приватность, подарки, контакты и дополнительные
  // данные. Читаем его как источник этих полей, но показываем их внутри нового
  // Instagram-профиля, чтобы не возвращать пользователя в старую панель.
  const legacyProfile = useQuery({ ...userQueries.profile(userId), enabled: Boolean(userId) });
  const follow = useMutation({ mutationFn: (following: boolean) => followProfile(userId, following), onSuccess: async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: ["social", "profile", userId] }), queryClient.invalidateQueries({ queryKey: ["feed", "social"] })]); await queryClient.refetchQueries({ queryKey: ["feed", "social"], type: "active" }); } });
  const people = useQuery({ ...profileUsersQuery(userId, tab === "following" ? "following" : "followers"), enabled: tab !== "posts" });
  const reels = useQuery({ queryKey: ["social", "reels"], enabled: tab === "reels", queryFn: async ({ signal }) => socialReelsBody.parse(await http.get("/api/social/reels", signal)) });
  const highlights = useQuery({
    queryKey: ["stories", "highlights", userId],
    enabled: tab === "highlights",
    queryFn: async ({ signal }) => {
      const response = await http.get(`/api/stories/user/${encodeURIComponent(userId)}/highlights`, signal) as { highlights: { id: string; title: string; coverUrl: string | null; itemCount: number }[] };
      return response.highlights;
    },
  });
  if (profile.isPending) return <div className={styles.empty}>Загрузка профиля…</div>;
  if (!profile.data) return <div className={styles.empty}>Профиль не найден</div>;
  const { user, posts } = profile.data;
  const oldUser = legacyProfile.data?.user;
  const relationLabel: Record<string, string> = { single: "Свободен(а)", dating: "В отношениях", interested: "Интересуюсь знакомствами", married: "Женат / замужем", complicated: "Всё сложно", searching: "В поиске" };
  const isSelf = session.data?.user?.id === user.id;
  const share = () => openSharePayload({ text: `Профиль ${user.name}`, url: `${window.location.origin}/social-profile/${encodeURIComponent(user.id)}`, file: null });
  const toggleBlock = async () => {
    const blocked = Boolean(session.data?.user?.blockedUserIds.includes(user.id));
    try {
      await setProfileBlocked(user.id, !blocked);
      queryClient.setQueryData(sessionQueries.current().queryKey, (current) => current?.user ? { ...current, user: { ...current.user, blockedUserIds: !blocked ? [...current.user.blockedUserIds, user.id] : current.user.blockedUserIds.filter((id) => id !== user.id) } } : current);
      setMoreOpen(false);
    } catch (error) {
      toast(errorText(error, "Не удалось изменить блокировку"), { error: true });
    }
  };
  return <div className={styles.view}>
    <header className={styles.header}><button type="button" aria-label="Назад" onClick={() => void navigate(-1)}><Icon name="ChevronLeft" size={20} /></button><h1>Профиль</h1><div className={styles.headerActions}><button type="button" aria-label="Отправить профиль в чат" onClick={share}><Icon name="Share" size={18} /></button><button type="button" aria-label="Дополнительные действия" onClick={() => setMoreOpen((open) => !open)}><Icon name="More" size={19} /></button></div></header>
    <main className={styles.content}>
      <section className={styles.identity}>
        <Avatar name={user.name} color={user.avatarColor} image={user.avatarImage} emoji={user.avatarEmoji} size={88} onClick={user.avatarImage && !user.avatarImage.startsWith("video:") ? () => setAvatarOpen(true) : undefined} />
        <div className={styles.info}><h2>{user.name}</h2><span>{user.username ? `@${user.username}` : "Пользователь"}</span>{user.bio ? <p className={styles.bio}>{user.bio}</p> : null}{user.relationshipStatus ? <p className={styles.relationship}>{relationLabel[user.relationshipStatus]}</p> : null}<div className={styles.stats}><b>{profile.data.postCount}<small>публикаций</small></b><b>{profile.data.followerCount}<small>подписчиков</small></b><b>{profile.data.followingCount}<small>подписок</small></b></div></div>
        <div className={styles.profileActions}>{isSelf ? <button className={styles.following} type="button" onClick={() => void navigate("/settings/profile")}>Редактировать профиль</button> : <><button className={profile.data.following ? styles.following : styles.follow} type="button" disabled={follow.isPending} onClick={() => follow.mutate(!profile.data.following)}>{profile.data.following ? "Вы подписаны" : "Подписаться"}</button><button className={styles.following} type="button" onClick={() => void openDm(user, { replace: false })}><Icon name="MessageSquare" size={16} />Написать</button><button className={styles.giftButton} type="button" onClick={() => openGiftShop({ recipient: { id: user.id, name: user.name } })}><Icon name="Gift" size={16} />Подарок</button></>}<button className={styles.shareProfile} type="button" onClick={share}>Поделиться</button></div>
      </section>
      {user.profileLinks?.length ? <div className={styles.profileLinks}>{user.profileLinks.map((link) => <a key={`${link.title}-${link.target}`} href={link.target.startsWith("http") ? link.target : `/${link.target.replace(/^@/, "")}`} target={link.target.startsWith("http") ? "_blank" : undefined} rel="noreferrer"><Icon name="Link" size={14} />{link.title}</a>)}</div> : null}
      <nav className={styles.profileTabs} aria-label="Разделы профиля"><button type="button" className={tab === "posts" ? styles.activeTab : ""} onClick={() => setTab("posts")}>Публикации</button><button type="button" className={tab === "reels" ? styles.activeTab : ""} onClick={() => setTab("reels")}>Reels</button><button type="button" className={tab === "reposts" ? styles.activeTab : ""} onClick={() => setTab("reposts")}>Репосты</button><button type="button" className={tab === "highlights" ? styles.activeTab : ""} onClick={() => setTab("highlights")}>Highlights</button><button type="button" className={tab === "gifts" ? styles.activeTab : ""} onClick={() => setTab("gifts")}>Подарки</button><button type="button" className={tab === "followers" ? styles.activeTab : ""} onClick={() => setTab("followers")}>Подписчики {profile.data.followerCount}</button><button type="button" className={tab === "following" ? styles.activeTab : ""} onClick={() => setTab("following")}>Подписки {profile.data.followingCount}</button></nav>
      {tab === "posts" || tab === "reposts" ? <section><h2 className={styles.sectionTitle}>{tab === "reposts" ? "Репосты" : "Публикации"}</h2>{profile.data.private && !profile.data.canView ? <div className={styles.empty}>🔒 Это закрытый аккаунт. Подпишитесь, чтобы видеть публикации.</div> : <div className={styles.grid}>{posts.filter((post) => tab === "posts" ? !post.repostOfId : Boolean(post.repostOfId)).map((post) => { const media = post.attachments.flatMap((item) => typeof item.url === "string" ? [{ kind: String(item.kind) === "video" ? "video" : "image", url: String(item.url), name: post.caption || "Публикация" } as ViewerItem] : []); return <button key={post.id} className={styles.tile} type="button" onClick={() => media.length ? setPostViewer({ items: media, index: 0 }) : void navigate(`/feed?post=${post.id}`)}>{media[0]?.url ? <img src={media[0].url} alt={post.caption || "Публикация"} loading="lazy" /> : <span>{post.caption || "Публикация"}</span>}{post.attachments.length > 1 ? <i aria-label={`${post.attachments.length} фото`} className={styles.carouselMark}>{post.attachments.length}</i> : null}<small>♥ {post.likeCount} · 💬 {post.commentCount}</small></button>; })}</div>}{!posts.filter((post) => tab === "posts" ? !post.repostOfId : Boolean(post.repostOfId)).length && !(profile.data.private && !profile.data.canView) ? <div className={styles.empty}>{tab === "reposts" ? "Репостов пока нет" : "Публикаций пока нет"}</div> : null}</section> : tab === "gifts" ? <section><h2 className={styles.sectionTitle}>Подарки</h2>{oldUser ? <GiftShelf user={oldUser} isSelf={isSelf} /> : <div className={styles.empty}>Загрузка подарков…</div>}</section> : tab === "reels" ? <section><h2 className={styles.sectionTitle}>Reels</h2><div className={styles.grid}>{reels.data?.reels.filter((reel) => reel.author.id === userId).map((reel) => <button key={reel.id} className={styles.tile} type="button" onClick={() => void navigate(`/reels?reel=${reel.id}`)}>{reel.coverUrl ? <img src={reel.coverUrl} alt={reel.caption || "Reel"} loading="lazy" /> : <span>{reel.caption || "Reel"}</span>}<small>▶ {reel.views}</small></button>)}</div>{reels.isPending ? <div className={styles.empty}>Загрузка…</div> : null}</section> : tab === "highlights" ? <section><h2 className={styles.sectionTitle}>Highlights</h2><div className={styles.highlights}>{highlights.data?.map((highlight) => <div key={highlight.id} className={styles.highlight}><div className={styles.highlightCover}>{highlight.coverUrl ? <img src={highlight.coverUrl} alt="" /> : <span>◉</span>}</div><strong>{highlight.title}</strong><small>{highlight.itemCount} историй</small></div>)}</div>{highlights.isPending ? <div className={styles.empty}>Загрузка…</div> : null}</section> : <section className={styles.people}>{people.isPending ? <div className={styles.empty}>Загрузка…</div> : people.data?.users.map((person) => <button key={person.id} type="button" onClick={() => void navigate(`/social-profile/${person.id}`)}><Avatar name={person.name} color={person.avatarColor} image={person.avatarImage} emoji={person.avatarEmoji} size={42} /><span><strong>{person.name}</strong><small>{person.username ? `@${person.username}` : "Пользователь"}</small></span></button>)}</section>}
    </main>
    {moreOpen ? <div className={styles.moreMenu} role="menu"><button type="button" onClick={() => { share(); setMoreOpen(false); }}><Icon name="Share" size={16} />Поделиться профилем</button>{!isSelf ? <><button type="button" onClick={() => { openGiftShop({ recipient: { id: user.id, name: user.name } }); setMoreOpen(false); }}><Icon name="Gift" size={16} />Отправить подарок</button><button type="button" onClick={() => { setReportOpen(true); setMoreOpen(false); }}><Icon name="Info" size={16} />Пожаловаться</button><button type="button" onClick={() => void toggleBlock()}><Icon name="Lock" size={16} />{session.data?.user?.blockedUserIds.includes(user.id) ? "Разблокировать" : "Заблокировать"}</button></> : null}</div> : null}
    {reportOpen ? <ReportDialog target={{ type: "user", id: user.id }} targetLabel={user.name} onClose={() => { setReportOpen(false); setMoreOpen(false); }} /> : null}
      {avatarOpen && user.avatarImage ? <MediaViewer items={[{ kind: "image", url: user.avatarImage, name: user.name }]} index={0} onClose={() => setAvatarOpen(false)} /> : null}
      {postViewer ? <MediaViewer items={postViewer.items} index={postViewer.index} onClose={() => setPostViewer(null)} /> : null}
  </div>;
}
