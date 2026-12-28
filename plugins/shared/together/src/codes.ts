import { randomBytes } from "node:crypto";

/**
 * Room codes are 128-bit secrets in a human-friendly base32 alphabet.
 *
 * The code is the only secret that gates joining a room: Trystero hashes it
 * into the public relay topics and derives the signaling encryption key from
 * the app id and room id, so it must not be guessable or short.
 */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export const ROOM_CODE_LENGTH = 26;

const GROUP_SIZE = 4;
const NORMALIZE_PATTERN = /[^a-z0-9]/gu;

export const generateRoomCode = (): string => {
  const bytes = randomBytes(ROOM_CODE_LENGTH);
  let code = "";
  for (const byte of bytes) {
    // 256 is not a multiple of 31, but the modulo bias is negligible and the
    // resulting code still carries at least 128 bits of entropy at length 26.
    code += ALPHABET[byte % ALPHABET.length];
  }
  return code;
};

/** Formats a code for display only; the canonical room id has no dashes. */
export const formatRoomCode = (code: string): string => {
  const groups: string[] = [];
  for (let index = 0; index < code.length; index += GROUP_SIZE) {
    groups.push(code.slice(index, index + GROUP_SIZE));
  }
  return groups.join("-");
};

/** Accepts a pasted display code (dashes/spaces/uppercase) and canonicalizes it. */
export const normalizeRoomCode = (input: string): string | undefined => {
  const canonical = input.toLowerCase().replaceAll(NORMALIZE_PATTERN, "");
  if (canonical.length !== ROOM_CODE_LENGTH) {
    return undefined;
  }
  for (const char of canonical) {
    if (!ALPHABET.includes(char)) {
      return undefined;
    }
  }
  return canonical;
};
