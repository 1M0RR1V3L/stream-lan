import {
  Link,
  Outlet,
  createRootRoute,
  useMatch,
} from "@tanstack/react-router";
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools";

import {
  RoomActionLink,
  RoomTitle,
  useWatchingRoom,
} from "@/components/room/room-header";
import ThemeToggle from "@/components/theme-toggle";
import { useSignaling } from "@/realtime/hooks";

export const Route = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFound,
});

function RootLayout() {
  const roomMatch = useMatch({ from: "/r/$code", shouldThrow: false });
  const watching = useWatchingRoom(roomMatch?.params.code);

  return (
    <div
      className={
        watching
          ? "flex h-svh flex-col"
          : "mx-auto flex min-h-svh max-w-5xl flex-col gap-6 p-6"
      }
    >
      <header
        className={
          watching
            ? "mx-auto flex w-full max-w-5xl shrink-0 flex-wrap items-center justify-between gap-3 px-6 py-4"
            : "flex flex-wrap items-center justify-between gap-3"
        }
      >
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Link to="/" className="text-sm font-semibold">
            stream-lan
          </Link>
          {roomMatch === undefined ? null : (
            <RoomTitle code={roomMatch.params.code} />
          )}
        </div>
        <div className="flex items-center gap-3">
          <ConnectionBadge />
          {roomMatch === undefined ? null : (
            <RoomActionLink code={roomMatch.params.code} />
          )}
          <ThemeToggle />
        </div>
      </header>
      <main
        className={
          watching
            ? "flex min-h-0 flex-1 flex-col"
            : "flex flex-1 flex-col gap-6"
        }
      >
        <Outlet />
      </main>
      <TanStackRouterDevtools />
    </div>
  );
}

function ConnectionBadge() {
  const { connection } = useSignaling();

  if (connection === "open") {
    return null;
  }

  return (
    <output className="text-muted-foreground text-xs">
      {connection === "connecting"
        ? "Connecting…"
        : "Connection lost. Reconnecting…"}
    </output>
  );
}

function NotFound() {
  return (
    <p className="text-sm">
      Nothing here.{" "}
      <Link to="/" className="underline">
        Go to the start page
      </Link>
      .
    </p>
  );
}
