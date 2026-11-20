// WebSocket, RTCPeerConnection, and MediaStream change on their own; no loader, URL, or
// form action can hold them, so these hooks are the one bridge into React.
// oxlint-disable-next-line no-restricted-imports
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { loadProfile } from "@/lib/profile";

import { HostBroadcast } from "./host-broadcast.ts";
import type { BroadcastState } from "./host-broadcast.ts";
import { Player } from "./player.ts";
import type { PlayerState } from "./player.ts";
import { SignalingClient } from "./signaling.ts";
import type { SignalingState } from "./state.ts";
import { statsReader } from "./stats.ts";
import type { StatsView } from "./stats.ts";
import { ViewerWatch } from "./viewer-watch.ts";
import type { WatchState } from "./viewer-watch.ts";

const LOBBY_REFRESH_MS = 5000;
const STATS_REFRESH_MS = 1000;

export const signaling = new SignalingClient(loadProfile());
export const broadcast = new HostBroadcast(signaling);
export const watch = new ViewerWatch(signaling);

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

export function useSignaling(): SignalingState {
  return useSyncExternalStore(signaling.subscribe, signaling.getSnapshot);
}

export function useBroadcast(): BroadcastState {
  return useSyncExternalStore(broadcast.subscribe, broadcast.getSnapshot);
}

export function useWatch(): WatchState {
  return useSyncExternalStore(watch.subscribe, watch.getSnapshot);
}

/** Puts this tab in the room for as long as the page shows it. Leaving is explicit. */
export function useRoomEntry(inviteCode: string) {
  useEffect(() => {
    signaling.enterRoom(inviteCode);
  }, [inviteCode]);
}

export function useLobby() {
  useEffect(() => {
    signaling.listRooms();

    const timer = setInterval(() => {
      signaling.listRooms();
    }, LOBBY_REFRESH_MS);

    return () => {
      clearInterval(timer);
    };
  }, []);
}

/** One player per mounted <video>; it follows the stream it is given. */
export function usePlayer(
  stream: MediaStream | undefined
): [Player, PlayerState] {
  const player = useMemo(() => new Player(), []);
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot);

  useEffect(() => {
    player.show(stream);
  }, [player, stream]);

  return [player, state];
}

/** Flips on each press of `key`, except while the person is typing in a field. */
export function useKeyToggle(key: string): [boolean, () => void] {
  const [on, setOn] = useState(false);

  useEffect(() => {
    const toggle = (event: KeyboardEvent) => {
      const modified = event.ctrlKey || event.metaKey || event.altKey;

      if (
        event.key.toLowerCase() === key &&
        !modified &&
        !isTyping(event.target)
      ) {
        setOn((value) => !value);
      }
    };

    window.addEventListener("keydown", toggle);

    return () => {
      window.removeEventListener("keydown", toggle);
    };
  }, [key]);

  return [
    on,
    () => {
      setOn((value) => !value);
    },
  ];
}

/** Polls `getStats()` once a second while `open`; nothing runs while it is closed. */
export function useStats(
  connection: RTCPeerConnection | undefined,
  open: boolean
): StatsView | undefined {
  // A fresh reader per open panel and connection, so reopening never shows old history.
  const read = useMemo(
    () =>
      open && connection !== undefined ? statsReader(connection) : undefined,
    [connection, open]
  );

  const [latest, setLatest] = useState<{ read: unknown; view: StatsView }>();

  useEffect(() => {
    const poll = async () => {
      if (read !== undefined) {
        setLatest({ read, view: await read() });
      }
    };

    // A closed connection rejects; the next stream brings a new one.
    const timer =
      read === undefined
        ? undefined
        : setInterval(() => {
            poll().catch(() => {
              clearInterval(timer);
            });
          }, STATS_REFRESH_MS);

    poll().catch(() => {
      clearInterval(timer);
    });

    return () => {
      clearInterval(timer);
    };
  }, [read]);

  // A reading from a reader that is gone is stale, even if it lands after cleanup.
  return latest?.read === read ? latest?.view : undefined;
}
