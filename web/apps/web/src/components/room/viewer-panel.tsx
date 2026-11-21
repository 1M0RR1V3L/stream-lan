import type { RoomState } from "@stream-lan/shared";

import { useWatch, watch } from "@/realtime/hooks";
import type { WatchState } from "@/realtime/viewer-watch";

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
    <section className="[container-type:size] flex min-h-0 flex-1 items-start justify-center">
      <VideoPlayer
        stream={media.stream}
        connection={watch.connection}
        status={status(props.room, media)}
      />
    </section>
  );
};

export default ViewerPanel;
