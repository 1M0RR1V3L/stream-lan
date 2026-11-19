import { createFileRoute } from "@tanstack/react-router";

import CreateRoomForm from "@/components/create-room-form";
import JoinRoomForm from "@/components/join-room-form";
import Lobby from "@/components/lobby";
import ProfileForm from "@/components/profile-form";
import { loadProfile } from "@/lib/profile";

export const Route = createFileRoute("/")({
  loader: () => loadProfile(),
  component: Home,
});

function Home() {
  const identity = Route.useLoaderData();

  if (!identity.confirmed) {
    return (
      <section className="flex max-w-sm flex-col gap-3">
        <h1 className="text-lg font-semibold">Pick a nickname</h1>
        <p className="text-muted-foreground text-xs">
          Your friends see it next to your stream.
        </p>
        <ProfileForm profile={identity.profile} submitLabel="Continue" />
      </section>
    );
  }

  return (
    <div className="grid gap-8 md:grid-cols-2">
      <section className="flex flex-col gap-3">
        <h1 className="text-lg font-semibold">Share your screen</h1>
        <CreateRoomForm />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Join a room</h2>
        <JoinRoomForm />
        <Lobby />
      </section>
      <section className="flex flex-col gap-3 md:col-span-2">
        <h2 className="text-sm font-semibold">Your profile</h2>
        <ProfileForm profile={identity.profile} submitLabel="Save" />
      </section>
    </div>
  );
}
