/** Быстрый профиль устройства для выбора безопасных ограничений памяти и первого экрана. */
export function isLowEndDevice() {
  if (typeof navigator === "undefined") return false;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const cores = navigator.hardwareConcurrency;
  // iOS Safari/WKWebView does not expose deviceMemory, and its reported CPU
  // count is not a useful proxy for the WebView memory budget. Treat Apple
  // mobile devices as constrained so feeds mount fewer rich message rows.
  const appleMobile =
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return appleMobile ||
    connection?.saveData === true ||
    /^(slow-2g|2g|3g)$/.test(connection?.effectiveType ?? "") ||
    (memory != null && memory <= 3) ||
    (cores != null && cores <= 4);
}

export function markDeviceProfile() {
  if (typeof document === "undefined") return;
  document.documentElement.toggleAttribute("data-low-end", isLowEndDevice());
}
