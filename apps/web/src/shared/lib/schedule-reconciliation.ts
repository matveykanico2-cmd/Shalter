/** Сверяет кэш после группы событий, не отменяя уже начавшийся запрос. */
export function scheduleReconciliation(run: () => Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = 0;
  let running = false;
  let disposed = false;

  function arm() {
    if (disposed || running || !due || !navigator.onLine || document.hidden) return;
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(0, due - Date.now()));
  }

  function flush() {
    timer = undefined;
    if (disposed || running || !navigator.onLine || document.hidden) return;
    due = 0;
    running = true;
    void run().catch(() => {}).finally(() => {
      running = false;
      arm();
    });
  }

  return {
    schedule(delay: number) {
      const next = Date.now() + delay;
      if (timer !== undefined && due <= next) return;
      due = due ? Math.min(due, next) : next;
      arm();
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
    },
  };
}
