import type { StreamState } from "@stream-lan/shared";

/**
 * What to announce when this tab (re)takes the room, or `undefined` when the room is right.
 * A reloaded page lost its capture, and a tab that kept one can come back after another
 * tab of the same host announced "stopped".
 */
export function streamStateToAnnounce(
  announced: StreamState,
  capturing: boolean
): Exclude<StreamState, "idle"> | undefined {
  if (capturing) {
    return announced === "sharing" ? undefined : "sharing";
  }

  return announced === "sharing" ? "stopped" : undefined;
}
