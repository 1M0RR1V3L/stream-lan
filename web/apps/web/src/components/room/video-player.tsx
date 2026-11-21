import { Button } from "@stream-lan/ui/components/button";
import { Maximize, PictureInPicture2, Volume2, VolumeX } from "lucide-react";
import { useRef } from "react";
import type { RefObject } from "react";

import { useKeyToggle, usePlayer, useStats } from "@/realtime/hooks";
import { toggleFullscreen } from "@/realtime/player";
import type { Player, PlayerState } from "@/realtime/player";

import StatsOverlay from "./stats-overlay";

const DEFAULT_ASPECT = 16 / 9;

const OVERLAY_BUTTON =
  "text-white hover:bg-white/15 hover:text-white dark:hover:bg-white/15";

const HOVER_VISIBLE =
  "pointer-events-none opacity-0 transition-opacity duration-200 group-hover:pointer-events-auto group-hover:opacity-100 group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100";

const Controls = (props: {
  player: Player;
  state: PlayerState;
  frame: RefObject<HTMLDivElement | null>;
  statsButton: RefObject<HTMLButtonElement | null>;
  statsOpen: boolean;
  onStatsToggle: () => void;
}) => {
  const { player, state, statsButton, statsOpen } = props;

  return (
    <div
      className={`absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-x-2 gap-y-1 bg-linear-to-t from-black/85 via-black/45 to-transparent px-3 pt-8 pb-2 text-white ${HOVER_VISIBLE}`}
    >
      <Button
        className={OVERLAY_BUTTON}
        size="icon"
        variant="ghost"
        aria-label={state.muted ? "Unmute" : "Mute"}
        onClick={() => {
          player.setVolume(state.muted ? Math.max(state.volume, 0.1) : 0);
        }}
      >
        {state.muted ? <VolumeX /> : <Volume2 />}
      </Button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={state.muted ? 0 : state.volume}
        aria-label="Volume"
        className="h-1 w-20 min-w-0 shrink cursor-pointer accent-white"
        onChange={(event) => {
          player.setVolume(event.currentTarget.valueAsNumber);
        }}
        onPointerUp={(event) => {
          event.currentTarget.blur();
        }}
      />
      <Button
        className={`ml-auto ${OVERLAY_BUTTON} text-white/75`}
        size="xs"
        variant="ghost"
        aria-keyshortcuts="S"
        ref={statsButton}
        aria-pressed={statsOpen}
        onClick={props.onStatsToggle}
      >
        Stats for nerds (S)
      </Button>
      {document.pictureInPictureEnabled ? (
        <Button
          className={OVERLAY_BUTTON}
          size="icon"
          variant="ghost"
          aria-label="Picture-in-picture"
          aria-pressed={state.pictureInPicture}
          onClick={() => {
            player.togglePictureInPicture();
          }}
        >
          <PictureInPicture2 />
        </Button>
      ) : null}
      <Button
        className={OVERLAY_BUTTON}
        size="icon"
        variant="ghost"
        aria-label="Full screen"
        onClick={() => {
          toggleFullscreen(props.frame.current);
        }}
      >
        <Maximize />
      </Button>
    </div>
  );
};

/** The host's stream, or a status line while there is nothing to play. */
const VideoPlayer = (props: {
  stream: MediaStream | undefined;
  connection: RTCPeerConnection | undefined;
  status: string | undefined;
}) => {
  const [player, state] = usePlayer(props.stream);
  const { attach } = player;
  const frame = useRef<HTMLDivElement>(null);
  const [statsOpen, handleStatsToggle] = useKeyToggle("s");
  const stats = useStats(props.connection, statsOpen);
  const statsButton = useRef<HTMLButtonElement>(null);

  // The close button unmounts with the panel; hand focus back to the control that opens it.
  const handleStatsClose = () => {
    handleStatsToggle();
    statsButton.current?.focus();
  };

  const ratio = state.aspectRatio ?? DEFAULT_ASPECT;

  return (
    <div
      ref={frame}
      style={{
        aspectRatio: String(ratio),
        maxWidth: `calc(100cqh * ${ratio})`,
      }}
      className="group relative w-full overflow-hidden bg-black [&:fullscreen]:aspect-auto! [&:fullscreen]:h-full! [&:fullscreen]:max-w-none!"
    >
      {/* Captions do not exist for a live screen share. */}
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption */}
      <video
        ref={attach}
        autoPlay
        playsInline
        className="size-full object-contain"
      />
      {props.status === undefined ? null : (
        <output className="absolute inset-0 flex items-center justify-center text-sm text-white/80">
          {props.status}
        </output>
      )}
      {props.status === undefined && state.muted ? (
        <Button
          className={`absolute top-1/2 left-1/2 z-10 -translate-1/2 shadow-lg ${HOVER_VISIBLE}`}
          onClick={() => {
            player.unmute();
          }}
        >
          <Volume2 /> Click to unmute
        </Button>
      ) : null}
      <Controls
        player={player}
        state={state}
        frame={frame}
        statsButton={statsButton}
        statsOpen={statsOpen}
        onStatsToggle={handleStatsToggle}
      />
      {stats === undefined ? null : (
        <StatsOverlay view={stats} onClose={handleStatsClose} />
      )}
    </div>
  );
};

export default VideoPlayer;
