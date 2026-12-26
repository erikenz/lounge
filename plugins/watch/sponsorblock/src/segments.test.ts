import { describe, expect, it } from "vitest";

import { sortSegments } from "./segments";

describe(sortSegments, () => {
  it("sorts by start then end and merges overlapping or touching segments", () => {
    expect(
      sortSegments([
        [10, 15],
        [0, 2],
        [2, 4],
        [12, 20],
        [30, 31],
      ])
    ).toStrictEqual([
      [0, 4],
      [10, 20],
      [30, 31],
    ]);
  });

  it("keeps disjoint segments apart and does not mutate its input", () => {
    const input: [number, number][] = [
      [5, 6],
      [1, 2],
    ];
    const result = sortSegments(input);

    expect(result).toStrictEqual([
      [1, 2],
      [5, 6],
    ]);
    expect(input).toStrictEqual([
      [5, 6],
      [1, 2],
    ]);
  });
});
