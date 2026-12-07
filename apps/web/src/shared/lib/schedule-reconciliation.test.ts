import { afterEach, expect, it, vi } from "vitest";

import { scheduleReconciliation } from "./schedule-reconciliation";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("объединяет события и дожидается начатого запроса", async () => {
  vi.useFakeTimers();
  let resolve!: () => void;
  const request = vi.fn().mockImplementationOnce(() => new Promise<void>((done) => { resolve = done; })).mockResolvedValue(undefined);
  const sync = scheduleReconciliation(request);
  sync.schedule(1000);
  sync.schedule(500);
  sync.schedule(1000);
  await vi.advanceTimersByTimeAsync(500);
  expect(request).toHaveBeenCalledTimes(1);

  sync.schedule(100);
  sync.schedule(0);
  await vi.advanceTimersByTimeAsync(2000);
  expect(request).toHaveBeenCalledTimes(1);

  resolve();
  await vi.advanceTimersByTimeAsync(20);
  expect(request).toHaveBeenCalledTimes(2);
  sync.dispose();
});

it("не выполняет сверку без сети и продолжает при переподключении", async () => {
  vi.useFakeTimers();
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const request = vi.fn().mockResolvedValue(undefined);
  const sync = scheduleReconciliation(request);
  sync.schedule(100);
  await vi.advanceTimersByTimeAsync(500);
  expect(request).not.toHaveBeenCalled();

  online.mockReturnValue(true);
  sync.schedule(0);
  await vi.advanceTimersByTimeAsync(10);
  expect(request).toHaveBeenCalledOnce();
  sync.dispose();
});
