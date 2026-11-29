import { createSocialReelBody, socialReelsBody } from "@shalter/shared/schemas/social";

import { http } from "@/shared/api";

export const reelsQuery = { queryKey: ["social", "reels"], initialPageParam: null as string | null, queryFn: async ({ pageParam, signal }: { pageParam: string | null; signal: AbortSignal }) => socialReelsBody.parse(await http.get(`/api/social/reels${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`, signal)), getNextPageParam: (page: { nextCursor: string | null }) => page.nextCursor };
export const createReel = (body: unknown) => http.post("/api/social/reels", createSocialReelBody.parse(body));
export const viewReel = (id: string) => http.post(`/api/social/reels/${encodeURIComponent(id)}/view`);
