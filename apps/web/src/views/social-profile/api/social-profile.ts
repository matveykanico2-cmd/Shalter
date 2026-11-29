import { followBody, socialUsersBody } from "@shalter/shared/schemas/social";

import { http } from "@/shared/api";

export const followProfile = (id: string, following: boolean) => http.post(`/api/social/users/${encodeURIComponent(id)}/follow`, followBody.parse({ following }));
export const setProfileBlocked = (id: string, blocked: boolean) => http.post(`/api/users/${encodeURIComponent(id)}/block`, { blocked });
export const profileUsersQuery = (id: string, kind: "followers" | "following") => ({ queryKey: ["social", kind, id], queryFn: async ({ signal }: { signal: AbortSignal }) => socialUsersBody.parse(await http.get(`/api/social/profiles/${encodeURIComponent(id)}/${kind}`, signal)) });
