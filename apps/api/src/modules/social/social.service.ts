import { Injectable } from "@nestjs/common";
import { ApiError } from "../../common/errors/api-error.js";
import { genId } from "../../common/lib/gen-id.js";
import { isSafeUrl, push } from "../../legacy/legacy.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { publicUser } from "../users/lib/user.presenter.js";
import { UsersRepository } from "../users/users.repository.js";
import { UserSettingsService } from "../users/user-settings.service.js";
import type { User } from "../users/model/domain.js";
import { SocialRepository, type SocialCommentRow, type SocialPostRow } from "./social.repository.js";
import type { CreateSocialCommentDto, CreateSocialPostDto, CreateSocialReelDto } from "@shalter/shared/schemas/social";

@Injectable()
export class SocialService {
  public constructor(private readonly social: SocialRepository, private readonly users: UsersRepository, private readonly settings: UserSettingsService, private readonly realtime: RealtimeService) {}

  public feed(uid: string, tab: "following" | "recommended", cursor?: string) {
    const rows = this.social.listPosts(uid, tab, 20, cursor);
    return { posts: rows.filter((row) => this.canSee(row, uid)).map((row) => this.postView(row, uid)), nextCursor: rows.length === 20 ? rows[rows.length - 1]!.createdAt : null };
  }
  public explore(uid: string, query = "", cursor?: string) {
    const cleanQuery = query.trim();
    if (cleanQuery) this.social.recordSearch(uid, cleanQuery.toLowerCase(), new Date().toISOString());
    const users = cleanQuery ? this.users.search(cleanQuery, 12).filter((user) => user.id !== uid).map(publicUser) : [];
    const rows = this.social.explorePosts(uid, 24, cursor, cleanQuery).filter((row) => this.canSee(row, uid));
    return { users, posts: rows.map((row) => this.postView(row, uid)), nextCursor: rows.length === 24 ? rows[rows.length - 1]!.createdAt : null };
  }
  public searchHistory(uid: string) { return { queries: this.social.searchHistory(uid) }; }
  public notifications(uid: string) { return { notifications: this.social.notifications(uid).map((row) => ({ id: row.id, type: row.type, actor: publicUser(this.author(row.actorId)), postId: row.postId, storyId: row.storyId, text: row.text, readAt: row.readAt, createdAt: row.createdAt })), unreadCount: this.social.unreadNotifications(uid) }; }
  public markNotificationsRead(uid: string, id?: string) { this.social.markNotificationsRead(uid, id); return { ok: true }; }
  public clearSearchHistory(uid: string, query?: string) { this.social.deleteSearch(uid, query?.trim().toLowerCase()); return { ok: true }; }
  public profile(uid: string, userId: string) {
    const user = this.users.findById(userId);
    if (!user) throw new ApiError(404, "Пользователь не найден");
    const isPrivate = this.settings.get(userId).socialProfilePrivate === true;
    const following = this.social.isFollowing(uid, userId);
    const canView = uid === userId || !isPrivate || following;
    const posts = canView ? this.social.listAuthor(userId) : [];
    return { user: publicUser(user), posts: posts.map((row) => this.postView(row, uid)), postCount: canView ? posts.length : 0, followerCount: this.social.followerCount(userId), followingCount: this.social.followingCount(userId), following, private: isPrivate, canView };
  }
  public profileSettings(uid: string, isPrivate: boolean) { this.settings.update(uid, { socialProfilePrivate: isPrivate }); return { private: isPrivate }; }
  public followers(userId: string) { if (!this.users.findById(userId)) throw new ApiError(404, "Пользователь не найден"); return { users: this.users.findByIds(this.social.followerIds(userId)).map(publicUser) }; }
  public following(userId: string) { if (!this.users.findById(userId)) throw new ApiError(404, "Пользователь не найден"); return { users: this.users.findByIds(this.social.followingIds(userId)).map(publicUser) }; }

