import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  classifyEndpoint,
  formatScanReport,
  scanRecordedFiles,
} from "./scan.ts";

const tempDirs: string[] = [];

const makeDir = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "lounge-fixtures-"));
  tempDirs.push(dir);
  return dir;
};

const writeRecording = (dir: string, name: string, body: string): void => {
  writeFileSync(path.join(dir, name), body, "utf-8");
};

describe("scan", () => {
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  describe(classifyEndpoint, () => {
    it("recognises every watched endpoint", () => {
      expect(
        classifyEndpoint("https://music.youtube.com/youtubei/v1/player?x=1")
      ).toBe("player");
      expect(
        classifyEndpoint(
          "https://music.youtube.com/youtubei/v1/player/heartbeat?x=1"
        )
      ).toBe("heartbeat");
      expect(
        classifyEndpoint("https://music.youtube.com/youtubei/v1/next")
      ).toBe("next");
      expect(
        classifyEndpoint("https://music.youtube.com/youtubei/v1/browse")
      ).toBe("browse");
      expect(
        classifyEndpoint("https://music.youtube.com/youtubei/v1/get_lyrics")
      ).toBe("get_lyrics");
      expect(
        classifyEndpoint("https://music.youtube.com/youtubei/v1/get_transcript")
      ).toBe("get_transcript");
    });

    it("ignores unrelated traffic", () => {
      expect(
        classifyEndpoint("https://music.youtube.com/youtubei/v1/log_event")
      ).toBeUndefined();
      expect(classifyEndpoint("https://music.youtube.com/")).toBeUndefined();
    });
  });

  describe(scanRecordedFiles, () => {
    it("reports an empty directory without throwing", () => {
      const dir = makeDir();
      const result = scanRecordedFiles(dir);

      expect(result.files).toStrictEqual([]);
      expect(result.leaks).toStrictEqual([]);
      expect(result.malformed).toStrictEqual([]);
      expect(result.endpointCounts.player).toBe(0);
    });

    it("treats a missing directory as empty", () => {
      const result = scanRecordedFiles(path.join(makeDir(), "does-not-exist"));

      expect(result.files).toStrictEqual([]);
    });

    it("counts coverage for a clean recording", () => {
      const dir = makeDir();
      writeRecording(
        dir,
        "0001-player.json",
        JSON.stringify({
          requestJson: { videoId: "abc" },
          responseJson: {
            playerResponse: { videoDetails: { videoId: "abc" } },
          },
          url: "https://music.youtube.com/youtubei/v1/player?prettyPrint=false",
        })
      );
      writeRecording(
        dir,
        "0002-lyrics.json",
        JSON.stringify({
          url: "https://music.youtube.com/youtubei/v1/get_lyrics?prettyPrint=false",
        })
      );
      writeRecording(dir, "notes.txt", "not a fixture");

      const result = scanRecordedFiles(dir);

      expect(result.files).toHaveLength(2);
      expect(result.endpointCounts.player).toBe(1);
      expect(result.endpointCounts.get_lyrics).toBe(1);
      expect(result.endpointCounts.heartbeat).toBe(0);
      expect(result.leaks).toStrictEqual([]);
      expect(result.malformed).toStrictEqual([]);
    });

    it("detects an Authorization header that survived redaction", () => {
      const dir = makeDir();
      writeRecording(
        dir,
        "leaky.json",
        JSON.stringify({
          requestJson: {
            headers: { Authorization: "SAPISIDHASH 1700000000_abcdef" },
          },
          url: "https://music.youtube.com/youtubei/v1/next",
        })
      );

      const result = scanRecordedFiles(dir);

      expect(result.leaks).toStrictEqual([
        { file: "leaky.json", headerPath: "requestJson.headers.Authorization" },
      ]);
    });

    it("detects a Cookie header case-insensitively at any depth", () => {
      const dir = makeDir();
      writeRecording(
        dir,
        "cookie.json",
        JSON.stringify({
          responseJson: [{ nested: { cookie: "SAPISID=abc; HSID=def" } }],
          url: "https://music.youtube.com/youtubei/v1/browse",
        })
      );

      const result = scanRecordedFiles(dir);

      expect(result.leaks).toStrictEqual([
        { file: "cookie.json", headerPath: "responseJson.0.nested.cookie" },
      ]);
    });

    it("ignores redaction sentinels left in place of header values", () => {
      const dir = makeDir();
      writeRecording(
        dir,
        "redacted.json",
        JSON.stringify({
          requestJson: { headers: { authorization: "[REDACTED]", cookie: "" } },
          url: "https://music.youtube.com/youtubei/v1/player",
        })
      );

      expect(scanRecordedFiles(dir).leaks).toStrictEqual([]);
    });

    it("reports malformed JSON without crashing", () => {
      const dir = makeDir();
      writeRecording(dir, "broken.json", "{ not json");

      const result = scanRecordedFiles(dir);

      expect(result.files).toHaveLength(1);
      expect(result.malformed).toHaveLength(1);
      expect(result.malformed[0]?.file).toBe("broken.json");
      expect(result.leaks).toStrictEqual([]);
    });
  });

  describe(formatScanReport, () => {
    it("flags a session that recorded nothing", () => {
      const lines = formatScanReport(scanRecordedFiles(makeDir()));

      expect(lines.join("\n")).toContain("recording flag not honored");
      expect(lines.join("\n")).toContain("LOUNGE_RECORD_FIXTURES");
    });

    it("lists files, coverage and the redaction guarantee", () => {
      const dir = makeDir();
      writeRecording(
        dir,
        "0001-player.json",
        JSON.stringify({ url: "https://music.youtube.com/youtubei/v1/player" })
      );

      const text = formatScanReport(scanRecordedFiles(dir)).join("\n");

      expect(text).toContain("Recorded 1 file(s)");
      expect(text).toContain("0001-player.json (player)");
      expect(text).toContain("player          1 file(s)");
      expect(text).toContain("heartbeat       missing");
      expect(text).toContain("redacted in-app");
    });

    it("shouts about leaks and does not claim the run is safe", () => {
      const dir = makeDir();
      writeRecording(
        dir,
        "leaky.json",
        JSON.stringify({ headers: { authorization: "secret" }, url: "x" })
      );

      const text = formatScanReport(scanRecordedFiles(dir)).join("\n");

      expect(text).toContain("SECURITY");
      expect(text).toContain("leaky.json -> headers.authorization");
      expect(text).not.toContain("redacted in-app");
    });

    it("warns about unparsable fixtures", () => {
      const dir = makeDir();
      writeRecording(dir, "broken.json", "nope");

      expect(formatScanReport(scanRecordedFiles(dir)).join("\n")).toContain(
        "not valid JSON"
      );
    });
  });
});
