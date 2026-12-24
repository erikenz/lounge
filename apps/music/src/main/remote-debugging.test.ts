import { describe, expect, it } from "vitest";

import { parseRemoteDebuggingPort } from "./remote-debugging";

describe("remote debugging port", () => {
  it("is off when the flag is absent or empty", () => {
    expect(parseRemoteDebuggingPort(undefined)).toBeUndefined();
    expect(parseRemoteDebuggingPort("")).toBeUndefined();
  });

  it("plans the connect URL for the configured port", () => {
    expect(parseRemoteDebuggingPort("9223")).toEqual({
      port: 9223,
      connectUrl: "http://127.0.0.1:9223/json/version",
    });
  });

  it("accepts the whole valid port range", () => {
    expect(parseRemoteDebuggingPort("1")?.port).toBe(1);
    expect(parseRemoteDebuggingPort("65535")?.port).toBe(65_535);
  });

  it.each(["0", "-1", "9223.5", "abc", "65_536"])(
    "rejects %s loudly instead of silently starting without it",
    (raw) => {
      expect(() => parseRemoteDebuggingPort(raw)).toThrow(
        /not a port number between/u
      );
    }
  );
});
