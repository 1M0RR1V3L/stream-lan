export type AddressKind = "ethernet" | "other" | "wifi" | "zerotier";

export interface HostAddress {
  address: string;
  kind: AddressKind;
  /** The OS interface name, so two adapters of the same kind stay apart. */
  name: string;
}

/** The fields this module reads from `os.networkInterfaces()`. */
interface InterfaceAddress {
  address: string;
  family: number | string;
  internal: boolean;
}

// A local network is the common case; ZeroTier goes last because a remote member may
// not route back, and the host can still pick it.
const KIND_ORDER: readonly AddressKind[] = [
  "wifi",
  "ethernet",
  "other",
  "zerotier",
];

const KIND_LABEL: Record<AddressKind, string> = {
  ethernet: "Ethernet",
  other: "Other",
  wifi: "Wi-Fi",
  zerotier: "ZeroTier",
};

// Windows names adapters "Wi-Fi" and "Ethernet"; Linux uses wl*/en*/eth*; ZeroTier
// shows as "ZeroTier One [...]" on Windows, zt* on Linux and feth* on macOS.
function kindOf(name: string): AddressKind {
  if (/^zt|^feth|zerotier/iu.test(name)) {
    return "zerotier";
  }

  if (/wi-?fi|wlan|^wl|wireless/iu.test(name)) {
    return "wifi";
  }

  if (/ethernet|^eth|^en/iu.test(name)) {
    return "ethernet";
  }

  return "other";
}

function isReachableIpv4(entry: InterfaceAddress): boolean {
  const ipv4 = entry.family === "IPv4" || entry.family === 4;

  // 169.254.x.x is self-assigned when an adapter has no network, so nobody reaches it.
  return ipv4 && !entry.internal && !entry.address.startsWith("169.254.");
}

/** Every IPv4 a friend could reach this machine at, most likely first. */
export function listHostAddresses(
  interfaces: Record<string, InterfaceAddress[] | undefined>
): HostAddress[] {
  const found = Object.entries(interfaces).flatMap(([name, entries]) =>
    (entries ?? [])
      .filter(isReachableIpv4)
      .map((entry) => ({ address: entry.address, kind: kindOf(name), name }))
  );

  return found.toSorted(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
  );
}

/**
 * The address to put in the invite link: the one the host picked, else the one the
 * page was opened at (it already works for someone), else the most likely one.
 */
export function pickAddress(
  addresses: readonly HostAddress[],
  wanted: string | undefined,
  pageHost: string
): HostAddress | undefined {
  return (
    addresses.find((entry) => entry.address === wanted) ??
    addresses.find((entry) => entry.address === pageHost) ??
    addresses[0]
  );
}

export function addressLabel(entry: HostAddress): string {
  return `${KIND_LABEL[entry.kind]} · ${entry.address}`;
}
