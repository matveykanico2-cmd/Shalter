import { describe, expect, it } from "vitest";

import { getAvatarImage } from "./avatar-image";

describe("getAvatarImage", () => {
  it("prefers the explicit avatar image", () => {
    expect(getAvatarImage({ avatarImage: "/avatar.webp", avatarImages: [{ url: "/gallery.webp" }] })).toBe("/avatar.webp");
  });

  it("uses the first gallery poster for older profiles", () => {
    expect(getAvatarImage({ avatarImages: [{ poster: "/poster.webp", url: "/video.mp4" }] })).toBe("/poster.webp");
  });

  it("falls back to the first gallery URL when no poster exists", () => {
    expect(getAvatarImage({ avatarImages: [{ url: "/gallery.webp" }] })).toBe("/gallery.webp");
  });

  it("skips an empty emoji entry and finds a later photo when avatarEmoji is missing", () => {
    expect(getAvatarImage({ avatarImages: [{ kind: "emoji", emoji: "🌻", url: "" }, { kind: "image", poster: "/photo-poster.webp", url: "/photo.webp" }] })).toBe("/photo-poster.webp");
  });

  it("supports legacy string entries in the gallery", () => {
    expect(getAvatarImage({ avatarImages: ["/legacy.webp"] })).toBe("/legacy.webp");
  });

  it("uses the gallery URL when the poster is empty", () => {
    expect(getAvatarImage({ avatarImages: [{ poster: "", url: "/gallery.webp" }] })).toBe("/gallery.webp");
  });

  it("returns null when the profile has no usable image", () => {
    expect(getAvatarImage({ avatarImages: [null, { url: 42 }] })).toBeNull();
  });
});
