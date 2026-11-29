import { describe, expect, test } from "vitest";
import { z } from "zod";
import { createSocialPostBody, socialComment, socialCommentsBody, socialExploreBody, socialFeedBody, socialPost, socialPostStateBody } from "../../schemas/social";
import { expectError, expectOk } from "../../support/expect";
import { registerUser } from "../../support/seed";
import { useServer } from "../../support/use-server";

const server = useServer();

describe("социальная лента", () => {
  test("без сессии API закрыт", async () => {
    const res = await fetch(`${server().baseUrl}/api/social/feed`);
    expect(res.status).toBe(401);
  });

  test("публикация, подписка, лайки, сохранение и комментарии", async () => {
    const { baseUrl } = server();
    const author = await registerUser(baseUrl, { name: "Автор" });
    const reader = await registerUser(baseUrl, { name: "Читатель" });

    const created = expectOk(await author.api.post("/api/social/posts", { caption: "Первая публикация", attachments: [{ kind: "image", url: "https://img.test.invalid/one.jpg" }] }), z.object({ post: socialPost })).post;
    expect(created).toMatchObject({ author: { id: author.id }, caption: "Первая публикация", likeCount: 0, commentCount: 0, liked: false, saved: false });

    expect(expectOk(await reader.api.get("/api/social/feed?tab=following"), socialFeedBody)).toEqual({ posts: [], nextCursor: null });
    expectOk(await reader.api.post(`/api/social/users/${author.id}/follow`, { following: true }), z.object({ following: z.boolean() }));
    const feed = expectOk(await reader.api.get("/api/social/feed?tab=following"), socialFeedBody);
    expect(feed.posts.map((post) => post.id)).toContain(created.id);

    expect(await reader.api.post(`/api/social/posts/${created.id}/like`)).toMatchObject({ status: 200, body: { liked: true, likeCount: 1 } });
    expect((await reader.api.post(`/api/social/posts/${created.id}/save`)).body).toMatchObject({ saved: true });
    const comment = expectOk(await reader.api.post(`/api/social/posts/${created.id}/comments`, { text: "Отлично", parentId: null }), z.object({ comment: socialComment })).comment;
    expect(comment).toMatchObject({ text: "Отлично", author: { id: reader.id }, parentId: null });
    expectOk(await reader.api.post(`/api/social/posts/${created.id}/comments/${comment.id}/like`), z.object({ liked: z.boolean(), likeCount: z.number() }));
    expect(expectOk(await reader.api.get(`/api/social/posts/${created.id}/comments`), socialCommentsBody).comments[0]).toMatchObject({ id: comment.id, likeCount: 1, liked: true });

    const reply = expectOk(await reader.api.post(`/api/social/posts/${created.id}/comments`, { text: `@${author.username} Ответ`, parentId: comment.id }), z.object({ comment: socialComment })).comment;
    expect(reply.parentId).toBe(comment.id);
    const edited = expectOk(await reader.api.patch(`/api/social/posts/${created.id}/comments/${reply.id}`, { text: "Изменённый ответ" }), z.object({ comment: socialComment })).comment;
    expect(edited).toMatchObject({ id: reply.id, text: "Изменённый ответ", parentId: comment.id });
    expectError(await author.api.patch(`/api/social/posts/${created.id}/comments/${reply.id}`, { text: "Чужая правка" }), 403, "Редактировать можно только свой комментарий");
    expect((await reader.api.delete(`/api/social/posts/${created.id}/comments/${reply.id}`)).body).toEqual({ ok: true });
    expect((await reader.api.get(`/api/social/posts/${created.id}/comments`)).body.comments).toHaveLength(1);
  });

  test("старые публикации показывают актуальный профиль автора", async () => {
    const { baseUrl } = server();
    const author = await registerUser(baseUrl, { name: "Старое имя", username: `profile${Date.now()}` });
    const viewer = await registerUser(baseUrl);
    const created = expectOk(await author.api.post("/api/social/posts", { caption: "Пост" }), z.object({ post: socialPost })).post;
    await viewer.api.post(`/api/social/users/${author.id}/follow`, { following: true });
    await author.api.patch(`/api/users/${author.id}`, { name: "Новое имя", bio: "Актуально" });
    const post = expectOk(await viewer.api.get("/api/social/feed?tab=following"), socialFeedBody).posts.find((item) => item.id === created.id);
    expect(post?.author).toMatchObject({ id: author.id, name: "Новое имя" });
  });

  test("публикации followers невидимы до подписки", async () => {
    const { baseUrl } = server();
    const author = await registerUser(baseUrl);
    const outsider = await registerUser(baseUrl);
    const created = expectOk(await author.api.post("/api/social/posts", { caption: "Только подписчикам", visibility: "followers" }), z.object({ post: socialPost })).post;
    expect(expectOk(await outsider.api.get("/api/social/feed?tab=recommended"), socialFeedBody).posts.map((post) => post.id)).not.toContain(created.id);
    expectError(await outsider.api.post(`/api/social/posts/${created.id}/like`), 404, "Публикация не найдена");
    expectOk(await outsider.api.post(`/api/social/users/${author.id}/follow`, { following: true }), z.object({ following: z.literal(true) }));
    expect(expectOk(await outsider.api.get("/api/social/feed?tab=following"), socialFeedBody).posts.map((post) => post.id)).toContain(created.id);
  });

  test("пустая публикация отклоняется", async () => {
    const author = await registerUser(server().baseUrl);
    expectError(await author.api.post("/api/social/posts", { caption: "   ", attachments: [] }), 400, "Публикация не может быть пустой");
    expect(createSocialPostBody.safeParse({ caption: "x" }).success).toBe(true);
  });

  test("автор может редактировать и удалять только свою публикацию", async () => {
    const { baseUrl } = server();
    const author = await registerUser(baseUrl);
    const other = await registerUser(baseUrl);
    const created = expectOk(await author.api.post("/api/social/posts", { caption: "до" }), z.object({ post: socialPost })).post;
    const edited = expectOk(await author.api.patch(`/api/social/posts/${created.id}`, { caption: "после", attachments: [], visibility: "public" }), z.object({ post: socialPost })).post;
    expect(edited.caption).toBe("после");
    expectError(await other.api.patch(`/api/social/posts/${created.id}`, { caption: "чужая правка", attachments: [], visibility: "public" }), 403, "Редактировать можно только свою публикацию");
    expect((await author.api.delete(`/api/social/posts/${created.id}`)).body).toEqual({ ok: true });
    expectError(await author.api.delete(`/api/social/posts/${created.id}`), 404, "Публикация не найдена");
  });

  test("Explore возвращает популярных публикации и поиск пользователей", async () => {
    const { baseUrl } = server();
    const author = await registerUser(baseUrl, { name: "Explore Автор", username: `explore${Date.now()}` });
    const viewer = await registerUser(baseUrl);
    const created = expectOk(await author.api.post("/api/social/posts", { caption: "В Explore" }), z.object({ post: socialPost })).post;
    const explore = expectOk(await viewer.api.get("/api/social/explore"), socialExploreBody);
    expect(explore.posts.map((post) => post.id)).toContain(created.id);
    const search = expectOk(await viewer.api.get(`/api/social/explore?q=${author.username}`), socialExploreBody);
    expect(search.users.map((user) => user.id)).toContain(author.id);
  });

  test("архив, закрепление, черновик и восстановление работают только для автора", async () => {
    const { baseUrl } = server();
    const author = await registerUser(baseUrl);
    const other = await registerUser(baseUrl);
    const created = expectOk(await author.api.post("/api/social/posts", { caption: "В архив" }), z.object({ post: socialPost })).post;
    const archived = expectOk(await author.api.post(`/api/social/posts/${created.id}/archive`, { archived: true }), z.object({ post: socialPost })).post;
    expect(archived.archived).toBe(true);
    expect((await author.api.get("/api/social/feed?tab=recommended")).body.posts.map((post: { id: string }) => post.id)).not.toContain(created.id);
    expectError(await other.api.post(`/api/social/posts/${created.id}/pin`, { pinned: true }), 404, "Публикация не найдена");
    const draft = expectOk(await author.api.post("/api/social/posts", { draft: true }), z.object({ post: socialPost })).post;
    expect(draft.status).toBe("draft");
    expect(expectOk(await author.api.get("/api/social/me/posts?state=drafts"), socialPostStateBody).posts.map((post) => post.id)).toContain(draft.id);
    await author.api.delete(`/api/social/posts/${created.id}`);
    expect(expectOk(await author.api.get("/api/social/me/posts?state=deleted"), socialPostStateBody).posts.map((post) => post.id)).toContain(created.id);
    expectOk(await author.api.post(`/api/social/posts/${created.id}/restore`), z.object({ post: socialPost }));
  });
});