  public create(uid: string, dto: CreateSocialPostDto) {
    const caption = dto.caption.trim();
    if (!dto.draft && !caption && !dto.attachments.length) throw new ApiError(400, "Публикация не может быть пустой");
    const attachments = dto.attachments.filter((item) => typeof item.url !== "string" || isSafeUrl(item.url));
    if (attachments.length !== dto.attachments.length) throw new ApiError(400, "Некорректное вложение");
    const now = new Date().toISOString();
    const mentions = this.tags(caption, "@");
    const row = this.social.createPost({ id: genId("sp"), authorId: uid, caption, attachments: JSON.stringify(attachments), visibility: dto.visibility, status: dto.draft ? "draft" : "published", archived: 0, pinned: 0, deletedAt: null, hashtags: JSON.stringify(this.tags(caption, "#")), mentions: JSON.stringify(mentions), location: dto.location ? JSON.stringify(dto.location) : null, taggedUserIds: JSON.stringify(dto.taggedUserIds), repostOfId: null, createdAt: now, updatedAt: now });
    this.notifyMentioned(mentions, uid, row.id);
    return { post: this.postView(row, uid) };
  }

  public update(uid: string, id: string, dto: CreateSocialPostDto) {
    const current = this.social.findPostAny(id);
    if (!current) throw new ApiError(404, "Публикация не найдена");
    if (current.authorId !== uid) throw new ApiError(403, "Редактировать можно только свою публикацию");
    const attachments = dto.attachments.filter((item) => typeof item.url !== "string" || isSafeUrl(item.url));
    if (attachments.length !== dto.attachments.length) throw new ApiError(400, "Некорректное вложение");
    const row = this.social.updatePost(id, uid, dto.caption.trim(), JSON.stringify(attachments), dto.visibility, JSON.stringify(this.tags(dto.caption, "#")), JSON.stringify(this.tags(dto.caption, "@")), dto.location ? JSON.stringify(dto.location) : null, JSON.stringify(dto.taggedUserIds), new Date().toISOString());
    this.notifyMentioned(this.tags(dto.caption, "@"), uid, row!.id);
    return { post: this.postView(row!, uid) };
  }

  public remove(uid: string, id: string) { const current = this.social.findPostAny(id); if (!current || current.status === "deleted") throw new ApiError(404, "Публикация не найдена"); if (!this.social.deletePost(id, uid)) throw new ApiError(403, "Удалить можно только свою публикацию"); return { ok: true }; }
  public state(uid: string, state: "archive" | "deleted" | "drafts") { return { posts: this.social.listMine(uid, state).map((row) => this.postView(row, uid)) }; }
  public archive(uid: string, id: string, archived: boolean) { const row = this.social.setState(id, uid, "archived", archived); if (!row) throw new ApiError(404, "Публикация не найдена"); return { post: this.postView(row, uid) }; }
  public pin(uid: string, id: string, pinned: boolean) { const row = this.social.setState(id, uid, "pinned", pinned); if (!row) throw new ApiError(404, "Публикация не найдена"); return { post: this.postView(row, uid) }; }
  public restore(uid: string, id: string) { const row = this.social.restore(id, uid); if (!row) throw new ApiError(404, "Публикация не найдена"); return { post: this.postView(row, uid) }; }
  public like(uid: string, id: string) { const post = this.requireVisiblePost(id, uid); const liked = this.social.toggle("social_post_likes", post.id, uid); if (liked && post.authorId !== uid) this.notify(post.authorId, uid, "like", `Понравилась ваша публикация`, post.id, null); return { liked, likeCount: this.social.count("social_post_likes", "postId", post.id) }; }
  public save(uid: string, id: string) { const post = this.requireVisiblePost(id, uid); return { saved: this.social.toggle("social_post_saves", post.id, uid) }; }
  public follow(uid: string, targetId: string, following: boolean) { if (uid === targetId) throw new ApiError(400, "Нельзя подписаться на себя"); if (!this.users.findById(targetId)) throw new ApiError(404, "Пользователь не найден"); this.social.follow(uid, targetId, following); if (following) this.notify(targetId, uid, "follow", `Новый подписчик`, null, null); return { following }; }
  public repost(uid: string, id: string) { const row = this.social.repost(id, uid, new Date().toISOString()); if (!row) throw new ApiError(404, "Публикация не найдена"); const original = this.social.findPost(id); if (original && original.authorId !== uid) this.notify(original.authorId, uid, "repost", `Ваша публикация получила репост`, id, null); return { post: this.postView(row, uid) }; }
  public collections(uid: string) { return { collections: this.social.collections(uid) }; }
  public collectionItems(uid: string, id: string) { return { posts: this.social.collectionItems(uid, id).map((row) => this.postView(row, uid)) }; }
  public collectionItem(uid: string, id: string, postId: string, present: boolean) { if (!this.requireVisiblePost(postId, uid)) throw new ApiError(404, "Публикация не найдена"); if (!this.social.setCollectionItem(uid, id, postId, present, new Date().toISOString())) throw new ApiError(404, "Коллекция не найдена"); return { ok: true }; }
  public createCollection(uid: string, name: string) { const clean = name.trim().slice(0, 80); if (!clean) throw new ApiError(400, "Название коллекции не может быть пустым"); return { collection: this.social.createCollection(uid, clean, new Date().toISOString()) }; }
  public createReel(uid: string, dto: CreateSocialReelDto) { if (!isSafeUrl(dto.videoUrl)) throw new ApiError(400, "Некорректное видео"); if (dto.coverUrl && !isSafeUrl(dto.coverUrl)) throw new ApiError(400, "Некорректная обложка"); const now = new Date().toISOString(); const row = this.social.createReel({ id: genId("reel"), authorId: uid, videoUrl: dto.videoUrl, coverUrl: dto.coverUrl ?? null, caption: dto.caption.trim(), audioUrl: dto.audioUrl ?? null, subtitles: dto.subtitles ?? null, width: dto.width ?? null, height: dto.height ?? null, durationSec: dto.durationSec ?? null, status: "ready", views: 0, createdAt: now, updatedAt: now }); return { reel: this.toReel(row) }; }
  public reels(uid: string, cursor?: string) { const rows = this.social.listReels(20, cursor); return { reels: rows.map((row) => this.toReel(row)), nextCursor: rows.length === 20 ? rows[rows.length - 1]!.createdAt : null }; }
  public reelView(uid: string, id: string) { const row = this.social.viewReel(id); if (!row) throw new ApiError(404, "Reel не найден"); return { reel: this.toReel(row) }; }

