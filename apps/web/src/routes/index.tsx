import { buttonVariants } from "@stream-lan/ui/components/button";
import { Link, createFileRoute } from "@tanstack/react-router";
import { MonitorUp } from "lucide-react";

import JoinRoomForm from "@/components/join-room-form";
import Lobby from "@/components/lobby";
import NicknameStep from "@/components/nickname-step";
import PageTitle from "@/components/page-title";
import PanelCard from "@/components/panel-card";
import ProfileForm from "@/components/profile-form";
import { loadProfile } from "@/lib/profile";

// The start page is for watching; hosting starts at /create.
export const Route = createFileRoute("/")({
  loader: () => loadProfile(),
  component: Home,
});

function Home() {
  const identity = Route.useLoaderData();

  if (!identity.confirmed) {
    return <NicknameStep profile={identity.profile} />;
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        title="Join a room"
        description="Enter the invite code a friend sent you, or pick a public room."
        action={
          <Link
            to="/create"
            className={buttonVariants({ size: "sm", variant: "outline" })}
          >
            <MonitorUp /> Share your screen
          </Link>
        }
      />
      <div className="grid items-start gap-4 md:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-4">
          <PanelCard title="Join with a code">
            <JoinRoomForm />
          </PanelCard>
          <Lobby />
        </div>
        <PanelCard title="Your profile">
          <ProfileForm profile={identity.profile} submitLabel="Save" />
        </PanelCard>
      </div>
    </div>
  );
}
