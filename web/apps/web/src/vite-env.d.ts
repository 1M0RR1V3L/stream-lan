import type { HostAddress } from "./lib/host-addresses";

declare global {
  interface ImportMetaEnv {
    /** This machine's reachable IPv4 addresses, most likely first; set in vite.config.ts. */
    readonly VITE_HOST_ADDRESSES: readonly HostAddress[];
  }
}
