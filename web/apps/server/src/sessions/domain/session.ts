import type { Peer, Profile } from "@stream-lan/shared";

/** One person in a room: the private clientId routes messages, the peerId is what others see. */
export interface Member {
  clientId: string;
  peerId: string;
  profile: Profile;
}

/** One connected person. The clientId outlives sockets: it is how a reconnect is recognized. */
export interface Session extends Member {
  roomId: string | undefined;
}

export function asMember(session: Session): Member {
  return {
    clientId: session.clientId,
    peerId: session.peerId,
    profile: session.profile,
  };
}

export function toPeer(member: Member): Peer {
  return { peerId: member.peerId, profile: member.profile };
}
