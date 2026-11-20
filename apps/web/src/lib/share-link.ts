const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

// The host opens localhost because only a secure context may capture the screen, but
// friends need the address they reach this machine at.
export function shareLink(path: string, page: string, lanHost: string): string {
  const url = new URL(path, page);

  if (lanHost !== "" && LOOPBACK.has(url.hostname)) {
    url.hostname = lanHost;
  }

  return url.href;
}