  public comments(uid: string, id: string) { const post = this.requireVisiblePost(id, uid); return { comments: this.social.comments(post.id).map((row) => this.commentView(row, uid)) }; }
  public comment(uid: string, id: string, dto: CreateSocialCommentDto) {
    const post = this.requireVisiblePost(id, uid);
    const existing = this.social.comments(post.id);
    const parent = dto.parentId ? existing.find((row) => row.id === dto.parentId) : undefined;
    if (dto.parentId && !parent) throw new ApiError(400, "Родительский комментарий не найден");
    const now = new Date().toISOString();
    const row = this.social.createComment({ id: genId("sc"), postId: post.id, authorId: uid, parentId: dto.parentId ?? null, text: dto.text, createdAt: now, updatedAt: now, deletedAt: null });
    if (post.authorId !== uid) this.notify(post.authorId, uid, "comment", `Новый комментарий к вашей публикации`, post.id, null);
    if (parent && parent.authorId !== post.authorId) this.notify(parent.authorId, uid, "comment", `Новый ответ на ваш комментарий`, post.id, null);
    this.notifyMentioned(this.tags(dto.text, "@"), uid, post.id);
    return { comment: this.commentView(row, uid) };
  }
  public updateComment(uid: string, postId: string, commentId: string, text: string) { const post = this.requireVisiblePost(postId, uid); const current = this.social.comments(post.id).find((row) => row.id === commentId); if (!current) throw new ApiError(404, "Комментарий не найден"); if (current.authorId !== uid) throw new ApiError(403, "Редактировать можно только свой комментарий"); const row = this.social.updateComment(commentId, uid, text, new Date().toISOString()); if (!row) throw new ApiError(404, "Комментарий не найден"); return { comment: this.commentView(row, uid) }; }
  public deleteComment(uid: string, postId: string, commentId: string) { const post = this.requireVisiblePost(postId, uid); const current = this.social.comments(post.id).find((row) => row.id === commentId); if (!current) throw new ApiError(404, "Комментарий не найден"); if (current.authorId !== uid) throw new ApiError(403, "Удалить можно только свой комментарий"); if (!this.social.deleteComment(commentId, uid, new Date().toISOString())) throw new ApiError(404, "Комментарий не найден"); return { ok: true }; }
  public commentLike(uid: string, postId: string, commentId: string) { const post = this.requireVisiblePost(postId, uid); const comment = this.social.comments(post.id).find((row) => row.id === commentId); if (!comment) throw new ApiError(404, "Комментарий не найден"); return { liked: this.social.toggle("social_comment_likes", comment.id, uid), likeCount: this.social.count("social_comment_likes", "commentId", comment.id) }; }

