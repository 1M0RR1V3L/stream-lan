// The host opens localhost because only a secure context may capture the screen, but
// friends need the address they reach this machine at, which the host picks.
export function shareLink(path: string, page: string, address: string): string {
  const url = new URL(path, page);

  if (address !== "") {
    url.hostname = address;
  }

  return url.href;
}
