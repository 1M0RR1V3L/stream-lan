import { formatInviteCode } from "@stream-lan/shared";
import type { RoomState } from "@stream-lan/shared";
import { Button } from "@stream-lan/ui/components/button";
import { X } from "lucide-react";

import PanelCard from "@/components/panel-card";
import { signaling, useBroadcast } from "@/realtime/hooks";
import type { Notice } from "@/realtime/state";

import InviteLink from "./invite-link";
import PeerName from "./peer-name";
import { ShareStage, StreamSettings } from "./share-controls";

const ViewerList = (props: { room: RoomState }) => {
  const { viewers, maxViewers } = props.room;
  const { peers } = useBroadcast();

  return (
    <PanelCard
      title="Watching"
      aside={
        <span className="text-muted-foreground font-mono text-xs">
          {viewers.length}/{maxViewers}
        </span>
      }
    >
      {viewers.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          Nobody yet. Send the link to your friends.
        </p>
      ) : (
        <ul className="-mx-4 flex flex-col">
          {viewers.map((viewer) => (
            <li
              key={viewer.peerId}
              className="flex items-center gap-2 px-4 py-1.5 text-xs"
            >
              <span className="min-w-0 flex-1 truncate">
                <PeerName peer={viewer} />
              </span>
              <span className="text-muted-foreground">
                {peers[viewer.peerId] ?? "new"}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${viewer.profile.nickname}`}
                onClick={() => {
                  signaling.kick(viewer.peerId);
                }}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
};

/** The capture leads; setup sits under it and the audience beside it. */
const HostPanel = (props: { room: RoomState; notice: Notice | undefined }) => {
  const display = formatInviteCode(props.room.inviteCode);

  return (
    <section className="flex flex-col gap-6">
      {props.notice?.kind === "error" ? (
        <p role="alert" className="text-destructive text-xs">
          {props.notice.message}
        </p>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-4">
          <ShareStage />
          <StreamSettings />
        </div>
        <div className="flex flex-col gap-4">
          <PanelCard title="Invite">
            <InviteLink path={`/r/${display}`} />
          </PanelCard>
          <ViewerList room={props.room} />
        </div>
      </div>
    </section>
  );
};

export default HostPanel;
