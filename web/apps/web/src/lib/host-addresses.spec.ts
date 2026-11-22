import { describe, expect, it } from "vite-plus/test";

import { addressLabel, listHostAddresses, pickAddress } from "./host-addresses";

function ipv4(address: string, internal = false) {
  return { address, family: "IPv4", internal };
}

// The adapters of the machine this feature was written for, as Node on Windows reports them.
const WINDOWS = {
  "Conexão Local* 2": [ipv4("169.254.243.59")],
  Ethernet: [ipv4("192.168.0.79")],
  "Loopback Pseudo-Interface 1": [ipv4("127.0.0.1", true)],
  "Wi-Fi": [
    { address: "fe80::1", family: "IPv6", internal: false },
    ipv4("192.168.0.82"),
  ],
  "ZeroTier One [68bea79acf242eb9]": [ipv4("10.144.200.226")],
};

describe("listHostAddresses", () => {
  it("keeps reachable IPv4 only, Wi-Fi first and ZeroTier last", () => {
    expect(listHostAddresses(WINDOWS)).toStrictEqual([
      { address: "192.168.0.82", kind: "wifi", name: "Wi-Fi" },
      { address: "192.168.0.79", kind: "ethernet", name: "Ethernet" },
      {
        address: "10.144.200.226",
        kind: "zerotier",
        name: "ZeroTier One [68bea79acf242eb9]",
      },
    ]);
  });

  it("recognizes Linux and macOS adapter names", () => {
    const kinds = listHostAddresses({
      docker0: [ipv4("172.17.0.1")],
      enp3s0: [ipv4("192.168.1.10")],
      feth1234: [ipv4("10.147.0.2")],
      wlp2s0: [{ address: "192.168.1.11", family: 4, internal: false }],
      ztabcdef: [ipv4("10.147.0.3")],
    }).map((entry) => `${entry.name}:${entry.kind}`);

    expect(kinds).toStrictEqual([
      "wlp2s0:wifi",
      "enp3s0:ethernet",
      "docker0:other",
      "feth1234:zerotier",
      "ztabcdef:zerotier",
    ]);
  });

  it("returns nothing when the machine is offline", () => {
    expect(listHostAddresses({ lo: [ipv4("127.0.0.1", true)] })).toStrictEqual(
      []
    );
  });
});

describe("pickAddress", () => {
  const addresses = listHostAddresses(WINDOWS);

  it("uses the address the host picked", () => {
    expect(pickAddress(addresses, "10.144.200.226", "localhost")?.kind).toBe(
      "zerotier"
    );
  });

  it("falls back to the page address, then to the first one", () => {
    expect(pickAddress(addresses, undefined, "192.168.0.79")?.kind).toBe(
      "ethernet"
    );
    expect(pickAddress(addresses, "10.0.0.9", "localhost")?.kind).toBe("wifi");
  });

  it("finds nothing when there are no addresses", () => {
    expect(pickAddress([], "10.0.0.9", "localhost")).toBeUndefined();
  });
});

describe("addressLabel", () => {
  it("names the network before the address", () => {
    expect(
      addressLabel({ address: "10.144.200.226", kind: "zerotier", name: "zt0" })
    ).toBe("ZeroTier · 10.144.200.226");
  });
});
