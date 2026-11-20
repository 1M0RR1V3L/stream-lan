import { formatInviteCode } from "@stream-lan/shared";
import type { RoomState } from "@stream-lan/shared";
import { Button, buttonVariants } from "@stream-lan/ui/components/button";
import { Input } from "@stream-lan/ui/components/input";
import { Link } from "@tanstack/react-router";

import { shareLink } from "@/lib/share-link";
import { signaling, useBroadcast } from "@/realtime/hooks";
import type { Notice } from "@/realtime/state";

import PeerName from "./peer-name";
import ShareControls from "./share-controls";

const LINK_INPUT_ID = "room-link";

const ViewerList = (props: { room: RoomState }) => {
  const { viewers, maxViewers } = props.room;
  const { peers } = useBroadcast();

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">
        Watching ({viewers.length}/{maxViewers})
      </h2>
      {viewers.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          Nobody yet. Send the link to your friends.
        </p>
      ) : (
        <ul className="flex flex-col divide-y border">
          {viewers.map((viewer) => (
            <li
              key={viewer.peerId}
              className="flex items-center justify-between p-2 text-xs"
            >
              <PeerName peer={viewer} />
              <span className="text-muted-foreground ml-auto px-2">
                {peers[viewer.peerId] ?? "new"}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  signaling.kick(viewer.peerId);
                }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

function copy(text: string) {
  // Viewers on plain HTTP have no clipboard API; selecting the link leaves Ctrl+C to them.
  navigator.clipboard.writeText(text).catch(() => {
    document.querySelector<HTMLInputElement>(`#${LINK_INPUT_ID}`)?.select();
  });
}

const HostPanel = (props: { room: RoomState; notice: Notice | undefined }) => {
  const display = formatInviteCode(props.room.inviteCode);

  const link = shareLink(
    `/r/${display}`,
    location.href,
    import.meta.env.VITE_ZEROTIER_HOST
  );

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-2xl font-semibold tracking-widest">
          {display}
        </h1>
        <span className="text-muted-foreground text-xs">
          {props.room.visibility === "listed" ? "Public" : "Private"}
          {props.room.hasPassword ? " · password" : ""}
        </span>
      </div>

      <div className="flex max-w-md gap-2">
        {/* Readable and selectable, so the link can be copied by hand if the clipboard is blocked. */}
        <Input
          id={LINK_INPUT_ID}
          readOnly
          value={link}
          aria-label="Room link"
        />
        <Button
          variant="outline"
          onClick={() => {
            copy(link);
          }}
        >
          Copy link
        </Button>
      </div>

      <ShareControls />

      <ViewerList room={props.room} />

      {props.notice?.kind === "error" ? (
        <p role="alert" className="text-destructive text-xs">
          {props.notice.message}
        </p>
      ) : null}

      <Link
        to="/"
        onClick={() => {
          signaling.leaveRoom();
        }}
        className={buttonVariants({
          className: "self-start",
          variant: "destructive",
        })}
      >
        End room
      </Link>
    </section>
  );
};

export default HostPanel;
