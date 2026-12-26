/** Возвращает фото аватара, включая старые профили, где фото есть только в галерее. */
export function getAvatarImage(user: { avatarImage?: string | null; avatarImages?: readonly unknown[] | null } | null | undefined): string | null {
  if (user?.avatarImage) return user.avatarImage;
  // Старые/рассинхронизированные профили могут содержать emoji первым элементом,
  // хотя поле avatarEmoji уже пустое. Не останавливаемся на пустой записи:
  // берём первое реально доступное фото из галереи.
  for (const entry of user?.avatarImages ?? []) {
    if (typeof entry === "string") {
      if (entry) return entry;
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const image = entry as { poster?: unknown; url?: unknown; kind?: unknown };
    if (typeof image.poster === "string" && image.poster) return image.poster;
    if (typeof image.url === "string" && image.url) return image.url;
  }
  return null;
}
