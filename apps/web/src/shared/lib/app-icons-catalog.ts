// Каталог иконок приложения и их SVG — без зависимостей: его же берёт scripts/gen-app-icons.mjs,
// который рисует иконки для Android, iOS и рабочего стола (node запускает TypeScript сам).
export type AppIcon = { id: string; label: string; premium?: boolean; bg: string[]; body: string; wing: string; tail: string };

export const APP_ICONS: readonly AppIcon[] = [
  { id: "classic", label: "Чёрно-белая", bg: ["#111111"], body: "#ffffff", wing: "#a8a8a8", tail: "#e4e4e4" },
  { id: "night", label: "Ночная", bg: ["#1c2333"], body: "#ffffff", wing: "#6f8fe0", tail: "#9fb3e6" },
  { id: "mint", label: "Мятная", bg: ["#12b886"], body: "#ffffff", wing: "#a6ead4", tail: "#cff5e8" },
  { id: "sunset", label: "Закат", bg: ["#ff7a45"], body: "#ffffff", wing: "#ffc2a6", tail: "#ffe0d1" },
  { id: "light", label: "Светлая", bg: ["#ffffff"], body: "#3d6df0", wing: "#a9c4fb", tail: "#7fa0f5" },
  { id: "premium", label: "Premium", premium: true, bg: ["#7b5cff", "#e352d6"], body: "#ffffff", wing: "#e6c9ff", tail: "#f3dcff" },
  { id: "gold", label: "Золотая", premium: true, bg: ["#f7c948", "#e08e0b"], body: "#ffffff", wing: "#ffe7a3", tail: "#fff2cc" },
  { id: "aurora", label: "Аврора", premium: true, bg: ["#00c6a7", "#1e4ed8"], body: "#ffffff", wing: "#9debdc", tail: "#c6f3ea" },
  { id: "cosmos", label: "Космос", premium: true, bg: ["#1a1446", "#5b2bd6"], body: "#ffffff", wing: "#b9a5ff", tail: "#ffd166" },
  { id: "neon", label: "Неон", premium: true, bg: ["#0b0b14"], body: "#ff3ea5", wing: "#25e0ff", tail: "#a35bff" },
];

export const DEFAULT_APP_ICON = "classic";

const CLASSIC: AppIcon = { id: "classic", label: "Чёрно-белая", bg: ["#111111"], body: "#ffffff", wing: "#a8a8a8", tail: "#e4e4e4" };
export const findAppIcon = (id: string | null | undefined): AppIcon => APP_ICONS.find((i) => i.id === id) ?? APP_ICONS[0] ?? CLASSIC;

// Знак Shalter в координатах 512×512 (как public/icons/icon.svg).
const glyph = (i: AppIcon) =>
  `<path fill="${i.body}" d="M65 186L397 131L357 333L77 336Z"/><path fill="${i.wing}" d="M397 131L250 235L357 333Z"/><path fill="${i.tail}" d="M134 336L214 340L138 437Z"/>`;

function background(i: AppIcon, shape: "circle" | "square", gradId: string) {
  const [from, to] = i.bg;
  const fill = to ? `url(#${gradId})` : from;
  const defs = to
    ? `<defs><linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>`
    : "";
  const base = defs + (shape === "circle" ? `<circle cx="256" cy="256" r="256" fill="${fill}"/>` : `<rect width="512" height="512" fill="${fill}"/>`);
  return base;
}
}

type SvgOptions = { shape?: "circle" | "square"; withGlyph?: boolean; withBackground?: boolean; glyphScale?: number };

/** SVG иконки: circle — как значок вкладки и заставка; square — во весь квадрат (iOS, Android). */
export function appIconSvg(icon: string | AppIcon, options: SvgOptions | "circle" | "square" = {}) {
  const { shape = "circle", withGlyph = true, withBackground = true, glyphScale } = typeof options === "string" ? { shape: options } : options;
  const i = typeof icon === "string" ? findAppIcon(icon) : icon;
  // Центр знака (231, 284) — в центр холста; масштаб < 1 оставляет поля по краям.
  const k = glyphScale ?? (shape === "square" ? 0.82 : 1);
  const g = withGlyph
    ? k === 1
      ? glyph(i)
      : `<g transform="translate(${(256 - 231 * k).toFixed(2)} ${(256 - 284 * k).toFixed(2)}) scale(${k})">${glyph(i)}</g>`
    : "";
  const holiday = `<g aria-hidden="true">
    <path d="M302 112 346 24Q363 8 386 20L423 47Q439 62 425 79L360 139Z" fill="#e53945" stroke="#fff" stroke-width="12" stroke-linejoin="round"/>
    <path d="M300 111Q355 91 405 112L391 144Q344 125 288 149Z" fill="#fff" stroke="#e8edf5" stroke-width="8" stroke-linejoin="round"/>
    <circle cx="426" cy="49" r="19" fill="#fff"/>
    <path d="M90 95l8 18 18 8-18 8-8 18-8-18-18-8 18-8zM420 245l7 16 16 7-16 7-7 16-7-16-16-7 16-7zM100 390l6 14 14 6-14 6-6 14-6-14-14-6 14-6z" fill="#fff" opacity=".92"/>
    <circle cx="445" cy="365" r="7" fill="#f8d56b"/><circle cx="72" cy="250" r="6" fill="#f8d56b"/>
  </g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${withBackground ? background(i, shape, `g-${i.id}`) : ""}${g}${withGlyph ? holiday : ""}</svg>`;
}
