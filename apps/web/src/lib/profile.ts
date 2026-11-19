import { ProfileSchema, createClientId } from "@stream-lan/shared";
import type { Profile } from "@stream-lan/shared";
import * as v from "valibot";

const STORAGE_KEY = "stream-lan:profile";

const COLORS = [
  "#e5484d",
  "#f76b15",
  "#ffc53d",
  "#46a758",
  "#12a594",
  "#0090ff",
  "#8e4ec6",
  "#d6409f",
];

// localStorage is user-editable, so what comes back is parsed like any other input.
const StoredProfileSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    clientId: v.pipe(v.string(), v.startsWith("cli_")),
    confirmed: v.boolean(),
    profile: ProfileSchema,
  })
);

export type StoredProfile = v.InferOutput<typeof StoredProfileSchema>;

/** The local identity. The first call creates it; `confirmed` stays false until the person picks a nickname. */
export function loadProfile(): StoredProfile {
  const parsed = v.safeParse(
    StoredProfileSchema,
    localStorage.getItem(STORAGE_KEY)
  );

  if (parsed.success) {
    return parsed.output;
  }

  const created: StoredProfile = {
    clientId: createClientId(),
    confirmed: false,
    profile: {
      color: COLORS[Math.floor(Math.random() * COLORS.length)] ?? "#0090ff",
      nickname: `Guest ${Math.floor(Math.random() * 900 + 100)}`,
    },
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(created));

  return created;
}

export function saveProfile(profile: Profile): StoredProfile {
  const next = { ...loadProfile(), confirmed: true, profile };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));

  return next;
}
