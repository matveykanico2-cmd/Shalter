import type { SelfUser } from "@/entities/session";
import { openUserProfile } from "@/entities/user";

import { Avatar, Menu, type MenuItem } from "@/shared/ui";

import { closeMainMenu, useMainMenuAt } from "../model/main-menu-store";
import { useMainMenu } from "../model/use-main-menu";

import styles from "./main-menu-host.module.css";

type Props = {
  me: SelfUser;
  onOpenAi?: () => void;
  /** Пункты разделов со своим окном (игры, загрузки) — их подключает оболочка. */
  extra?: readonly MenuItem[];
};

/** Главное меню (openSidebarMenu в public/js/components/sidebarMenu.js), открытое через openMainMenu. */
export function MainMenuHost({ me, onOpenAi, extra }: Props) {
  const at = useMainMenuAt();
  const items = useMainMenu({ me, onOpenProfile: () => openUserProfile(me.id), onOpenAi, extra });
  return at ? (
    <Menu
      at={at}
      items={items}
      label="Меню"
      sheet={false}
      onClose={closeMainMenu}
      header={(
        <div className={styles.header}>
          <Avatar name={me.name || me.phone || "?"} color={me.avatarColor} image={me.avatarImage} emoji={me.avatarEmoji} size={46} online />
          <div className={styles.identity}>
            <strong>{me.name || me.phone || "Аккаунт"}</strong>
            <span>{me.username ? `@${me.username}` : "Личный аккаунт"}</span>
          </div>
          <span className={styles.status} aria-hidden="true" />
        </div>
      )}
    />
  ) : null;
}
