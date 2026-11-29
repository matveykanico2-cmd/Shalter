import { z } from "zod";

const attachment = z.record(z.string(), z.unknown());
const author = z.object({ id: z.string(), name: z.string(), username: z.string().optional(), avatarColor: z.string().optional(), avatarImage: z.string().optional(), avatarEmoji: z.string().optional(), bio: z.string().nullable().optional(), relationshipStatus: z.enum(["single", "dating", "interested", "married", "complicated", "searching"]).optional(), profileLinks: z.array(z.object({ title: z.string(), target: z.string() })).optional(), statusName: z.string().nullable().optional(), isVerified: z.boolean().optional() });
export const socialLocation = z.object({ name: z.string().trim().max(160), lat: z.number().finite().optional(), lng: z.number().finite().optional() });

export const socialPost = z.object({
  id: z.string(), author, caption: z.string(), attachments: z.array(attachment), visibility: z.enum(["public", "followers"]),
  status: z.enum(["draft", "published", "deleted"]).optional(), archived: z.boolean().optional(), pinned: z.boolean().optional(), deletedAt: z.string().nullable().optional(),
  hashtags: z.array(z.string()).optional(), mentions: z.array(z.string()).optional(), location: socialLocation.nullable().optional(), taggedUserIds: z.array(z.string()).optional(), repostOfId: z.string().nullable().optional(),
  createdAt: z.string(), updatedAt: z.string(), likeCount: z.number(), commentCount: z.number(), liked: z.boolean(), saved: z.boolean(), followingAuthor: z.boolean(),
});
export const socialFeedBody = z.object({ posts: z.array(socialPost), nextCursor: z.string().nullable() });
export const createSocialPostBody = z.object({ caption: z.string().max(2200).default(""), attachments: z.array(attachment).max(10).default([]), visibility: z.enum(["public", "followers"]).default("public"), draft: z.boolean().default(false), location: socialLocation.nullable().default(null), taggedUserIds: z.array(z.string()).max(20).default([]) });
export const socialComment = z.object({ id: z.string(), postId: z.string(), author, parentId: z.string().nullable(), text: z.string(), createdAt: z.string(), updatedAt: z.string(), likeCount: z.number(), liked: z.boolean() });
export const socialCommentsBody = z.object({ comments: z.array(socialComment) });
export const socialExploreBody = z.object({ users: z.array(author), posts: z.array(socialPost), nextCursor: z.string().nullable() });
export const socialSearchHistoryBody = z.object({ queries: z.array(z.object({ query: z.string(), searchedAt: z.string() })) });
export const createSocialCommentBody = z.object({ text: z.string().trim().min(1).max(1000), parentId: z.string().nullable().optional() });
export const updateSocialCommentBody = z.object({ text: z.string().trim().min(1).max(1000) });
export const followBody = z.object({ following: z.boolean() });
export const socialPostStateBody = z.object({ posts: z.array(socialPost) });
export const socialPostState = z.enum(["archive", "deleted", "drafts"]);
export const socialProfileBody = z.object({ user: author, posts: z.array(socialPost), postCount: z.number(), followerCount: z.number(), followingCount: z.number(), following: z.boolean(), private: z.boolean().optional(), canView: z.boolean().optional() });
export const socialProfileSettingsBody = z.object({ private: z.boolean() });
export const socialUsersBody = z.object({ users: z.array(author) });
export const socialReel = z.object({ id: z.string(), author, videoUrl: z.string(), coverUrl: z.string().nullable(), caption: z.string(), audioUrl: z.string().nullable(), subtitles: z.string().nullable(), width: z.number().nullable(), height: z.number().nullable(), durationSec: z.number().nullable(), status: z.enum(["processing", "ready", "failed"]), views: z.number(), createdAt: z.string(), updatedAt: z.string() });
export const socialReelsBody = z.object({ reels: z.array(socialReel), nextCursor: z.string().nullable() });
export const createSocialReelBody = z.object({ videoUrl: z.string().min(1), coverUrl: z.string().nullable().optional(), caption: z.string().max(2200).default(""), audioUrl: z.string().nullable().optional(), subtitles: z.string().max(20_000).nullable().optional(), width: z.number().int().positive().max(2160).optional(), height: z.number().int().positive().max(3840).optional(), durationSec: z.number().positive().max(180).optional() });
export type CreateSocialReelDto = z.infer<typeof createSocialReelBody>;
export const socialNotification = z.object({ id: z.string(), type: z.enum(["like", "comment", "follow", "mention", "repost", "story_like", "story_comment"]), actor: author, postId: z.string().nullable(), storyId: z.string().nullable(), text: z.string(), readAt: z.string().nullable(), createdAt: z.string() });
export const socialNotificationsBody = z.object({ notifications: z.array(socialNotification), unreadCount: z.number() });
export const socialCollectionBody = z.object({ name: z.string().trim().min(1).max(80) });

export type CreateSocialPostDto = z.infer<typeof createSocialPostBody>;
export type CreateSocialCommentDto = z.infer<typeof createSocialCommentBody>;
