import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { errorText } from "@/shared/lib/error-text";
import { Button, PhoneField, TextField } from "@/shared/ui";

import { checkRecoveryPair, finishPairRecovery, type SignedInUser } from "../api/sign-in";

import styles from "./sign-in.module.css";

type Props = {
  onSignedIn: (user: SignedInUser) => void;
  onBack: () => void;
};

/** «Забыли пароль?» (renderRecoverPanel): почта и телефон аккаунта → код из письма и новый пароль. */
export function RecoverPanel({ onSignedIn, onBack }: Props) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [delivery, setDelivery] = useState<"chat" | "email">("chat");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [via, setVia] = useState<"email" | "chat">("email");
  const check = useMutation({
    mutationFn: () => checkRecoveryPair(email.trim(), phone, delivery),
    onSuccess: (res) => {
      setVia(res.via);
      setCode("");
      setStep("code");
    },
  });
  const reset = useMutation({
    mutationFn: () => finishPairRecovery(email.trim(), phone, code.trim(), password),
    onSuccess: ({ user }) => onSignedIn(user),
  });
  const pending = check.isPending || reset.isPending;
  const error = step === "email" ? check.error : reset.error;
  const supportMail = `mailto:shalter.support@gmail.com?subject=${encodeURIComponent("Восстановление доступа к Shalter")}&body=${encodeURIComponent(
    "Здравствуйте! Не могу восстановить доступ к аккаунту Shalter.\n\nМой username, email или другие данные для идентификации:\n\n"
  )}`;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step === "email") check.mutate();
    else reset.mutate();
  };

  return (
    <div className={styles.panel}>
      <p className={styles.title}>Забыли пароль?</p>
      <p className={styles.instructions}>
        {step === "email"
          ? "Укажите почту и номер телефона, привязанные к аккаунту. Мы сверим их и отправим одноразовый код."
          : via === "chat"
            ? "Письмо не дошло, поэтому код пришёл в чат «Shalter» на устройстве, где вы уже вошли. Введите его и придумайте новый пароль."
            : "Мы отправили код на вашу почту. Введите его и придумайте новый пароль."}
      </p>
      <form className={styles.form} onSubmit={submit}>
        {step === "email" ? (
          <>
            <TextField type="email" placeholder="you@example.com" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
            <PhoneField initial={phone} onChange={setPhone} />
            <div className={styles.modeTabs} role="radiogroup" aria-label="Куда отправить код">
              <button type="button" role="radio" aria-checked={delivery === "chat"} className={delivery === "chat" ? styles.modeTabActive : styles.modeTab} disabled={pending} onClick={() => setDelivery("chat")}>Чат Shalter</button>
              <button type="button" role="radio" aria-checked={delivery === "email"} className={delivery === "email" ? styles.modeTabActive : styles.modeTab} disabled={pending} onClick={() => setDelivery("email")}>Почта</button>
            </div>
            <p className={styles.hint}>{delivery === "chat" ? "Код придёт на другое устройство, где вы уже вошли. Если такого устройства нет, выберите почту." : "Код придёт на почту, привязанную к аккаунту."}</p>
          </>
        ) : (
          <>
            <TextField
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder={via === "chat" ? "Код из чата Shalter" : "Код из письма"}
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <TextField type="password" placeholder="Новый пароль" value={password} onChange={(e) => setPassword(e.target.value)} />
            <p className={styles.hint}>Все остальные сеансы будут завершены, а владельцу уйдёт уведомление в чат и на почту.</p>
          </>
        )}
        {error && <p className={`${styles.error} ${styles.center}`}>{errorText(error)}</p>}
        <Button type="submit" disabled={pending}>
          {pending ? "Секунду…" : step === "email" ? "Далее" : "Задать новый пароль"}
        </Button>
      </form>
      {step === "code" && (
        <button
          type="button"
          className={styles.link}
          onClick={() => {
            reset.reset();
            setStep("email");
          }}
        >
          Изменить данные
        </button>
      )}
      {step === "email" ? (
        <p className={styles.hint}>
          Нет доступа к почте или номер не привязан?{" "}
          <a className={styles.link} href={supportMail}>
            Написать в поддержку
          </a>
        </p>
      ) : null}
      <button type="button" className={styles.link} onClick={onBack}>
        Назад ко входу
      </button>
    </div>
  );
}
