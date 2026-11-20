import { formatInviteCode } from "@stream-lan/shared";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Lock } from "lucide-react";

import PanelCard from "@/components/panel-card";
import { useLobby, useSignaling } from "@/realtime/hooks";

const Lobby = () => {
  useLobby();
  const { lobby } = useSignaling();

  return (
    <PanelCard
      title="Public rooms"
      aside={
        <span className="text-muted-foreground font-mono text-xs">
          {lobby.length}
        </span>
      }
    >
      {lobby.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          No public rooms right now. Private rooms only open from their link or
          code.
        </p>
      ) : (
        <ul className="-mx-4 flex flex-col">
          {lobby.map((room) => (
            <li key={room.id}>
              <Link
                to="/r/$code"
                params={{ code: formatInviteCode(room.inviteCode) }}
                className="hover:bg-muted flex items-center gap-2 px-4 py-2 text-xs"
              >
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: room.host.profile.color }}
                />
                <span className="min-w-0 flex-1 truncate">
                  {room.host.profile.nickname}
                </span>
                {room.hasPassword ? (
                  <Lock aria-label="Password required" className="size-3" />
                ) : null}
                <span className="text-muted-foreground font-mono">
                  {room.viewerCount}/{room.maxViewers}
                </span>
                <ChevronRight
                  aria-hidden
                  className="text-muted-foreground size-4"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
};

export default Lobby;
