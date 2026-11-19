import type { RoomState } from "@stream-lan/shared";
import { buttonVariants } from "@stream-lan/ui/components/button";
import { Link } from "@tanstack/react-router";

import { signaling, useWatch, watch } from "@/realtime/hooks";
import type { WatchState } from "@/realtime/viewer-watch";

import PeerName from "./peer-name";
import VideoPlayer from "./video-player";

/** What to say over the player, or `undefined` once frames are playing. */
function status(room: RoomState, media: WatchState): string | undefined {
  if (!room.hostConnected) {
    return "Host reconnecting…";
  }

  if (room.streamState === "idle") {
    return "Waiting for the host to start sharing.";
  }

  if (room.streamState === "stopped") {
    return "The host stopped sharing.";
  }

  if (media.connection === "failed") {
    return "Lost the connection to the host. Trying again…";
  }

  return media.connection === "connected" ? undefined : "Connecting…";
}

const ViewerPanel = (props: { room: RoomState }) => {
  const media = useWatch();

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <PeerName peer={props.room.host} />
        <span className="text-muted-foreground text-xs">
          {props.room.viewers.length} watching
        </span>
      </div>

      <VideoPlayer
        stream={media.stream}
        connection={watch.connection}
        status={status(props.room, media)}
      />

      <Link
        to="/"
        onClick={() => {
          signaling.leaveRoom();
        }}
        className={buttonVariants({
          className: "self-start",
          variant: "outline",
        })}
      >
        Leave room
      </Link>
    </section>
  );
};

export default ViewerPanel;
