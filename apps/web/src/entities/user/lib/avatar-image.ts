/** Возвращает фото аватара, включая старые профили, где фото есть только в галерее. */
export function getAvatarImage(user: { avatarImage?: string | null; avatarImages?: readonly unknown[] | null } | null | undefined): string | null {
  if (user?.avatarImage) return user.avatarImage;
  const first = user?.avatarImages?.[0];
  if (typeof first === "string") return first || null;
  if (!first || typeof first !== "object") return null;
  const image = first as { poster?: unknown; url?: unknown };
  if (typeof image.poster === "string" && image.poster) return image.poster;
  return typeof image.url === "string" && image.url ? image.url : null;
}
