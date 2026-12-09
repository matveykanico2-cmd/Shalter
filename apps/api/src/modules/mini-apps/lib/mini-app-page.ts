// Страница мини-приложения бота — page() из server/routes/miniAppHost.js.

// Песочница: скрипты и формы разрешены, но страница не получает origin Shalter.
export const MINI_APP_CSP = "sandbox allow-scripts allow-forms allow-popups allow-modals; frame-ancestors 'self'";

const SDK_TAG = '<script src="/js/shalter-web-app.js"></script>';

function withSdk(code: string): string {
  if (code.includes("shalter-web-app.js")) return code;

  // Полный документ может быть без <head> (например, минимальный HTML от конструктора).
  // Во всех вариантах добавляем SDK, иначе Shalter.WebApp не появится и мост не заработает.
  if (/<head(?:\s[^>]*)?>/i.test(code)) {
    return code.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}\n${SDK_TAG}`);
  }
  if (/<html(?:\s[^>]*)?>/i.test(code)) {
    return code.replace(/<html(?:\s[^>]*)?>/i, (html) => `${html}\n<head>${SDK_TAG}</head>`);
  }
  return `<head>${SDK_TAG}</head>\n${code}`;
}

/** Целая страница сохраняется, SDK гарантированно подключается; фрагмент оборачивается в документ. */
export function miniAppPage(bot: { appCode?: string | null; appName?: string | null }, botUser: { name?: string } | undefined): string {
  const code = bot.appCode ?? "";
  const title = (bot.appName || botUser?.name || "Приложение").replace(/[<>&]/g, "");
  if (/<html[\s>]/i.test(code)) return withSdk(code);
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${title}</title>
${code.includes("shalter-web-app.js") ? "" : SDK_TAG}
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 16px; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.45; }
</style>
</head>
<body>
${code}
</body>
</html>`;
}
