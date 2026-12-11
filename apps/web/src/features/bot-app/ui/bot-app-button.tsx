import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { botAppQueries } from "../api/bot-app";

import styles from "./bot-app.module.css";
import { MiniApp } from "./mini-app";

/** Открывает мини-приложение бота из шапки чата или его профиля. */
export function BotAppButton({
  bot,
  chatId = null,
  placement = "header",
}: {
  bot: { id: string; name: string };
  chatId?: string | null;
  placement?: "header" | "profile";
}) {
  const app = useQuery(botAppQueries.audience(bot.id)).data?.app;
  const [open, setOpen] = useState(false);
  if (!app) return null;

  const profile = placement === "profile";
  return (
    <>
      <button
        type="button"
        className={profile ? styles.profileButton : styles.headerButton}
        title={profile ? "Открыть приложение" : app.name}
        aria-label={profile ? "Открыть приложение" : `Открыть приложение: ${app.name}`}
        onClick={() => setOpen(true)}
      >
        {profile ? <span aria-hidden="true">🤖</span> : <span aria-hidden="true">🤖</span>}
        <span className={profile ? styles.profileLabel : styles.headerLabel}>{profile ? "Открыть приложение" : app.name}</span>
      </button>
      {open ? <MiniApp target={{ botId: bot.id, botName: bot.name, chatId, appName: app.name }} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
