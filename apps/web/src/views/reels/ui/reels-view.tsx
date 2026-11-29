import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { openSharePayload } from "@/features/share-inbox";

import { uploadFile } from "@/shared/api";
import { Avatar, Icon } from "@/shared/ui";

import { createReel, reelsQuery, viewReel } from "../api/reels";

import styles from "./reels-view.module.css";

export function ReelsView() {
  const queryClient = useQueryClient();
  const query = useInfiniteQuery(reelsQuery);
  const videoRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [audioUrl, setAudioUrl] = useState("");
  const [subtitles, setSubtitles] = useState("");
  const [busy, setBusy] = useState(false);
  const upload = async (file: File, kind: "video" | "image") => (await uploadFile(file, kind)).url;
  const publish = async () => { if (!videoUrl || busy) return; setBusy(true); try { await createReel({ videoUrl, coverUrl, caption, audioUrl: audioUrl || null, subtitles: subtitles || null }); setVideoUrl(null); setCoverUrl(null); setCaption(""); setAudioUrl(""); setSubtitles(""); await queryClient.invalidateQueries({ queryKey: reelsQuery.queryKey }); } finally { setBusy(false); } };
  const reels = query.data?.pages.flatMap((page) => page.reels) ?? [];
  const fullscreen = async (element: HTMLVideoElement) => { if (document.fullscreenElement) await document.exitFullscreen(); else await element.requestFullscreen?.(); };
  return <div className={styles.view}>
    <header className={styles.header}><div><span className={styles.eyebrow}>Shalter</span><h1>Reels</h1></div><Icon name="Play" size={22} /></header>
    <section className={styles.creator}><div className={styles.creatorTitle}>Создать Reel</div><div className={styles.creatorFields}><label>Видео<input ref={videoRef} type="file" accept="video/*" capture="environment" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, "video").then(setVideoUrl); }} /></label><label>Обложка<input ref={coverRef} type="file" accept="image/*" capture="environment" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, "image").then(setCoverUrl); }} /></label></div><input value={caption} onChange={(event) => setCaption(event.target.value)} placeholder="Подпись" aria-label="Подпись Reel" /><input value={audioUrl} onChange={(event) => setAudioUrl(event.target.value)} placeholder="URL звука (необязательно)" aria-label="Звук Reel" /><textarea value={subtitles} onChange={(event) => setSubtitles(event.target.value)} placeholder="Субтитры (VTT/SRT, необязательно)" aria-label="Субтитры Reel" /><button type="button" disabled={!videoUrl || busy} onClick={() => void publish()}>{busy ? "Публикуем…" : videoUrl ? "Опубликовать Reel" : "Выберите видео"}</button></section>
    <main className={styles.feed}>{query.isPending ? <div className={styles.empty}>Загрузка Reels…</div> : reels.map((reel) => <article key={reel.id} className={styles.reel}><video className={styles.video} src={reel.videoUrl} poster={reel.coverUrl ?? undefined} controls playsInline onPlay={() => void viewReel(reel.id)} /><div className={styles.overlay}><div className={styles.author}><Avatar name={reel.author.name} color={reel.author.avatarColor} image={reel.author.avatarImage} emoji={reel.author.avatarEmoji} size={36} /><strong>{reel.author.name}</strong></div><p>{reel.caption}</p>{reel.audioUrl ? <small>♫ Оригинальный звук</small> : null}{reel.subtitles ? <small>CC Субтитры</small> : null}<small>▶ {reel.views}</small><div className={styles.reelActions}><button type="button" onClick={(event) => void fullscreen(event.currentTarget.closest("article")?.querySelector("video") as HTMLVideoElement)} aria-label="Полный экран">⛶</button><button type="button" onClick={() => openSharePayload({ text: reel.caption || "Reel Shalter", url: `${window.location.origin}/reels?reel=${encodeURIComponent(reel.id)}`, file: null })} aria-label="Отправить в чат">↗</button></div></div></article>)}{query.hasNextPage ? <button type="button" className={styles.more} onClick={() => void query.fetchNextPage()}>Загрузить ещё</button> : null}</main>
  </div>;
}
