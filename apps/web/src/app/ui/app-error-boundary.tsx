import { Component, type ErrorInfo, type ReactNode, useEffect } from "react";

import { browserNavigateBack } from "@/shared/lib/navigate-back";

import { hideBootSplash } from "../model/boot-splash";

import styles from "./app-error-boundary.module.css";

type Props = { children?: ReactNode };
type State = { failed: boolean };

/** Последняя защита оболочки: ошибка экрана не должна оставлять нативное приложение белым. */
export class AppErrorBoundary extends Component<Props, State> {
  public state: State = { failed: false };

  public static getDerivedStateFromError(): State {
    return { failed: true };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Необработанная ошибка интерфейса Shalter", error, info.componentStack);
  }

  public render() {
    return this.state.failed ? <AppErrorScreen /> : this.props.children;
  }
}

/** Также используется errorElement роутера для ошибок внутри экранов. */
export function AppErrorScreen() {
  useEffect(() => {
    hideBootSplash();

    // Если ошибка вызвана временным обрывом сети, не оставляем пользователя
    // на экране ошибки после восстановления соединения.
    const retryWhenOnline = () => window.location.reload();
    window.addEventListener("online", retryWhenOnline, { once: true });
    return () => window.removeEventListener("online", retryWhenOnline);
  }, []);

  return (
    <main className={styles.screen} role="alert">
      <div aria-hidden="true" className={styles.holidayMark}>❄ ✦ 🎄 ✦ ❄</div>
      <h1>Не удалось открыть экран</h1>
      <p>Проверьте подключение к интернету и попробуйте ещё раз. После восстановления сети загрузка повторится автоматически. Ваши сообщения и данные аккаунта не потеряны.</p>
      <button type="button" onClick={() => window.location.reload()}>
        Повторить загрузку
      </button>
      <button type="button" onClick={() => browserNavigateBack()}>
        Назад
      </button>
    </main>
  );
}
