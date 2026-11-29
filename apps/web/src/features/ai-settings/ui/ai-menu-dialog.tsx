import { useNavigate } from "react-router";

import { openServiceChat } from "@/entities/chat";

import { Button, Dialog, Icon } from "@/shared/ui";

import styles from "./ai-menu.module.css";

type Props = {
  onClose: () => void;
  onSettings: () => void;
};

/** Быстрое меню Shalter AI из главного меню приложения. */
export function AiMenuDialog({ onClose, onSettings }: Props) {
  const navigate = useNavigate();
  const openChat = async () => {
    try {
      const { chatId } = await openServiceChat("ai");
      onClose();
      void navigate(`/chat/${chatId}`);
    } catch {
      // Открытие чата само покажет штатную ошибку в общем обработчике запроса.
    }
  };

  return (
    <Dialog title="Shalter AI" onClose={onClose} className={styles.dialog}>
      <div className={styles.hero}>
        <div className={styles.orb} aria-hidden="true"><Icon name="Zap" size={28} /></div>
        <div>
          <p className={styles.eyebrow}>Ваш умный помощник</p>
          <h2>Идеи, ответы и помощь — в одном чате</h2>
          <p className={styles.description}>Обсуждайте задачи, разбирайте тексты и получайте быстрые ответы прямо в Shalter.</p>
        </div>
      </div>

      <div className={styles.actions}>
        <button type="button" className={`${styles.action} ${styles.primary}`} onClick={() => void openChat()}>
          <span className={styles.actionIcon}><Icon name="MessageCircle" size={20} /></span>
          <span><b>Открыть чат с AI</b><small>Продолжить разговор</small></span>
          <Icon name="ChevronRight" size={18} />
        </button>
        <button type="button" className={styles.action} onClick={onSettings}>
          <span className={styles.actionIcon}><Icon name="Settings" size={20} /></span>
          <span><b>Настроить помощника</b><small>Тон, язык, длина и креативность</small></span>
          <Icon name="ChevronRight" size={18} />
        </button>
        <button type="button" className={styles.action} onClick={() => { onClose(); void navigate("/settings/premium"); }}>
          <span className={styles.actionIcon}><Icon name="Crown" size={20} /></span>
          <span><b>Возможности Premium</b><small>Умный режим и больше лимитов</small></span>
          <Icon name="ChevronRight" size={18} />
        </button>
      </div>

      <Button variant="secondary" onClick={onClose}>Закрыть</Button>
    </Dialog>
  );
}
