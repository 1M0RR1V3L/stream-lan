import type { Peer } from "@stream-lan/shared";

const PeerName = (props: { peer: Peer }) => (
  <span className="flex items-center gap-2">
    <span
      aria-hidden
      className="size-2 rounded-full"
      style={{ background: props.peer.profile.color }}
    />
    {props.peer.profile.nickname}
  </span>
);

export default PeerName;
