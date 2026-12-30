/**
 * Fixture redaction tests.
 *
 * Fixtures are checked in and shared, so credential material must never reach
 * disk. These tests drive the pure redaction/mapping exports plus the sink's
 * failure handling; the filesystem write is injected.
 */

import path from "node:path";

import type { JsonValue, UntrustedRecord } from "@lounge/core";
import { describe, expect, it, vi } from "vitest";

import {
  createFixtureSink,
  redactFixture,
  toFixtureRecord,
} from "./fixture-sink";
import type { FixtureValue } from "./fixture-sink";

const REDACTED = "[redacted]";

const record = (value: UntrustedRecord): FixtureValue => value as FixtureValue;

describe(redactFixture, () => {
  it("strips Authorization and Cookie header values", () => {
    const input = record({
      headers: {
        Authorization: "Bearer secret-token",
        Cookie: "SID=abc123",
        "Set-Cookie": "SID=abc123; HttpOnly",
        "X-Goog-Api-Key": "key-123",
        "Content-Type": "application/json",
      },
    });

    const output = redactFixture(input) as Record<string, FixtureValue>;
    const headers = output.headers as Record<string, FixtureValue>;

    expect(headers.Authorization).toBe(REDACTED);
    expect(headers.Cookie).toBe(REDACTED);
    expect(headers["Set-Cookie"]).toBe(REDACTED);
    expect(headers["X-Goog-Api-Key"]).toBe(REDACTED);
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("redacts at any depth, including arrays", () => {
    const input = record({
      requestJson: {
        context: {
          client: {
            headers: [{ authorization: "Bearer deep-secret" }],
          },
        },
      },
    });

    const output = redactFixture(input) as Record<string, FixtureValue>;
    const request = output.requestJson as Record<string, FixtureValue>;
    const context = request.context as Record<string, FixtureValue>;
    const client = context.client as Record<string, FixtureValue>;
    const [header] = client.headers as Record<string, FixtureValue>[];

    expect(header?.authorization).toBe(REDACTED);
  });

  it("strips InnerTube visitor ids from headers, bodies and URLs", () => {
    const input = record({
      headers: { "X-Goog-Visitor-Id": "CgtjYW5vbmljYWwxMjM=" },
      responseJson: {
        responseContext: { visitorData: "CgtjYW5vbmljYWwxMjM=" },
      },
      url: "https://music.youtube.com/youtubei/v1/player?key=abc+/def==ghi+jkl&v=abcdefghijk&prettyPrint=false",
    });

    const output = redactFixture(input) as Record<string, FixtureValue>;
    const headers = output.headers as Record<string, FixtureValue>;
    const response = output.responseJson as Record<string, FixtureValue>;
    const responseContext = response.responseContext as Record<
      string,
      FixtureValue
    >;

    expect(headers["X-Goog-Visitor-Id"]).toBe(REDACTED);
    expect(responseContext.visitorData).toBe(REDACTED);
    expect(output.url).toBe(
      "https://music.youtube.com/youtubei/v1/player?key=[redacted]&v=abcdefghijk&prettyPrint=false"
    );
  });

  it("passes clean entries through unchanged", () => {
    const input = record({
      lyrics: { lines: ["one", "two"], kind: "timed" },
      title: "A Song",
      videoId: "abcdefghijk",
    });

    expect(redactFixture(input)).toStrictEqual(input);
  });

  it("leaves non-object values alone", () => {
    expect(redactFixture("plain")).toBe("plain");
    expect(redactFixture(7)).toBe(7);
    expect(redactFixture(null)).toBeNull();
  });
});

describe(toFixtureRecord, () => {
  it("keeps the url and only the payloads that were captured", () => {
    expect(
      toFixtureRecord({
        endpoint: "heartbeat",
        requestJson: { playback: true },
        url: "https://music.youtube.com/youtubei/v1/player",
      })
    ).toStrictEqual({
      requestJson: { playback: true },
      url: "https://music.youtube.com/youtubei/v1/player",
    });
  });

  it("carries headers when a transport supplies them", () => {
    const wireRecord = toFixtureRecord({
      endpoint: "next",
      headers: { Cookie: "SID=abc123" },
      url: "https://music.youtube.com/youtubei/v1/next",
    });

    // `toFixtureRecord` copies; redaction is applied by the sink, not here.
    expect(wireRecord.headers).toStrictEqual({ Cookie: "SID=abc123" });
  });
});

describe(createFixtureSink, () => {
  it("writes a redacted document under the injected clock", async () => {
    const writes: { contents: string; filePath: string }[] = [];
    const sink = createFixtureSink({
      directory: "/fixtures",
      now: () => 1234,
      write: (filePath: string, contents: string) => {
        writes.push({ contents, filePath });
        return Promise.resolve();
      },
    });

    sink.record({
      endpoint: "player",
      headers: { Authorization: "Bearer secret-token" },
      url: "https://music.youtube.com/youtubei/v1/player",
    });
    await Promise.resolve();

    expect(writes).toHaveLength(1);
    expect(writes[0]?.filePath).toBe(
      path.join("/fixtures", "1234-player-1.json")
    );
    expect(writes[0]?.contents).not.toContain("secret-token");
    expect(writes[0]?.contents).toContain(REDACTED);
  });

  it("never throws on malformed input", async () => {
    const write = vi.fn<(filePath: string, contents: string) => Promise<void>>(
      () => Promise.resolve()
    );
    const sink = createFixtureSink({ directory: "/fixtures", write });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {
      // Silence the expected report.
    });

    const poison: UntrustedRecord = {
      toJSON: () => {
        throw new Error("not serialisable");
      },
    };

    expect(() => {
      sink.record({
        endpoint: "player",
        // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the `unknown` hop is the point — the object is deliberately NOT JSON, and the sink must reject it rather than receive a truthful `JsonValue`.
        requestJson: poison as unknown as JsonValue,
        url: "https://music.youtube.com/youtubei/v1/player",
      });
    }).not.toThrow();

    await Promise.resolve();

    expect(write).not.toHaveBeenCalled();

    errorLog.mockRestore();
  });

  it("never throws when the write itself fails", async () => {
    const sink = createFixtureSink({
      directory: "/fixtures",
      write: () => Promise.reject(new Error("disk full")),
    });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {
      // Silence the expected report.
    });

    expect(() => {
      sink.record({
        endpoint: "next",
        url: "https://music.youtube.com/youtubei/v1/next",
      });
    }).not.toThrow();

    await Promise.resolve();
    await Promise.resolve();
    errorLog.mockRestore();
  });
});
