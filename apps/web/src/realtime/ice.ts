const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

// "candidate:<foundation> <component> <protocol> <priority> <address> <port> typ ..."
const ADDRESS_FIELD = 4;

/**
 * Chrome hides a host candidate's IP behind `<uuid>.local` (mDNS), which may not resolve
 * over ZeroTier. In Phase 1 the host runs the server, so the page's own IPv4 is the
 * host's address (DECISIONS.md section 9). Anything else is left as is.
 */
export function unmaskHostCandidate(
  candidate: string,
  pageHost: string
): string {
  const fields = candidate.split(" ");

  if (
    !IPV4.test(pageHost) ||
    // A loopback page means the viewer shares the host's machine, where mDNS resolves.
    pageHost.startsWith("127.") ||
    fields[ADDRESS_FIELD]?.endsWith(".local") !== true
  ) {
    return candidate;
  }

  fields[ADDRESS_FIELD] = pageHost;

  return fields.join(" ");
}
