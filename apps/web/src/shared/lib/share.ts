export type InternalShareRequest = { text: string; url: string | null; file: null };

/** Сигнал для оболочки выбора чата; shared не зависит от feature-слоя. */
export function requestChatShare(payload: InternalShareRequest) {
  window.dispatchEvent(new CustomEvent<InternalShareRequest>("shalter:share", { detail: payload }));
}
