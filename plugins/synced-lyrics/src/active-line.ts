/**
 * Active-line lookup: which lyric line is playing at a given moment.
 *
 * Timed lines arrive sorted by `startTimeMs` (the core's parsers sort and
 * deduplicate them), which is what makes a binary search the right tool: a
 * snapshot-driven update runs on every playback tick, and a linear scan over a
 * few hundred transcript cues is wasted work.
 *
 * IMPORTANT: this function is serialised with `Function.prototype.toString` and
 * evaluated inside the overlay panel (see `./panel`), so its body must stay
 * self-contained — no module-scope constants, no imports, no closures. Its type
 * annotations are erased before serialisation, which is what makes that work.
 */

/**
 * Index of the last line whose start time is at or before `currentTimeMs`.
 *
 * - `-1` when the playhead is before the first line (or before a gap that has
 *   not resolved yet), and for an empty lyric, so a caller renders "nothing
 *   highlighted" instead of guessing the first line.
 * - The last index when the playhead is past the final line: the final line
 *   stays highlighted until the track ends.
 * - A non-finite time (`NaN` from a media element without a duration) resolves
 *   to `-1` because no comparison is true.
 */
export const computeActiveLineIndex = (
  startTimesMs: readonly number[],
  currentTimeMs: number
): number => {
  let low = 0;
  let high = startTimesMs.length - 1;
  let found = -1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const start = startTimesMs[middle];
    if (start === undefined) {
      break;
    }
    if (start <= currentTimeMs) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return found;
};
