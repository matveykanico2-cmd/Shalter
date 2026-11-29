import type { channelSearchBody } from "@shalter/shared/schemas/channels";
import { socialCommentsBody, socialFeedBody, socialPostStateBody, socialSearchHistoryBody, socialUsersBody } from "@shalter/shared/schemas/social";
import { queryOptions } from "@tanstack/react-query";
import type { z } from "zod";

import { http } from "@/shared/api";

const baseKey = ["feed"] as const;

export const feedQueries = {
  channels: () =>
    queryOptions({
      queryKey: [...baseKey, "channels"],
      queryFn: async ({ signal }) => (await http.get<z.infer<typeof channelSearchBody>>("/api/channels?q=", signal)).channels,
      staleTime: 30_000,
    }),
};

export const subscribeChannel = (id: string) => http.post<unknown>(`/api/channels/${encodeURIComponent(id)}/subscribe`);
export const reactToMessage = (chatId: string, messageId: string, emoji: string) => http.post<unknown>(`/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/react`, { emoji });
export const socialFeedQuery = (tab: "following" | "recommended") => queryOptions({
  queryKey: [...baseKey, "social", tab],
  queryFn: async ({ signal }) => socialFeedBody.parse(await http.get(`/api/social/feed?tab=${tab}`, signal)),
  staleTime: 15_000,
});
export const socialFeedInfiniteQuery = (tab: "following" | "recommended") => ({
  queryKey: [...baseKey, "social", "infinite", tab] as const,
  initialPageParam: null as string | null,
  queryFn: async ({ pageParam, signal }: { pageParam: string | null; signal: AbortSignal }) => socialFeedBody.parse(await http.get(`/api/social/feed?tab=${tab}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`, signal)),
  getNextPageParam: (lastPage: { nextCursor: string | null }) => lastPage.nextCursor,
  staleTime: 15_000,
});
export const socialCommentsQuery = (id: string) => queryOptions({
  queryKey: [...baseKey, "social", "comments", id],
  queryFn: async ({ signal }) => socialCommentsBody.parse(await http.get(`/api/social/posts/${encodeURIComponent(id)}/comments`, signal)),
});
export const createSocialComment = (id: string, text: string, parentId: string | null = null) => http.post(`/api/social/posts/${encodeURIComponent(id)}/comments`, { text, parentId });
export const updateSocialComment = (postId: string, commentId: string, text: string) => http.patch(`/api/social/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`, { text });
export const deleteSocialComment = (postId: string, commentId: string) => http.delete<{ ok: true }>(`/api/social/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`);
export const toggleSocialCommentLike = (postId: string, commentId: string) => http.post<{ liked: boolean; likeCount: number }>(`/api/social/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}/like`);
export const toggleSocialLike = (id: string) => http.post<{ liked: boolean; likeCount: number }>(`/api/social/posts/${encodeURIComponent(id)}/like`);
export const toggleSocialSave = (id: string) => http.post<{ saved: boolean }>(`/api/social/posts/${encodeURIComponent(id)}/save`);
export const followSocialUser = (id: string, following: boolean) => http.post<{ following: boolean }>(`/api/social/users/${encodeURIComponent(id)}/follow`, { following });
export const createSocialPost = (body: { caption: string; attachments: Record<string, unknown>[]; visibility: "public" | "followers"; draft?: boolean; location?: { name: string; lat?: number; lng?: number } | null; taggedUserIds?: string[] }) => http.post(`/api/social/posts`, body);
export const updateSocialPost = (id: string, body: { caption: string; attachments: Record<string, unknown>[]; visibility: "public" | "followers"; draft?: boolean; location?: { name: string; lat?: number; lng?: number } | null; taggedUserIds?: string[] }) => http.patch(`/api/social/posts/${encodeURIComponent(id)}`, body);
export const deleteSocialPost = (id: string) => http.delete<{ ok: true }>(`/api/social/posts/${encodeURIComponent(id)}`);
export const socialStateQuery = (state: "archive" | "deleted" | "drafts") => queryOptions({ queryKey: [...baseKey, "social", state], queryFn: async ({ signal }) => socialPostStateBody.parse(await http.get(`/api/social/me/posts?state=${state}`, signal)), staleTime: 10_000 });
export const archiveSocialPost = (id: string, archived: boolean) => http.post(`/api/social/posts/${encodeURIComponent(id)}/archive`, { archived });
export const pinSocialPost = (id: string, pinned: boolean) => http.post(`/api/social/posts/${encodeURIComponent(id)}/pin`, { pinned });
export const restoreSocialPost = (id: string) => http.post(`/api/social/posts/${encodeURIComponent(id)}/restore`);
export const repostSocialPost = (id: string) => http.post(`/api/social/posts/${encodeURIComponent(id)}/repost`);
export const reportSocialPost = (id: string, reason = "other", details = "") => http.post("/api/reports", { targetType: "social_post", targetId: id, reason, details });
export const createSocialCollection = (name: string) => http.post("/api/social/collections", { name });
export const addToSocialCollection = (collectionId: string, postId: string, present: boolean) => http.post(`/api/social/collections/${encodeURIComponent(collectionId)}/posts/${encodeURIComponent(postId)}`, { present });
export const socialSearchHistoryQuery = () => ({ queryKey: ["social", "search-history"], queryFn: async ({ signal }: { signal: AbortSignal }) => socialSearchHistoryBody.parse(await http.get("/api/social/search-history", signal)) });
export const clearSocialSearchHistory = (query?: string) => http.delete(`/api/social/search-history${query ? `?q=${encodeURIComponent(query)}` : ""}`);
export const socialFollowersQuery = (id: string) => ({ queryKey: ["social", "followers", id], queryFn: async ({ signal }: { signal: AbortSignal }) => socialUsersBody.parse(await http.get(`/api/social/profiles/${encodeURIComponent(id)}/followers`, signal)) });
export const socialFollowingQuery = (id: string) => ({ queryKey: ["social", "following", id], queryFn: async ({ signal }: { signal: AbortSignal }) => socialUsersBody.parse(await http.get(`/api/social/profiles/${encodeURIComponent(id)}/following`, signal)) });