  private requirePost(id: string) { const post = this.social.findPost(id); if (!post) throw new ApiError(404, "Публикация не найдена"); return post; }
  private requireVisiblePost(id: string, uid: string) { const post = this.requirePost(id); if (!this.canSee(post, uid)) throw new ApiError(404, "Публикация не найдена"); return post; }
  private canSee(row: SocialPostRow, uid: string) { return row.visibility === "public" || row.authorId === uid || this.social.isFollowing(uid, row.authorId); }
  private parseAttachments(value: string) { try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; } }
  private author(id: string): User { const user = this.users.findById(id); if (!user) throw new ApiError(404, "Пользователь не найден"); return user; }
  private postView(row: SocialPostRow, uid: string) { return { id: row.id, author: publicUser(this.author(row.authorId)), caption: row.caption, attachments: this.parseAttachments(row.attachments), visibility: row.visibility as "public" | "followers", status: row.status as "draft" | "published" | "deleted", archived: !!row.archived, pinned: !!row.pinned, deletedAt: row.deletedAt, hashtags: this.parseArray(row.hashtags), mentions: this.parseArray(row.mentions), location: this.parseObject(row.location), taggedUserIds: this.parseArray(row.taggedUserIds), repostOfId: row.repostOfId, createdAt: row.createdAt, updatedAt: row.updatedAt, likeCount: this.social.count("social_post_likes", "postId", row.id), commentCount: this.social.comments(row.id).length, liked: this.social.has("social_post_likes", "postId", row.id, uid), saved: this.social.has("social_post_saves", "postId", row.id, uid), followingAuthor: this.social.isFollowing(uid, row.authorId) }; }
  private commentView(row: SocialCommentRow, uid: string) { return { id: row.id, postId: row.postId, author: publicUser(this.author(row.authorId)), parentId: row.parentId, text: row.text, createdAt: row.createdAt, updatedAt: row.updatedAt, likeCount: this.social.count("social_comment_likes", "commentId", row.id), liked: this.social.has("social_comment_likes", "commentId", row.id, uid) }; }
  private toReel(row: import("./social.repository.js").SocialReelRow) { return { ...row, author: publicUser(this.author(row.authorId)) }; }
  private notify(userId: string, actorId: string, type: "like" | "comment" | "follow" | "mention" | "repost", text: string, postId: string | null, storyId: string | null): void { if (userId === actorId) return; const row = this.social.addNotification({ id: genId("sn"), userId, type, actorId, postId, storyId, text, readAt: null, createdAt: new Date().toISOString() }); this.realtime.broadcastToUsers([userId], { type: "social:notification", notification: { id: row.id, type: row.type, actorId, postId, storyId, text, createdAt: row.createdAt } }); void push().sendPushToUser(userId, { title: "Shalter", body: text, url: postId ? `/feed?post=${postId}` : "/notifications", tag: `social:${row.id}` }, push().MESSAGE_PUSH).catch(() => {}); }
  private notifyMentioned(names: string[], actorId: string, postId: string): void {
    for (const name of names) {
      const target = this.users.findByUsername(name);
      if (target) this.notify(target.id, actorId, "mention", `Вас упомянули в публикации`, postId, null);
    }
  }
  private parseArray(value: string | null | undefined): string[] { try { const parsed = JSON.parse(value ?? "[]"); return Array.isArray(parsed) ? parsed.map(String) : []; } catch { return []; } }
  private parseObject(value: string | null | undefined) { if (!value) return null; try { return JSON.parse(value); } catch { return null; } }
  private tags(text: string, prefix: "#" | "@"): string[] {
    const matches = [...text.matchAll(new RegExp(`${prefix}([\\p{L}\\p{N}_-]+)`, "gu"))].map((match) => match[1]!.toLowerCase());
    return [...new Set(matches)].slice(0, 30);
  }
}
