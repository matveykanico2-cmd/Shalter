import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe.js";
import { AuthGuard } from "../auth/guards/auth.guard.js";
import {
  createChannelStorySchema,
  createStorySchema,
  storyAttachmentActionSchema,
  editStoryCommentSchema,
  storyCommentSchema,
  type CreateChannelStoryDto,
  type CreateStoryDto,
  type StoryAttachmentActionDto,
  type EditStoryCommentDto,
  type StoryCommentDto,
} from "./model/schemas/story.schema.js";
import { StoriesService } from "./stories.service.js";

// user/… и channel/… раньше :id/…, как в server/routes/stories.js.
@Controller("api/stories")
@UseGuards(AuthGuard)
export class StoriesController {
  public constructor(private readonly stories: StoriesService) {}

  @Get()
  public feed(@Req() req: Request) {
    return this.stories.feed(req.uid!);
  }

  @Get("user/:userId")
  public ofUser(@Req() req: Request, @Param("userId") userId: string) {
    return this.stories.ofUser(req.uid!, userId);
  }

  @Get("user/:userId/archive")
  public archive(@Req() req: Request, @Param("userId") userId: string) {
    return this.stories.archive(req.uid!, userId);
  }
  @Get("user/:userId/highlights") public highlights(@Req() req: Request, @Param("userId") userId: string) { return this.stories.highlights(req.uid!, userId); }
  @Get("close-friends") public closeFriends(@Req() req: Request) { return this.stories.closeFriends(req.uid!); }
  @Patch("close-friends") public setCloseFriends(@Req() req: Request, @Body() body: { userIds?: string[] }) { return this.stories.setCloseFriends(req.uid!, Array.isArray(body.userIds) ? body.userIds : []); }

  @Post()
  @HttpCode(200)
  public create(@Req() req: Request, @Body(new ZodValidationPipe(createStorySchema)) dto: CreateStoryDto) {
    return this.stories.create(req.uid!, dto);
  }
  @Post("highlights") @HttpCode(200) public createHighlight(@Req() req: Request, @Body() body: { title?: string; coverUrl?: string | null }) { return this.stories.createHighlight(req.uid!, body.title ?? "", body.coverUrl); }
  @Post("highlights/:id/items/:storyId") @HttpCode(200) public setHighlightItem(@Req() req: Request, @Param("id") id: string, @Param("storyId") storyId: string, @Body() body: { present?: boolean }) { return this.stories.setHighlightItem(req.uid!, id, storyId, body.present !== false); }

  @Post("official")
  @HttpCode(200)
  public createOfficial(@Req() req: Request, @Body(new ZodValidationPipe(createStorySchema)) dto: CreateStoryDto) {
    return this.stories.createOfficial(req.uid!, dto);
  }

  @Post("channel/:chatId")
  @HttpCode(200)
  public createForChannel(@Req() req: Request, @Param("chatId") chatId: string, @Body(new ZodValidationPipe(createChannelStorySchema)) dto: CreateChannelStoryDto) {
    return this.stories.createForChannel(req.uid!, chatId, dto);
  }

  @Post(":id/view")
  @HttpCode(200)
  public view(@Req() req: Request, @Param("id") id: string) {
    return this.stories.view(req.uid!, id);
  }

  @Post(":id/like")
  @HttpCode(200)
  public like(@Req() req: Request, @Param("id") id: string) {
    return this.stories.like(req.uid!, id);
  }

  @Post(":id/attachment-action")
  @HttpCode(200)
  public attachmentAction(@Req() req: Request, @Param("id") id: string, @Body(new ZodValidationPipe(storyAttachmentActionSchema)) dto: StoryAttachmentActionDto) {
    return this.stories.attachmentAction(req.uid!, id, dto);
  }

  @Get(":id/comments")
  public comments(@Req() req: Request, @Param("id") id: string) {
    return this.stories.comments(req.uid!, id);
  }

  @Post(":id/comments")
  @HttpCode(200)
  public addComment(@Req() req: Request, @Param("id") id: string, @Body(new ZodValidationPipe(storyCommentSchema)) dto: StoryCommentDto) {
    return this.stories.addComment(req.uid!, id, dto);
  }

  @Post(":id/comments/:commentId/like")
  @HttpCode(200)
  public likeComment(@Req() req: Request, @Param("id") id: string, @Param("commentId") commentId: string) {
    return this.stories.likeComment(req.uid!, id, commentId);
  }

  @Patch(":id/comments/:commentId")
  public editComment(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("commentId") commentId: string,
    @Body(new ZodValidationPipe(editStoryCommentSchema)) dto: EditStoryCommentDto
  ) {
    return this.stories.editComment(req.uid!, id, commentId, dto);
  }

  @Delete(":id/comments/:commentId")
  public deleteComment(@Req() req: Request, @Param("id") id: string, @Param("commentId") commentId: string) {
    return this.stories.deleteComment(req.uid!, id, commentId);
  }

  @Get(":id/viewers")
  public viewers(@Req() req: Request, @Param("id") id: string) {
    return this.stories.viewers(req.uid!, id);
  }

  @Delete(":id")
  public remove(@Req() req: Request, @Param("id") id: string) {
    return this.stories.remove(req.uid!, id);
  }
}
