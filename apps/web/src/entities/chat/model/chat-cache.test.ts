import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { chatQueries } from "../api/chat-queries";

import { chatCache } from "./chat-cache";
import type { ChatCard, ChatSummary } from "./types";

describe("chatCache.setDraft", () => {
  it("черновик — и в списке, и в карточке открытого чата (поле ввода берёт его оттуда)", () => {
    const client = new QueryClient();
    const chat = { id: "c_1", draft: null } as unknown as ChatSummary;
    client.setQueryData(chatQueries.list().queryKey, [chat]);
    client.setQueryData(chatQueries.card("c_1").queryKey, { chat } as never);

    chatCache.setDraft(client, "c_1", "😀🐻");
    expect(client.getQueryData(chatQueries.list().queryKey)?.[0]?.draft).toBe("😀🐻");
    expect((client.getQueryData(chatQueries.card("c_1").queryKey) as { chat: ChatSummary }).chat.draft).toBe("😀🐻");

    chatCache.setDraft(client, "c_1", "");
    expect((client.getQueryData(chatQueries.card("c_1").queryKey) as { chat: ChatSummary }).chat.draft).toBeNull();
  });
});

it("обновляет статус только в затронутых запросах и пропускает повторы", () => {
  const client = new QueryClient();
  const updatedUser = { id: "u_1", online: false, lastSeen: "2026-12-01T10:00:00Z" };
  const chat = { id: "c_1", otherUser: updatedUser } as ChatSummary;
  const unrelated = { id: "c_2", otherUser: { id: "u_2", online: true } } as ChatSummary;
  const listKey = chatQueries.list().queryKey;
  const cardKey = chatQueries.card(chat.id).queryKey;
  const otherKey = chatQueries.card(unrelated.id).queryKey;
  client.setQueryData(listKey, [chat, unrelated]);
  client.setQueryData(cardKey, { chat, members: [updatedUser] } as ChatCard);
  client.setQueryData(otherKey, { chat: unrelated, members: [] } as ChatCard);

  chatCache.patchOtherUser(client, updatedUser.id, { online: true });
  chatCache.patchOtherUser(client, updatedUser.id, { online: true });
  chatCache.patchCardUser(client, chat.id, updatedUser.id, { online: true });

  expect(client.getQueryData(listKey)?.[0]?.otherUser).toMatchObject({ online: true, lastSeen: updatedUser.lastSeen });
  expect(client.getQueryData(cardKey)?.members[0]?.online).toBe(true);
  expect(client.getQueryState(listKey)?.dataUpdateCount).toBe(2);
  expect(client.getQueryState(cardKey)?.dataUpdateCount).toBe(2);
  expect(client.getQueryState(otherKey)?.dataUpdateCount).toBe(1);
});
