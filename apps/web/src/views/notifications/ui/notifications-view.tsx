import { socialNotificationsBody } from "@shalter/shared/schemas/social";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";

import { http, useWsEvent } from "@/shared/api";
import { Avatar, Icon } from "@/shared/ui";

import styles from "./notifications-view.module.css";

export function NotificationsView() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["social", "notifications"], queryFn: async ({ signal }) => socialNotificationsBody.parse(await http.get("/api/social/notifications", signal)) });
  useWsEvent("social:notification", () => void client.invalidateQueries({ queryKey: ["social", "notifications"] }));
  const markAll = async () => { await http.post("/api/social/notifications/read", {}); await query.refetch(); };
  return <div className={styles.view}><header className={styles.header}><button type="button" aria-label="Назад" onClick={() => void navigate(-1)}><Icon name="ChevronLeft" size={20} /></button><h1>Уведомления</h1><button type="button" onClick={() => void markAll()}>Прочитать всё</button></header><main className={styles.list}>{query.isPending ? <div className={styles.empty}>Загрузка…</div> : query.data?.notifications.map((item) => <button key={item.id} className={`${styles.item} ${item.readAt ? "" : styles.unread}`} type="button" onClick={() => { void http.post("/api/social/notifications/read", { id: item.id }); if (item.postId) void navigate(`/feed?post=${item.postId}`); else if (item.storyId) void navigate("/"); }}><Avatar name={item.actor.name} color={item.actor.avatarColor} image={item.actor.avatarImage} emoji={item.actor.avatarEmoji} size={42} /><span><strong>{item.actor.name}</strong><small>{item.text}</small><time>{new Date(item.createdAt).toLocaleString("ru-RU")}</time></span></button>)}{!query.data?.notifications.length ? <div className={styles.empty}>Новых уведомлений нет</div> : null}</main></div>;
}
