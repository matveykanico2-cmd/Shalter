import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useNavigate } from "react-router";

import { openDm } from "@/entities/chat";
import { useSession } from "@/entities/session";
import { closeContactEditor, closeUserProfile, useContactEditor, useOpenedProfile, userQueries } from "@/entities/user";

import { EditContactDialog } from "./edit-contact-dialog";

/** Панель профиля, открытая через openUserProfile(id) откуда угодно, — одна на приложение. */
export function UserProfileHost() {
  const userId = useOpenedProfile();
  const navigate = useNavigate();
  const editor = useContactEditor();
  const me = useSession().data?.user;
  const client = useQueryClient();
  useEffect(() => () => closeContactEditor(), []);
  useEffect(() => {
    if (!userId) return;
    void navigate(`/social-profile/${encodeURIComponent(userId)}`);
    closeUserProfile();
  }, [navigate, userId]);
  if (!me) return null;
  // key: другой человек — своё состояние (вкладка, окна поверх).
  return (
    <>
      {editor ? (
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
      ) : null}
    </>
  );
}
