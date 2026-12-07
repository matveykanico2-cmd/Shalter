import { useQueryClient } from "@tanstack/react-query";
import { Suspense, useEffect } from "react";

import { openDm } from "@/entities/chat";
import { useSession } from "@/entities/session";
import { closeContactEditor, closeUserProfile, useContactEditor, useOpenedProfile, userQueries } from "@/entities/user";

import { lazyView } from "@/shared/lib/lazy-view";
import { Dialog } from "@/shared/ui";

const EditContactDialog = lazyView(() => import("./edit-contact-dialog").then((m) => m.EditContactDialog));
const UserProfilePanel = lazyView(() => import("./user-profile-panel").then((m) => m.UserProfilePanel));

/** Панель профиля, открытая через openUserProfile(id) откуда угодно, — одна на приложение. */
export function UserProfileHost() {
  const userId = useOpenedProfile();
  const editor = useContactEditor();
  const me = useSession().data?.user;
  const client = useQueryClient();
  useEffect(() => () => closeContactEditor(), []);
  if (!me) return null;
  // key: другой человек — своё состояние (вкладка, окна поверх).
  return (
    <>
      {userId ? (
        <Suspense fallback={<Dialog title="Профиль" onClose={closeUserProfile}><p role="status">Загрузка профиля…</p></Dialog>}>
          <UserProfilePanel key={userId} userId={userId} me={me} />
        </Suspense>
      ) : null}
      {editor ? (
        <Suspense fallback={<Dialog title="Контакт" onClose={closeContactEditor}><p role="status">Загрузка…</p></Dialog>}>
          <EditContactDialog
            user={editor.user}
            contactName={editor.localName}
            note={null}
            photo={null}
            openDm={async () => (await openDm(editor.user.id, editor.user.name, editor.user.avatarColor)).chat.id}
            onSaved={() => {
              closeContactEditor();
              void client.invalidateQueries({ queryKey: userQueries.contacts().queryKey });
              void client.invalidateQueries({ queryKey: userQueries.profile(editor.user.id).queryKey });
            }}
            onClose={closeContactEditor}
          />
        </Suspense>
      ) : null}
    </>
  );
}
