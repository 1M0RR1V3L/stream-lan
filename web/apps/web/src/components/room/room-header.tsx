import { formatInviteCode, normalizeInviteCode } from "@stream-lan/shared";
import type { RoomState } from "@stream-lan/shared";
import { buttonVariants } from "@stream-lan/ui/components/button";
import { Link } from "@tanstack/react-router";

import { signaling, useBroadcast, useSignaling } from "@/realtime/hooks";
import type { SignalingState } from "@/realtime/state";

import { LiveDot } from "./share-controls";

/** The room the URL names, but only once this tab hosts it; joining and watching show nothing. */
function hostedRoom(
  state: SignalingState,
  code: string
): RoomState | undefined {
  const { room, role } = state;

  return role === "host" && room?.inviteCode === normalizeInviteCode(code)
    ? room
    : undefined;
}

/** Invite code and status, next to the app name in the page header. */
export const RoomTitle = (props: { code: string }) => {
  const room = hostedRoom(useSignaling(), props.code);
  const { phase } = useBroadcast();

  if (room === undefined) {
    return null;
  }

  return (
    <>
      <span aria-hidden className="bg-border h-4 w-px" />
      <h1 className="font-mono text-sm font-semibold tracking-widest">
        {formatInviteCode(room.inviteCode)}
      </h1>
      <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
        {room.visibility === "listed" ? "Public" : "Private"}
        {room.hasPassword ? " · password" : ""}
        {phase === "sharing" ? (
          <>
            <span aria-hidden>·</span>
            <LiveDot still />
            <span className="text-foreground font-medium">Live</span>
          </>
        ) : null}
      </span>
    </>
  );
};

export const EndRoomLink = (props: { code: string }) =>
  hostedRoom(useSignaling(), props.code) === undefined ? null : (
    <Link
      to="/"
      onClick={() => {
        signaling.leaveRoom();
      }}
      className={buttonVariants({ size: "sm", variant: "destructive" })}
    >
      End room
    </Link>
  );
