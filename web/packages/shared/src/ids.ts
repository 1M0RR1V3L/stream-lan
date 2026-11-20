import { customAlphabet, nanoid } from "nanoid";

// Crockford base32: no I, L, O or U, so a code read off a screen or said aloud survives.
export const INVITE_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const INVITE_CODE_LENGTH = 8;

export const INVITE_CODE_PATTERN = new RegExp(
  `^[${INVITE_CODE_ALPHABET}]{${INVITE_CODE_LENGTH}}$`,
  "u"
);

const inviteCode = customAlphabet(INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH);

export function createRoomId(): string {
  return `room_${nanoid()}`;
}

export function createClientId(): string {
  return `cli_${nanoid()}`;
}

export function createHostToken(): string {
  return `htk_${nanoid()}`;
}

/** The short code people share and type; the room ID stays inside the app. */
export function createInviteCode(): string {
  return inviteCode();
}

/** `K7MP2QXD` → `K7MP-2QXD`. */
export function formatInviteCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** Accepts what a person types (`k7mp-2qxd`, `K7MP 2QXD`, `K7MP-2QXO`) and returns the canonical code. */
export function normalizeInviteCode(input: string): string | undefined {
  // Crockford decoding maps the letters people confuse onto the digits they meant.
  const code = input
    .toUpperCase()
    .replaceAll(/[\s-]/gu, "")
    .replaceAll(/[IL]/gu, "1")
    .replaceAll("O", "0");

  return INVITE_CODE_PATTERN.test(code) ? code : undefined;
}
