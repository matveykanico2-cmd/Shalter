import { QueryClient } from "@tanstack/react-query";

import { ApiError } from "@/shared/api";

export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        // Повторяем сетевую/серверную ошибку только один раз: длинная цепочка
        // таймаутов оставляла мобильный экран загрузки на десятки секунд.
        retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 1,
        retryDelay: 750,
      },
    },
  });
