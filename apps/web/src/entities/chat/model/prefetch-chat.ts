import type { QueryClient } from "@tanstack/react-query";

import { chatQueries } from "../api/chat-queries";

/** Подготавливаем шапку. Историю запрашивает только открытый чат: запрос отмечает сообщения прочитанными. */
export function prefetchChat(client: QueryClient, chatId: string) {
  return client.prefetchQuery(chatQueries.card(chatId));
}
