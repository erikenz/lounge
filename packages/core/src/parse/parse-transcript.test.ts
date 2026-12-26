import { describe, expect, it } from "vitest";

import cuesFixture from "../../fixtures/transcript-cues.json";
import junkFixture from "../../fixtures/transcript-junk.json";
import { MAX_LYRIC_LINES, NO_LYRICS } from "./parse-lyrics";
import { parseTranscript } from "./parse-transcript";

describe(parseTranscript, () => {
  it("reads cues, sorts them by start time and drops duplicates", () => {
    const parsed = parseTranscript(cuesFixture);

    expect(parsed).toStrictEqual({
      kind: "timed",
      lines: [
        { startTimeMs: 0, text: "Line one arrives last" },
        { startTimeMs: 4200, text: "Line two, plain text" },
        { startTimeMs: 9000, text: "Line three arrives first" },
      ],
    });
  });

  it("drops cues with junk or missing timestamps and empty text", () => {
    const parsed = parseTranscript(junkFixture);

    // The offset may also arrive as `startTimeMs`; runs are joined.
    expect(parsed).toStrictEqual({
      kind: "timed",
      lines: [{ startTimeMs: 501, text: "Split across runs" }],
    });
  });

  it("reads the searchable panel's segment renderer too", () => {
    const parsed = parseTranscript({
      actions: [
        {
          updateEngagementPanelAction: {
            content: {
              transcriptRenderer: {
                content: {
                  transcriptSearchPanelRenderer: {
                    body: {
                      transcriptSegmentListRenderer: {
                        initialSegments: [
                          {
                            transcriptSegmentRenderer: {
                              startMs: "1500",
                              snippet: { runs: [{ text: "Searchable line" }] },
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              },
            },
          },
        },
      ],
    });

    expect(parsed).toStrictEqual({
      kind: "timed",
      lines: [{ startTimeMs: 1500, text: "Searchable line" }],
    });
  });

  it("returns none when the response carries no cue at all", () => {
    expect(parseTranscript({ actions: [] })).toStrictEqual(NO_LYRICS);
    expect(parseTranscript(null)).toStrictEqual(NO_LYRICS);
  });

  it("caps a huge transcript at the line limit, keeping the chronological head", () => {
    const cues = Array.from({ length: 1200 }, (_, index) => ({
      transcriptCueRenderer: {
        startMs: String((1199 - index) * 1000),
        snippet: { simpleText: `Line ${1199 - index}` },
      },
    }));

    const parsed = parseTranscript({ actions: [{ cues }] });

    expect(parsed.kind).toBe("timed");

    if (parsed.kind !== "timed") {
      return;
    }

    expect(parsed.lines).toHaveLength(MAX_LYRIC_LINES);
    expect(parsed.lines[0]).toStrictEqual({ startTimeMs: 0, text: "Line 0" });

    const starts = parsed.lines.map((line) => line.startTimeMs);

    expect(starts).toStrictEqual([...starts].toSorted((a, b) => a - b));
  });
});
