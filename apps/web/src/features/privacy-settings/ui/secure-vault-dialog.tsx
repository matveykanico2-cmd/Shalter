import { useState } from "react";

import { createSecureVault, deleteSecureVault, saveSecureVault, unlockSecureVault, type VaultNote } from "@/shared/lib/secure-vault";
import { Button, Dialog, TextField } from "@/shared/ui";

import styles from "./privacy.module.css";

/** Зашифрованные локальные заметки. Пароль и расшифрованный текст не сохраняются в браузерном хранилище. */
export function SecureVaultDialog({ exists, onClose, onDeleted }: { exists: boolean; onClose: () => void; onDeleted: () => void }) {
  const [passphrase, setPassphrase] = useState("");
  const [repeat, setRepeat] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [notes, setNotes] = useState<VaultNote[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const enter = async () => {
    setError(null);
    if (!exists) {
      if (passphrase.length < 10) return setError("Пароль сейфа должен содержать минимум 10 символов");
      if (passphrase !== repeat) return setError("Пароли не совпадают");
    }
    setBusy(true);
    try {
      if (!exists) {
        await createSecureVault(passphrase);
        setNotes([]);
      } else {
        const found = await unlockSecureVault(passphrase);
        if (!found) return setError("Неверный пароль или сейф повреждён");
        setNotes(found);
      }
      setUnlocked(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось открыть сейф");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle || !cleanBody) return setError("Заполните название и содержимое");
    const next = editing
      ? notes.map((note) => note.id === editing ? { ...note, title: cleanTitle, body: cleanBody, updatedAt: Date.now() } : note)
      : [...notes, { id: crypto.randomUUID(), title: cleanTitle, body: cleanBody, updatedAt: Date.now() }];
    setBusy(true);
    setError(null);
    try {
      await saveSecureVault(passphrase, next);
      setNotes(next);
      setTitle("");
      setBody("");
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить заметку");
    } finally {
      setBusy(false);
    }
  };

  const edit = (note: VaultNote) => {
    setEditing(note.id);
    setTitle(note.title);
    setBody(note.body);
    setError(null);
  };

  const remove = async (id: string) => {
    const next = notes.filter((note) => note.id !== id);
    setBusy(true);
    setError(null);
    try {
      await saveSecureVault(passphrase, next);
      setNotes(next);
      if (editing === id) { setEditing(null); setTitle(""); setBody(""); }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить заметку");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Защищённый сейф" onClose={onClose}>
      {!unlocked ? (
        <form className={styles.field} onSubmit={(e) => { e.preventDefault(); void enter(); }}>
          <p className={styles.hint}>{exists ? "Введите пароль сейфа. Без него заметки нельзя расшифровать." : "Создайте отдельный пароль. Заметки будут зашифрованы на этом устройстве."}</p>
          <TextField type="password" autoComplete="new-password" placeholder="Пароль сейфа (от 10 символов)" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          {!exists ? <TextField type="password" autoComplete="new-password" placeholder="Повторите пароль" value={repeat} onChange={(e) => setRepeat(e.target.value)} /> : null}
          {error ? <p className={styles.error}>{error}</p> : null}
          <Button type="submit" disabled={busy}>{busy ? "Открываем…" : exists ? "Открыть сейф" : "Создать сейф"}</Button>
        </form>
      ) : (
        <div className={styles.field}>
          <p className={styles.hint}>Заметки хранятся только в зашифрованном виде на этом устройстве. Потеря пароля означает потерю доступа к данным.</p>
          {notes.map((note) => (
            <div key={note.id} className={styles.vaultNote}>
              <button type="button" className={styles.vaultNoteTitle} onClick={() => edit(note)}>{note.title}</button>
              <button type="button" className={styles.linkButton} disabled={busy} onClick={() => void remove(note.id)}>Удалить</button>
            </div>
          ))}
          {!notes.length ? <p className={styles.empty}>Сейф пуст</p> : null}
          <TextField placeholder="Название заметки" value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea className={styles.vaultTextarea} rows={5} placeholder="Секретная заметка" value={body} onChange={(e) => setBody(e.target.value)} />
          {error ? <p className={styles.error}>{error}</p> : null}
          <div className={styles.actions}>
            {editing ? <Button variant="link" onClick={() => { setEditing(null); setTitle(""); setBody(""); setError(null); }}>Отмена</Button> : null}
            <Button disabled={busy} onClick={() => void save()}>{editing ? "Сохранить" : "Добавить заметку"}</Button>
          </div>
          <Button variant="link" onClick={() => { setUnlocked(false); setPassphrase(""); setNotes([]); }}>Заблокировать сейф</Button>
          <Button variant="danger" disabled={busy} onClick={() => { if (window.confirm("Удалить сейф и все заметки без возможности восстановления?")) { deleteSecureVault(); onDeleted(); onClose(); } }}>Удалить сейф</Button>
        </div>
      )}
    </Dialog>
  );
}
