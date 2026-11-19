import { formatInviteCode } from "@stream-lan/shared";
import { Link } from "@tanstack/react-router";
import { Lock } from "lucide-react";

import { useLobby, useSignaling } from "@/realtime/hooks";

const Lobby = () => {
  useLobby();
  const { lobby } = useSignaling();

  if (lobby.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">
        No public rooms right now.
      </p>
    );
  }

  return (
    <ul className="flex flex-col divide-y border">
      {lobby.map((room) => (
        <li key={room.id}>
          <Link
            to="/r/$code"
            params={{ code: formatInviteCode(room.inviteCode) }}
            className="hover:bg-muted flex items-center justify-between gap-3 p-3 text-xs"
          >
            <span className="flex items-center gap-2">
              <span
                className="size-2 rounded-full"
                style={{ background: room.host.profile.color }}
              />
              {room.host.profile.nickname}
              {room.hasPassword ? (
                <Lock aria-label="Password required" className="size-3" />
              ) : null}
            </span>
            <span className="text-muted-foreground">
              {room.viewerCount}/{room.maxViewers} watching
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
};

export default Lobby;
