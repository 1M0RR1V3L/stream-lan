import { buttonVariants } from "@stream-lan/ui/components/button";
import { Link, createFileRoute } from "@tanstack/react-router";

import CreateRoomForm from "@/components/create-room-form";
import NicknameStep from "@/components/nickname-step";
import PageTitle from "@/components/page-title";
import PanelCard from "@/components/panel-card";
import ProfileForm from "@/components/profile-form";
import { loadProfile } from "@/lib/profile";

export const Route = createFileRoute("/create")({
  loader: () => loadProfile(),
  component: CreatePage,
});

function CreatePage() {
  const identity = Route.useLoaderData();

  if (!identity.confirmed) {
    return <NicknameStep profile={identity.profile} />;
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        title="Share your screen"
        description="Choose who can find the room, then pick what to share."
        action={
          <Link
            to="/"
            className={buttonVariants({ size: "sm", variant: "ghost" })}
          >
            Join a room instead
          </Link>
        }
      />
      <div className="grid items-start gap-4 md:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-4">
          <PanelCard title="Room">
            <CreateRoomForm />
          </PanelCard>
          <PanelCard title="What happens next">
            <ol className="text-muted-foreground flex list-decimal flex-col gap-2 pl-4 text-xs">
              <li>The browser asks which screen, window, or tab to share.</li>
              <li>Copy the invite link and send it to your friends.</li>
              <li>
                Change resolution and frame rate while live; each viewer gets
                what their connection can carry.
              </li>
            </ol>
          </PanelCard>
        </div>
        <PanelCard title="Your profile">
          <ProfileForm profile={identity.profile} submitLabel="Save" />
        </PanelCard>
      </div>
    </div>
  );
}
