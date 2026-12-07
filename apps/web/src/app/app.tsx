import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { RouterProvider } from "react-router";

import { useBan } from "@/shared/api";
import { AskHost, BrowserHost, Toaster } from "@/shared/ui";

import { hideBootSplash } from "./model/boot-splash";
import { createQueryClient } from "./providers/query-client";
import { AppErrorBoundary } from "./ui/app-error-boundary";
import { BanScreen } from "./ui/ban-screen";
import { createRouter } from "./router";

export function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(createRouter);
  useEffect(() => () => router.dispose(), [router]);
  const ban = useBan();
  useEffect(() => { if (ban) hideBootSplash(); }, [ban]);
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        {/* Заблокированному — только экран блокировки: приложения под ним нет вовсе. */}
        {ban ? <BanScreen ban={ban} /> : <RouterProvider router={router} />}
        <BrowserHost />
        <Toaster />
        <AskHost />
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
