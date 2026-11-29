import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider, useParams } from "react-router";
import { afterEach, describe, expect, it } from "vitest";

import { sessionQueries } from "@/entities/session";
import { closeUserProfile, openUserProfile } from "@/entities/user";

import { AskHost, Toaster } from "@/shared/ui";

import { UserProfileHost } from "./user-profile-host";

const ME = { id: "u_me0000000", name: "Аня", username: "anya", blockedUserIds: [] as string[], adminSections: [] as string[] };
const BORIS = "u_boris0000";

function SocialProfileStub() {
  const { userId } = useParams();
  return <p>Новый социальный профиль: {userId}</p>;
}

function renderHost(me = ME) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(sessionQueries.current().queryKey, { user: me } as never);
  const router = createMemoryRouter([{ element: <><Outlet /><UserProfileHost /></>, children: [{ path: "/", element: <p>Список чатов</p> }, { path: "/social-profile/:userId", element: <SocialProfileStub /> }] }], { initialEntries: ["/"] });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /><AskHost /><Toaster /></QueryClientProvider>);
  return router;
}

afterEach(() => { closeUserProfile(); cleanup(); });

describe("переход в новый социальный профиль", () => {
  it("перенаправляет открытие профиля на новый маршрут", async () => {
    const router = renderHost();
    act(() => openUserProfile(BORIS));
    expect(await screen.findByText(`Новый социальный профиль: ${BORIS}`)).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/social-profile/${BORIS}`);
  });

  it("повторное открытие другого пользователя не оставляет старую панель", async () => {
    const router = renderHost();
    act(() => openUserProfile(BORIS));
    await screen.findByText(`Новый социальный профиль: ${BORIS}`);
    act(() => openUserProfile(ME.id));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/social-profile/${ME.id}`));
    expect(screen.queryByRole("complementary", { name: "Профиль" })).toBeNull();
  });
});
