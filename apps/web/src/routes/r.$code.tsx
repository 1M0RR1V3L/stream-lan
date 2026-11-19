import { normalizeInviteCode } from "@stream-lan/shared";
import { Link, createFileRoute } from "@tanstack/react-router";

import HostPanel from "@/components/room/host-panel";
import RoomNotice from "@/components/room/room-notice";
import ViewerPanel from "@/components/room/viewer-panel";
import { useRoomEntry, useSignaling } from "@/realtime/hooks";

export const Route = createFileRoute("/r/$code")({
  component: RoomPage,
});

function RoomPage() {
  const inviteCode = normalizeInviteCode(Route.useParams().code);

  if (inviteCode === undefined) {
    return (
      <p className="text-sm">
        This link has no valid invite code.{" "}
        <Link to="/" className="underline">
          Go to the start page
        </Link>
        .
      </p>
    );
  }

  return <Room inviteCode={inviteCode} />;
}

function Room(props: { inviteCode: string }) {
  useRoomEntry(props.inviteCode);
  const { room, role, notice } = useSignaling();

  if (room?.inviteCode !== props.inviteCode) {
    return notice === undefined ? (
      <output className="text-muted-foreground text-sm">Joining…</output>
    ) : (
      <RoomNotice inviteCode={props.inviteCode} notice={notice} />
    );
  }

  return role === "host" ? (
    <HostPanel room={room} notice={notice} />
  ) : (
    <ViewerPanel room={room} />
  );
}
