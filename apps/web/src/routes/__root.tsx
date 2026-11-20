import { Link, Outlet, createRootRoute } from "@tanstack/react-router";
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools";

import ThemeToggle from "@/components/theme-toggle";
import { useSignaling } from "@/realtime/hooks";

export const Route = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFound,
});

function RootLayout() {
  return (
    <div className="mx-auto flex min-h-svh max-w-5xl flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <Link to="/" className="text-sm font-semibold">
          stream-lan
        </Link>
        <div className="flex items-center gap-3">
          <ConnectionBadge />
          <ThemeToggle />
        </div>
      </header>
      <main className="flex flex-1 flex-col gap-6">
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
