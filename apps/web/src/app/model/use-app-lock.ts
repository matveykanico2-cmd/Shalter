import { useEffect, useState } from "react";

import type { Settings } from "@/entities/settings";

import { hasPasscode } from "@/shared/lib/passcode";

/**
 * Код-пароль устройства запрашивается при запуске и после любого ухода приложения в фон.
 * Не оставляем окно в 5 секунд: в это время содержимое чатов было доступно без повторной проверки.
 * «Пароль при запуске» из настроек аккаунта запрашивается один раз за загрузку страницы.
 */
export function useAppLock(settings: Settings | undefined) {
  const [passcode, setPasscode] = useState(hasPasscode);
  const [passwordDone, setPasswordDone] = useState(false);
  // Только настройки на момент запуска: включили «Пароль при запуске» сейчас — спросит со следующего.
  const [onLaunch, setOnLaunch] = useState<boolean | null>(null);
  if (onLaunch === null && settings) setOnLaunch(!!settings.requirePasswordOnLaunch);

  useEffect(() => {
    const lock = () => {
      if (hasPasscode()) setPasscode(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") lock();
    };
    // Lock on backgrounding, not five seconds after it: quick app switches must not
    // expose chat contents when the user returns from the app switcher.
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", lock);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", lock);
    };
  }, []);

  return {
    passcode,
    password: !passwordDone && !!onLaunch,
    unlockPasscode: () => setPasscode(false),
    unlockPassword: () => setPasswordDone(true),
  };
}
