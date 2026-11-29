import { socialExploreBody } from "@shalter/shared/schemas/social";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";

import { http } from "@/shared/api";
import { Avatar, Icon } from "@/shared/ui";

import { clearSocialSearchHistory, socialSearchHistoryQuery } from "../api/explore";

import styles from "./explore-view.module.css";

const exploreQuery = (query: string) => ({
  queryKey: ["social", "explore", query],
  queryFn: async ({ signal }: { signal: AbortSignal }) => socialExploreBody.parse(await http.get(`/api/social/explore${query ? `?q=${encodeURIComponent(query)}` : ""}`, signal)),
  staleTime: 20_000,
});

export function ExploreView() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { const timer = window.setTimeout(() => setQuery(search.trim()), 250); return () => window.clearTimeout(timer); }, [search]);
  const result = useQuery(exploreQuery(query));
  const history = useQuery(socialSearchHistoryQuery());
  return <div className={styles.view}>
    <header className={styles.header}><button type="button" aria-label="Назад" onClick={() => void navigate("/feed")}><Icon name="ChevronLeft" size={20} /></button><h1>Explore</h1></header>
    <div className={styles.content}>
      <label className={styles.search}><Icon name="Search" size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Поиск людей и публикаций" aria-label="Поиск в Explore" /></label>
      {history.data?.queries.length && !query ? <section className={styles.history}><div className={styles.sectionHead}><h2>Недавние запросы</h2><button type="button" onClick={() => void clearSocialSearchHistory().then(() => void history.refetch())}>Очистить</button></div><div>{history.data.queries.map((item) => <button key={item.query} type="button" onClick={() => { setSearch(item.query); setQuery(item.query); }}>{item.query}</button>)}</div></section> : null}
      {result.isPending ? <div className={styles.empty}>Загрузка…</div> : <>
        {result.data?.users.length ? <section><h2>Пользователи</h2><div className={styles.users}>{result.data.users.map((user) => <button key={user.id} type="button" onClick={() => void navigate(`/social-profile/${user.id}`)}><Avatar name={user.name} color={user.avatarColor} image={user.avatarImage} emoji={user.avatarEmoji} size={42} /><span><strong>{user.name}</strong><small>{user.username ? `@${user.username}` : "Пользователь"}</small></span></button>)}</div></section> : null}
        <section><div className={styles.sectionHead}><h2>{query ? "Публикации" : "Популярное"}</h2><span>{result.data?.posts.length ?? 0}</span></div><div className={styles.grid}>{result.data?.posts.map((post) => { const media = post.attachments.find((item) => typeof item.url === "string"); return <button key={post.id} type="button" className={styles.tile} onClick={() => void navigate(`/feed?post=${post.id}`)}>{media?.url ? <img src={String(media.url)} alt={post.caption || "Публикация"} loading="lazy" /> : <span>{post.caption || "Публикация"}</span>}<small>♥ {post.likeCount} · 💬 {post.commentCount}</small></button>; })}</div>{!result.data?.posts.length ? <div className={styles.empty}>{query ? "Ничего не найдено" : "Популярных публикаций пока нет"}</div> : null}</section>
      </>}
    </div>
  </div>;
}
