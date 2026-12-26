/** SponsorBlock segments are `[startSeconds, endSeconds]` pairs. */
export type Segment = [number, number];

/**
 * Sorts segments by start/second and merges overlapping or touching ones, so
 * the native client has one seek target per cluster of sponsor breaks.
 */
export const sortSegments = (segments: readonly Segment[]): Segment[] => {
  const sorted = segments
    .map(([start, end]): Segment => [start, end])
    .toSorted((left, right) =>
      left[0] === right[0] ? left[1] - right[1] : left[0] - right[0]
    );
  const merged: Segment[] = [];
  for (const segment of sorted) {
    const [start, end] = segment;
    const previous = merged.at(-1);
    if (previous === undefined) {
      merged.push([start, end]);
      continue;
    }
    const [previousStart, previousEnd] = previous;
    if (previousEnd < start) {
      merged.push([start, end]);
    } else if (end > previousEnd) {
      merged[merged.length - 1] = [previousStart, end];
    }
  }
  return merged;
};
