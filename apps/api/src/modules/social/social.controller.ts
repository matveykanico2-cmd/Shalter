import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe.js";
import { AuthGuard } from "../auth/guards/auth.guard.js";
import { createSocialCommentBody, createSocialPostBody, createSocialReelBody, followBody, socialCollectionBody, socialPostState, socialProfileSettingsBody, updateSocialCommentBody, type CreateSocialCommentDto, type CreateSocialPostDto, type CreateSocialReelDto } from "@shalter/shared/schemas/social";
import { SocialService } from "./social.service.js";

@Controller("api/social")
@UseGuards(AuthGuard)
export class SocialController {
  public constructor(private readonly social: SocialService) {}
  @Get("feed") public feed(@Req() req: Request, @Query("tab") tab?: string, @Query("cursor") cursor?: string) { return this.social.feed(req.uid!, tab === "following" ? "following" : "recommended", cursor); }
  @Get("explore") public explore(@Req() req: Request, @Query("q") query?: string, @Query("cursor") cursor?: string) { return this.social.explore(req.uid!, query, cursor); }
  @Get("reels") public reels(@Req() req: Request, @Query("cursor") cursor?: string) { return this.social.reels(req.uid!, cursor); }
  @Post("reels") @HttpCode(200) public createReel(@Req() req: Request, @Body(new ZodValidationPipe(createSocialReelBody)) dto: CreateSocialReelDto) { return this.social.createReel(req.uid!, dto); }
  @Post("reels/:id/view") @HttpCode(200) public viewReel(@Req() req: Request, @Param("id") id: string) { return this.social.reelView(req.uid!, id); }
  @Get("search-history") public searchHistory(@Req() req: Request) { return this.social.searchHistory(req.uid!); }
  @Delete("search-history") public clearSearchHistory(@Req() req: Request, @Query("q") query?: string) { return this.social.clearSearchHistory(req.uid!, query); }
  @Get("notifications") public notifications(@Req() req: Request) { return this.social.notifications(req.uid!); }
  @Post("notifications/read") @HttpCode(200) public markNotificationsRead(@Req() req: Request, @Body() body: { id?: string }) { return this.social.markNotificationsRead(req.uid!, body.id); }
  @Get("profiles/:userId") public profile(@Req() req: Request, @Param("userId") userId: string) { return this.social.profile(req.uid!, userId); }
  @Patch("profiles/me/settings") public profileSettings(@Req() req: Request, @Body(new ZodValidationPipe(socialProfileSettingsBody)) body: { private: boolean }) { return this.social.profileSettings(req.uid!, body.private); }
  @Get("profiles/:userId/followers") public followers(@Param("userId") userId: string) { return this.social.followers(userId); }
  @Get("profiles/:userId/following") public following(@Param("userId") userId: string) { return this.social.following(userId); }
  @Get("me/posts") public state(@Req() req: Request, @Query("state") state?: string) { const parsed = socialPostState.safeParse(state); return this.social.state(req.uid!, parsed.success ? parsed.data : "archive"); }
  @Post("posts") @HttpCode(200) public create(@Req() req: Request, @Body(new ZodValidationPipe(createSocialPostBody)) dto: CreateSocialPostDto) { return this.social.create(req.uid!, dto); }
  @Patch("posts/:id") public update(@Req() req: Request, @Param("id") id: string, @Body(new ZodValidationPipe(createSocialPostBody)) dto: CreateSocialPostDto) { return this.social.update(req.uid!, id, dto); }
  @Delete("posts/:id") public remove(@Req() req: Request, @Param("id") id: string) { return this.social.remove(req.uid!, id); }
  @Post("posts/:id/archive") @HttpCode(200) public archive(@Req() req: Request, @Param("id") id: string, @Body() body: { archived?: boolean }) { return this.social.archive(req.uid!, id, body.archived !== false); }
  @Post("posts/:id/pin") @HttpCode(200) public pin(@Req() req: Request, @Param("id") id: string, @Body() body: { pinned?: boolean }) { return this.social.pin(req.uid!, id, body.pinned !== false); }
  @Post("posts/:id/restore") @HttpCode(200) public restore(@Req() req: Request, @Param("id") id: string) { return this.social.restore(req.uid!, id); }
  @Post("posts/:id/repost") @HttpCode(200) public repost(@Req() req: Request, @Param("id") id: string) { return this.social.repost(req.uid!, id); }
  @Get("collections") public collections(@Req() req: Request) { return this.social.collections(req.uid!); }
  @Post("collections") @HttpCode(200) public createCollection(@Req() req: Request, @Body(new ZodValidationPipe(socialCollectionBody)) body: { name: string }) { return this.social.createCollection(req.uid!, body.name); }
  @Get("collections/:id/posts") public collectionItems(@Req() req: Request, @Param("id") id: string) { return this.social.collectionItems(req.uid!, id); }
  @Post("collections/:id/posts/:postId") @HttpCode(200) public collectionItem(@Req() req: Request, @Param("id") id: string, @Param("postId") postId: string, @Body() body: { present?: boolean }) { return this.social.collectionItem(req.uid!, id, postId, body.present !== false); }
  @Post("posts/:id/like") @HttpCode(200) public like(@Req() req: Request, @Param("id") id: string) { return this.social.like(req.uid!, id); }
  @Post("posts/:id/save") @HttpCode(200) public save(@Req() req: Request, @Param("id") id: string) { return this.social.save(req.uid!, id); }
  @Get("posts/:id/comments") public comments(@Req() req: Request, @Param("id") id: string) { return this.social.comments(req.uid!, id); }
  @Post("posts/:id/comments") @HttpCode(200) public comment(@Req() req: Request, @Param("id") id: string, @Body(new ZodValidationPipe(createSocialCommentBody)) dto: CreateSocialCommentDto) { return this.social.comment(req.uid!, id, dto); }
  @Post("posts/:postId/comments/:commentId/like") @HttpCode(200) public commentLike(@Req() req: Request, @Param("postId") postId: string, @Param("commentId") commentId: string) { return this.social.commentLike(req.uid!, postId, commentId); }
  @Patch("posts/:postId/comments/:commentId") public updateComment(@Req() req: Request, @Param("postId") postId: string, @Param("commentId") commentId: string, @Body(new ZodValidationPipe(updateSocialCommentBody)) body: { text: string }) { return this.social.updateComment(req.uid!, postId, commentId, body.text); }
  @Delete("posts/:postId/comments/:commentId") public deleteComment(@Req() req: Request, @Param("postId") postId: string, @Param("commentId") commentId: string) { return this.social.deleteComment(req.uid!, postId, commentId); }
  @Post("users/:id/follow") @HttpCode(200) public follow(@Req() req: Request, @Param("id") id: string, @Body(new ZodValidationPipe(followBody)) dto: { following: boolean }) { return this.social.follow(req.uid!, id, dto.following); }
}
