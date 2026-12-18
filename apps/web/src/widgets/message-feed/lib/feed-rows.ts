// Строки ленты — как renderList в public/js/views/chatView.js: плашка дня перед первым
// сообщением дня, «Непрочитанные сообщения» перед первым непрочитанным, серии сообщений
// одного автора (одного типа, в пределах 5 минут) склеиваются.
import { type FeedMessage, isCallLogMessage } from "@/entities/message";

const GROUP_WINDOW_MS = 5 * 60 * 1000;

export type FeedRow =
  | { kind: "day"; key: string; label: string; at: string }
  | { kind: "unread"; key: string }
  | { kind: "message"; key: string; message: FeedMessage; groupStart: boolean; groupEnd: boolean };

export function sameDay(a: string | Date, b: string | Date) {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

/** «Сегодня», «Вчера», «12 октября», в прошлые годы — с годом. */
export function dayLabel(iso: string, now = new Date()) {
  if (sameDay(iso, now)) return "Сегодня";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(iso, yesterday)) return "Вчера";
  const d = new Date(iso);
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

export function feedRows(messages: readonly FeedMessage[], firstUnreadId: string | null, now = new Date(), viewerId?: string): FeedRow[] {
  // History can contain hundreds or thousands of messages. Parse each timestamp once:
  // the old implementation constructed several Date objects per message while checking
  // day separators and grouping, on every live update. That work ran on the UI thread.
  const visible = viewerId
    ? messages.filter((m) => !(m.type === "call" && m.senderId === viewerId && !/· \d+:\d{2}/.test(m.text ?? "")))
    : messages;
  const dated = visible.map((message) => {
    const date = new Date(message.createdAt);
    return { message, date, day: dayKey(date), time: date.getTime() };
  });
  const rows: FeedRow[] = [];
  const nowDay = dayKey(now);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayDay = dayKey(yesterday);
  const sameRun = (a: (typeof dated)[number] | undefined, b: (typeof dated)[number] | undefined) =>
    !!a &&
    !!b &&
    a.message.senderId === b.message.senderId &&
    !a.message.anonymous === !b.message.anonymous &&
    a.message.type === b.message.type &&
    a.day === b.day &&
    Math.abs(b.time - a.time) < GROUP_WINDOW_MS;

  dated.forEach((entry, i) => {
    const { message: m } = entry;
    const prev = dated[i - 1];
    const next = dated[i + 1];
    if (!prev || prev.day !== entry.day) {
      const label = entry.day === nowDay
        ? "Сегодня"
        : entry.day === yesterdayDay
          ? "Вчера"
          : entry.date.toLocaleDateString("ru-RU", { day: "numeric", month: "long", ...(entry.date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
      rows.push({ kind: "day", key: `day:${m.id}`, label, at: m.createdAt });
    }
    if (m.id === firstUnreadId) rows.push({ kind: "unread", key: `unread:${m.id}` });
    rows.push({ kind: "message", key: m.id, message: m, groupStart: !sameRun(prev, entry), groupEnd: !sameRun(entry, next) });
  });
  return rows;
}

/**
 * Последнее своё сообщение, которое правится стрелкой вверх — как onEditLast в
 * public/js/views/chatView.js: не пересланное, не стикер, не подарок, не звонок, не опрос, с текстом.
 */
export function lastEditable(messages: readonly FeedMessage[], meId: string) {
  return (
    messages.findLast(
      (m) =>
        m.senderId === meId &&
        !m.pending &&
        !m.forwardedFrom &&
        m.type !== "system" &&
        m.type !== "sticker" &&
        m.type !== "gift" &&
        !isCallLogMessage(m) &&
        !!m.text?.trim() &&
        !m.attachments?.some((a) => (a as { kind?: string }).kind === "poll")
    ) ?? null
  );
}
