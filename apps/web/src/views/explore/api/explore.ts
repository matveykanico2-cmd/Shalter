import { socialSearchHistoryBody } from "@shalter/shared/schemas/social";

import { http } from "@/shared/api";

export const socialSearchHistoryQuery = () => ({ queryKey: ["social", "search-history"], queryFn: async ({ signal }: { signal: AbortSignal }) => socialSearchHistoryBody.parse(await http.get("/api/social/search-history", signal)) });
export const clearSocialSearchHistory = (query?: string) => http.delete(`/api/social/search-history${query ? `?q=${encodeURIComponent(query)}` : ""}`);
