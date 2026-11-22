import { Button } from "@stream-lan/ui/components/button";
import { Volume2, VolumeX } from "lucide-react";

import { broadcast } from "@/realtime/hooks";
import type { BroadcastState } from "@/realtime/host-broadcast";

/** Offered when screen capture lacks audio, using only the managed `stream-lan` virtual device. */
const AudioSource = (props: { state: BroadcastState }) => (
  <div className="flex max-w-md flex-col gap-2">
    {props.state.audio === "system" ? (
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-muted-foreground text-xs">
          System audio active (call apps excluded)
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            broadcast.removeSystemAudio();
          }}
        >
          <VolumeX /> Remove system audio
        </Button>
      </div>
    ) : (
      <div className="flex flex-col gap-1.5">
        <Button
          variant="outline"
          className="self-start"
          disabled={props.state.audioPending}
          onClick={() => {
            broadcast.addSystemAudio();
          }}
        >
          <Volume2 /> Add system audio
        </Button>
        <p className="text-muted-foreground text-xs">
          Linux: captures desktop playback through the stream-lan virtual device
          without microphones or call apps.
        </p>
      </div>
    )}
  </div>
);

export default AudioSource;
