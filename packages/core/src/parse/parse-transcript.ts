/**
 * Transcript parser.
 *
 * `get_transcript` is where YouTube Music delivers TIMED lyrics: the lyrics
 * panel is a transcript panel, so every cue is one lyric line with a start
 * offset. Two renderers carry those cues depending on which panel variant the
 * app opened — `transcriptCueRenderer` (the body panel, `cueGroups[].cues[]`)
 * and `transcriptSegmentRenderer` (the searchable panel,
 * `initialSegments[]`) — and both wrap the text differently, so cues are found
 * by renderer key rather than by response path (see `deep-find.ts`).
 */

import { deepFindAll } from "../deep-find";
import { isRecord, readNumber, readText } from "../json";
import type { JsonValue } from "../json";
import type { TimedLyric } from "../types";
import { NO_LYRICS } from "./parse-lyrics";
import type { ParsedLyrics } from "./parse-lyrics";

/**
 * Renderer keys that carry one timed cue. Timings are string milliseconds in
 * every payload observed so far (`"3120"`), which `readNumber` coerces.
 */
const CUE_RENDERER_KEYS = [
  "transcriptCueRenderer",
  "transcriptSegmentRenderer",
] as const;

/**
 * Start offset in milliseconds. YouTube sends string milliseconds (`"3120"`),
 * and `Number("")` is `0`, so a blank string is junk rather than a cue at the
 * start of the track.
 */
const readStartMs = (record: Record<string, unknown>): number | null => {
  for (const key of ["startMs", "startTimeMs"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length === 0) {
      continue;
    }
    const parsed = readNumber(record, key);
    if (parsed !== null) {
      return parsed;
    }
  }
  return null;
};

const toTimedLine = (value: unknown): TimedLyric | null => {
  if (!isRecord(value)) {
    return null;
  }
  const text = readText(value["snippet"]);
  const rawStartMs = readStartMs(value);
  // Same hygiene as the shelf parser: the wire contract (see @lounge/ipc
  // lyricsSchema) requires non-negative integer start times, so an empty cue or
  // a junk timestamp drops the line instead of producing an invalid lyric.
  if (text.length === 0 || rawStartMs === null || rawStartMs < 0) {
    return null;
  }
  return { text, startTimeMs: Math.round(rawStartMs) };
};

/**
 * Timed lyric lines from a `get_transcript` response, deduplicated by
 * `(startTimeMs, text)` and sorted by start time. `{ kind: "none" }` when the
 * response carries no usable cue.
 */
export const parseTranscript = (responseJson: JsonValue): ParsedLyrics => {
  const lines: TimedLyric[] = [];
  const seen = new Set<string>();
  for (const key of CUE_RENDERER_KEYS) {
    for (const cue of deepFindAll(responseJson, key)) {
      const line = toTimedLine(cue);
      if (!line) {
        continue;
      }
      const dedupeKey = `${line.startTimeMs}\u0000${line.text}`;
      if (seen.has(dedupeKey)) {
        continue;
      }
      seen.add(dedupeKey);
      lines.push(line);
    }
  }
  if (lines.length === 0) {
    return NO_LYRICS;
  }
  return {
    kind: "timed",
    lines: lines.toSorted((a, b) => a.startTimeMs - b.startTimeMs),
  };
};
