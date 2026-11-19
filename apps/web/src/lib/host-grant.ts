import * as v from "valibot";

// sessionStorage on purpose: it survives a reload of this tab, which is what host
// resume needs, and dies with the tab, so a closed tab never owns a room again.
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
