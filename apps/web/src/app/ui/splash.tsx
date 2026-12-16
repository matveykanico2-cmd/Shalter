import styles from "./splash.module.css";

const SHIELD = "M60 12 100 26V58C100 84 83 101 60 110 37 101 20 84 20 58V26Z";

/** Пока грузится сессия — щит Shalter с «печатающими» точками, как на заставке в index.html. */
export const Splash = () => (
  <div className={styles.splash} role="status" aria-label="Shalter">
    <svg className={styles.logo} viewBox="0 0 120 120" aria-hidden="true">
      <path className={styles.halo} d={SHIELD} />
      <path className={styles.shield} d={SHIELD} />
      <path className={styles.hat} d="M62 25 83 4Q90 -1 96 5L105 15Q110 21 104 26L84 43Z" />
      <path className={styles.hatTrim} d="M62 25Q82 16 102 28L96 39Q79 30 58 39Z" />
      <circle className={styles.hatPom} cx="106" cy="13" r="7" />
      <circle className={styles.dot} cx="45" cy="60" r="6" />
      <circle className={styles.dot} cx="60" cy="60" r="6" />
      <circle className={styles.dot} cx="75" cy="60" r="6" />
    </svg>
    <span className={styles.word}>Shalter</span>
  </div>
);
