import { QueryClient } from "@tanstack/react-query";

import { ApiError } from "@/shared/api";

export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        // Keep recently visited screens warm across short navigation gaps.
        gcTime: 10 * 60_000,
        // Keep recently visited screens in memory so returning to a chat or profile
        // does not immediately trigger another round-trip on mobile networks.
        gcTime: 15 * 60_000,
        refetchOnReconnect: true,
        // Retry transient network/server failures once; never retry client errors.
        retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 1,
        retryDelay: (attempt) => Math.min(750 * 2 ** attempt, 3_000),
      },
    },
  });
