import type { Peer, Profile } from "@stream-lan/shared";

/** One connected person. The clientId outlives sockets: it is how a reconnect is recognized. */
export interface Session {
  clientId: string;
  profile: Profile;
  roomId: string | undefined;
}

export function asPeer(session: Session): Peer {
  return { clientId: session.clientId, profile: session.profile };
}
