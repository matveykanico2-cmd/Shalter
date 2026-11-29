type SplashWindow = Window & { __splashStart?: number; __splashExit?: (done: () => void) => void };

/**
 * Убрать заставку из index.html после первой отрисовки экрана (эффект срабатывает, когда
 * дочерние экраны уже отрисованы) — removeSplash в public/js/app.js:
 * в первый раз за сессию заставка держится хотя бы 0,6 с, щит улетает вперёд и буквы гаснут.
 */
export function hideBootSplash() {
  const splash = document.getElementById("boot-splash");
  if (!splash || splash.dataset.hiding) return;
  splash.dataset.hiding = "1";
  let first = false;
  try {
    first = !sessionStorage.getItem("shalter.splashShown");
    sessionStorage.setItem("shalter.splashShown", "1");
  } catch {
    // Хранилище недоступно — без задержки.
  }
  const w = window as SplashWindow;
  const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Короткая защита от белого кадра на холодном старте, но без долгой заставки
  // поверх уже готового интерфейса (особенно заметно на мобильном WebView).
  const wait = first && !reduced ? Math.max(0, 250 - (Date.now() - (w.__splashStart ?? Date.now()))) : 0;
  const hide = () => {
    splash.style.opacity = "0";
    splash.style.visibility = "hidden";
    setTimeout(() => splash.remove(), 60);
  };
  setTimeout(() => (first && w.__splashExit ? w.__splashExit(hide) : hide()), wait);
}
