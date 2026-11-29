import { Injectable } from "@nestjs/common";
import { and, asc, desc, eq, gt } from "drizzle-orm";
import { InjectDb, type Db } from "../db/db.module.js";
import { stories, storyComments } from "../db/schema.js";
import { toggleId, toStory, toStoryComment } from "./lib/story.mapper.js";
import type { NewStory, NewStoryComment, Story, StoryComment, StoryRow } from "./model/domain.js";

function parseIds(json: string | null): string[] {
  try {
    const value: unknown = json ? JSON.parse(json) : [];
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

// Истории и комментарии к ним — то же, что server/data/stories.js, на тех же таблицах.
@Injectable()
export class StoriesRepository {
  public constructor(@InjectDb() private readonly db: Db) {}

  /** Неистёкшие истории этих авторов, в порядке таблицы (как listStoriesForUsers). */
  public listActiveFor(authorIds: string[]): Story[] {
    const authors = new Set(authorIds);
    return this.db
      .select()
      .from(stories)
      .where(gt(stories.expiresAt, new Date().toISOString()))
      .all()
      .map(toStory)
      .filter((s) => authors.has(s.userId));
  }

  /** История, если она ещё не истекла. */
  public findActive(id: string): Story | undefined {
    const story = this.findById(id);
    return story && story.expiresAt > new Date().toISOString() ? story : undefined;
  }

  /** Все истории автора, и истёкшие, новые первыми. */
  public listArchivedFor(userId: string): Story[] {
    return this.db.select().from(stories).where(eq(stories.userId, userId)).orderBy(desc(stories.createdAt)).all().map(toStory);
  }

  public findById(id: string): Story | undefined {
    const row = this.db.select().from(stories).where(eq(stories.id, id)).get();
    return row && toStory(row);
  }

  /** Последние активные истории для панели модерации. */
  public listRecent(limit = 100): Story[] {
    return this.db
      .select()
      .from(stories)
      .where(gt(stories.expiresAt, new Date().toISOString()))
      .orderBy(desc(stories.createdAt))
      .limit(limit)
      .all()
      .map(toStory);
  }

  public create(story: NewStory): Story {
    this.db
      .insert(stories)
      .values({
        id: story.id,
        userId: story.userId,
        kind: story.items[0]!.kind,
        url: story.items[0]!.url,
        items: JSON.stringify(story.items),
        createdAt: story.createdAt,
        expiresAt: story.expiresAt,
        viewedByIds: "[]",
      })
      .run();
    return this.findById(story.id)!;
  }

  public markViewed(id: string, viewerId: string): Story | undefined {
    this.db.transaction((tx) => {
      const row = tx.select().from(stories).where(eq(stories.id, id)).get();
      if (!row) return;
      const viewed = parseIds(row.viewedByIds);
      if (!viewed.includes(viewerId)) {
        tx.update(stories).set({ viewedByIds: JSON.stringify([...viewed, viewerId]) }).where(eq(stories.id, id)).run();
      }
    });
    return this.findById(id);
  }

  /** Поля поверх одного элемента истории (обработанное видео из фонового процесса). */
  public updateItem(id: string, index: number, patch: Record<string, unknown>): Story | undefined {
    this.db.transaction((tx) => {
      const row = tx.select().from(stories).where(eq(stories.id, id)).get();
      if (!row) return;
      const story = toStory(row);
      if (!story) return;
      const items = story.items.map((it, i) => (i === index ? { ...it, ...patch } : it));
      tx.update(stories).set({ items: JSON.stringify(items) }).where(eq(stories.id, id)).run();
    });
    return this.findById(id);
  }

  public toggleLike(id: string, userId: string): Story | undefined {
    this.db.transaction((tx) => {
      const row = tx.select().from(stories).where(eq(stories.id, id)).get();
      if (!row) return;
      const liked = parseIds(row.likedByIds);
      tx.update(stories).set({ likedByIds: JSON.stringify(toggleId(liked, userId)) }).where(eq(stories.id, id)).run();
    });
    return this.findById(id);
  }

  /** false — истории нет (или она чужая). */
  public delete(id: string, userId: string): boolean {
    return this.db.delete(stories).where(and(eq(stories.id, id), eq(stories.userId, userId))).run().changes > 0;
  }

  public listComments(storyId: string): StoryComment[] {
    return this.db.select().from(storyComments).where(eq(storyComments.storyId, storyId)).orderBy(asc(storyComments.createdAt)).all().map(toStoryComment);
  }

  public findComment(id: string): StoryComment | undefined {
    const row = this.db.select().from(storyComments).where(eq(storyComments.id, id)).get();
    return row && toStoryComment(row);
  }

  public addComment(comment: NewStoryComment): StoryComment {
    this.db.insert(storyComments).values(comment).run();
    return this.findComment(comment.id)!;
  }

  public editComment(id: string, text: string): StoryComment | undefined {
    this.db.update(storyComments).set({ text, editedAt: new Date().toISOString() }).where(eq(storyComments.id, id)).run();
    return this.findComment(id);
  }

  public deleteComment(id: string): void {
    this.db.delete(storyComments).where(eq(storyComments.id, id)).run();
  }

  public toggleCommentLike(id: string, userId: string): StoryComment | undefined {
    this.db.transaction((tx) => {
      const row = tx.select().from(storyComments).where(eq(storyComments.id, id)).get();
      if (!row) return;
      const liked = parseIds(row.likedByIds);
      tx.update(storyComments).set({ likedByIds: JSON.stringify(toggleId(liked, userId)) }).where(eq(storyComments.id, id)).run();
    });
    return this.findComment(id);
  }

  public highlights(userId: string) { return this.db.$client.prepare("SELECT h.*, COUNT(i.storyId) AS itemCount FROM story_highlights h LEFT JOIN story_highlight_items i ON i.highlightId = h.id WHERE h.userId = ? GROUP BY h.id ORDER BY h.updatedAt DESC").all(userId) as { id: string; userId: string; title: string; coverUrl: string | null; itemCount: number; createdAt: string; updatedAt: string }[]; }
  public highlightItems(userId: string, highlightId: string): Story[] { return this.db.$client.prepare("SELECT s.* FROM stories s JOIN story_highlight_items i ON i.storyId = s.id JOIN story_highlights h ON h.id = i.highlightId WHERE h.userId = ? AND h.id = ? ORDER BY i.createdAt ASC").all(userId, highlightId).map((row) => toStory(row as StoryRow)); }
  public createHighlight(userId: string, title: string, coverUrl: string | null, now: string) { const id = `hl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; this.db.$client.prepare("INSERT INTO story_highlights (id,userId,title,coverUrl,createdAt,updatedAt) VALUES (?,?,?,?,?,?)").run(id, userId, title, coverUrl, now, now); return this.db.$client.prepare("SELECT * FROM story_highlights WHERE id = ?").get(id); }
  public setHighlightItem(userId: string, highlightId: string, storyId: string, present: boolean, now: string): boolean { const owned = this.db.$client.prepare("SELECT id FROM story_highlights WHERE id = ? AND userId = ?").get(highlightId, userId); if (!owned) return false; if (present) this.db.$client.prepare("INSERT OR IGNORE INTO story_highlight_items (highlightId,storyId,createdAt) VALUES (?,?,?)").run(highlightId, storyId, now); else this.db.$client.prepare("DELETE FROM story_highlight_items WHERE highlightId = ? AND storyId = ?").run(highlightId, storyId); this.db.$client.prepare("UPDATE story_highlights SET updatedAt = ? WHERE id = ?").run(now, highlightId); return true; }
}
