import { formatInviteCode, normalizeInviteCode } from "@stream-lan/shared";
import type { RoomState } from "@stream-lan/shared";
import { buttonVariants } from "@stream-lan/ui/components/button";
import { Link } from "@tanstack/react-router";
import { LogOut } from "lucide-react";

import { signaling, useBroadcast, useSignaling } from "@/realtime/hooks";
import type { SignalingState } from "@/realtime/state";

import PeerName from "./peer-name";
import { LiveDot } from "./share-controls";

function activeRoom(
  state: SignalingState,
  code: string
): { role: "host" | "viewer"; room: RoomState } | undefined {
  const { room, role } = state;

  if (
    role === undefined ||
    room === undefined ||
    room.inviteCode !== normalizeInviteCode(code)
  ) {
    return undefined;
  }

  return { role, room };
}

/** True once this tab is watching the room in the URL; other routes keep the narrow layout. */
export function useWatchingRoom(code: string | undefined): boolean {
  const { room, role } = useSignaling();

  return (
    code !== undefined &&
    role === "viewer" &&
    room?.inviteCode === normalizeInviteCode(code)
  );
}

const HostRoomMeta = (props: { room: RoomState }) => {
  const { phase } = useBroadcast();

  return (
    <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
      {props.room.visibility === "listed" ? "Public" : "Private"}
      {props.room.hasPassword ? " · password" : ""}
      {phase === "sharing" ? (
        <>
          <span aria-hidden>·</span>
          <LiveDot still />
          <span className="text-foreground font-medium">Live</span>
        </>
      ) : null}
    </span>
  );
};

const ViewerRoomMeta = (props: { room: RoomState }) => {
  const live = props.room.hostConnected && props.room.streamState === "sharing";

  return (
    <span className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
      <span aria-hidden>·</span>
      <span className="text-foreground font-medium">
        <PeerName peer={props.room.host} />
      </span>
      <span aria-hidden>·</span>
      <span>{props.room.viewers.length} watching</span>
      {live ? (
        <>
          <span aria-hidden>·</span>
          <LiveDot still />
          <span className="text-foreground font-medium">Live</span>
        </>
      ) : null}
    </span>
  );
};

/** Invite code and status, next to the app name in the page header. */
export const RoomTitle = (props: { code: string }) => {
  const active = activeRoom(useSignaling(), props.code);

  if (active === undefined) {
    return null;
  }

  return (
    <>
      <span aria-hidden className="bg-border h-4 w-px" />
      <h1 className="font-mono text-sm font-semibold tracking-widest">
        {formatInviteCode(active.room.inviteCode)}
      </h1>
      {active.role === "host" ? (
        <HostRoomMeta room={active.room} />
      ) : (
        <ViewerRoomMeta room={active.room} />
      )}
    </>
  );
};

export const RoomActionLink = (props: { code: string }) => {
  const active = activeRoom(useSignaling(), props.code);

  if (active === undefined) {
    return null;
  }

  return (
    <Link
      to="/"
      onClick={() => {
        signaling.leaveRoom();
      }}
      className={buttonVariants({ size: "sm", variant: "destructive" })}
    >
      {active.role === "host" ? (
        "End room"
      ) : (
        <>
          <LogOut />
          Leave room
        </>
      )}
    </Link>
  );
};
