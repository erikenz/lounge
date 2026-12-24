import { describe, expect, it } from "vitest";

import { parseSmokeReportLine, SMOKE_REPORT_PREFIX } from "./report-line.ts";

const reportLine = (payload: object): string =>
  `${SMOKE_REPORT_PREFIX}${JSON.stringify(payload)}`;

describe("smoke report line", () => {
  it("reads the verdict off a conforming line", () => {
    expect(parseSmokeReportLine(reportLine({ ok: true }))).toStrictEqual({
      ok: true,
    });
    expect(parseSmokeReportLine(reportLine({ ok: false }))).toStrictEqual({
      ok: false,
    });
  });

  it("ignores lines that are not reports", () => {
    expect(parseSmokeReportLine("[lounge-music] starting up")).toBeUndefined();
    expect(parseSmokeReportLine("")).toBeUndefined();
    expect(
      parseSmokeReportLine("DevTools listening on ws://127.0.0.1:9223")
    ).toBeUndefined();
  });

  it("fails loudly on a prefix match that is not a conforming report", () => {
    expect(() =>
      parseSmokeReportLine(`${SMOKE_REPORT_PREFIX}not json`)
    ).toThrow(/not valid JSON/u);
    expect(() => parseSmokeReportLine(reportLine({ status: "ok" }))).toThrow(
      /no boolean "ok" field/u
    );
  });
});
