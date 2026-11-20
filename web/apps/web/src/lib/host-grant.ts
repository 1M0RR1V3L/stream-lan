import * as v from "valibot";

// sessionStorage on purpose: the token only moves a room to another browser profile.
// A reopened tab in the host's own profile needs none, since the server hands the
// room back to the host's clientId on `join-room`.
const PREFIX = "stream-lan:host:";

// Keyed by invite code because that is all a reloaded `/r/$code` page knows.
const HostGrantSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({ hostToken: v.string(), roomId: v.string() })
);

export type HostGrant = v.InferOutput<typeof HostGrantSchema>;

export function rememberHostGrant(inviteCode: string, grant: HostGrant) {
  sessionStorage.setItem(PREFIX + inviteCode, JSON.stringify(grant));
}

export function hostGrantFor(inviteCode: string): HostGrant | undefined {
  const parsed = v.safeParse(
    HostGrantSchema,
    sessionStorage.getItem(PREFIX + inviteCode)
  );

  return parsed.success ? parsed.output : undefined;
}

export function forgetHostGrant(inviteCode: string) {
  sessionStorage.removeItem(PREFIX + inviteCode);
}
