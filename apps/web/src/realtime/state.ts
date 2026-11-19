import type {
  ErrorCode,
  ListedRoom,
  RoomClosedReason,
  RoomState,
  ServerMessage,
} from "@stream-lan/shared";

/** Why the person is not (or no longer) in the room they asked for. */
export type Notice =
  | { kind: "error"; code: ErrorCode; message: string }
  | { kind: "closed"; reason: RoomClosedReason }
  | { kind: "kicked" };

export interface SignalingState {
  connection: "connecting" | "open" | "reconnecting";
  room: RoomState | undefined;
  role: "host" | "viewer" | undefined;
  lobby: ListedRoom[];
  notice: Notice | undefined;
}

export const initialState: SignalingState = {
  connection: "connecting",
  lobby: [],
  notice: undefined,
  role: undefined,
  room: undefined,
};

type RoomUpdate = Extract<
  ServerMessage,
  {
    type:
      | "peer-joined"
      | "peer-left"
      | "host-reconnecting"
      | "host-returned"
      | "stream-state";
  }
>;

const ROOM_UPDATES: ReadonlySet<ServerMessage["type"]> = new Set([
  "peer-joined",
  "peer-left",
  "host-reconnecting",
  "host-returned",
  "stream-state",
]);

function isRoomUpdate(message: ServerMessage): message is RoomUpdate {
  return ROOM_UPDATES.has(message.type);
}

function leave(state: SignalingState, notice: Notice): SignalingState {
  return { ...state, notice, role: undefined, room: undefined };
}

function updateRoom(room: RoomState, message: RoomUpdate): RoomState {
  switch (message.type) {
    case "peer-joined": {
      const others = room.viewers.filter(
        (peer) => peer.peerId !== message.peer.peerId
      );

      return { ...room, viewers: [...others, message.peer] };
    }

    case "peer-left": {
      return {
        ...room,
        viewers: room.viewers.filter((peer) => peer.peerId !== message.peerId),
      };
    }

    case "host-reconnecting": {
      return { ...room, hostConnected: false };
    }

    case "host-returned": {
      // The host can come back under another peerId; viewers take offers from this one.
      return { ...room, host: message.host, hostConnected: true };
    }

    case "stream-state": {
      return { ...room, streamState: message.state };
    }

    default: {
      return room;
    }
  }
}

// A late update for a room this tab already left has nothing to change.
function applyRoomUpdate(
  state: SignalingState,
  message: RoomUpdate
): SignalingState {
  return state.room === undefined
    ? state
    : { ...state, room: updateRoom(state.room, message) };
}

export function reduce(
  state: SignalingState,
  message: ServerMessage
): SignalingState {
  if (isRoomUpdate(message)) {
    return applyRoomUpdate(state, message);
  }

  switch (message.type) {
    case "room-list": {
      return { ...state, lobby: message.rooms };
    }

    case "room-joined": {
      return {
        ...state,
        notice: undefined,
        role: message.role,
        room: message.room,
      };
    }

    case "room-closed": {
      return leave(state, { kind: "closed", reason: message.reason });
    }

    case "kicked": {
      return leave(state, { kind: "kicked" });
    }

    case "error": {
      return {
        ...state,
        notice: { code: message.code, kind: "error", message: message.message },
      };
    }

    // These change nothing on screen: the client handles them before reducing.
    case "welcome":
    case "room-created":
    case "signal": {
      return state;
    }

    default: {
      return state;
    }
  }
}
