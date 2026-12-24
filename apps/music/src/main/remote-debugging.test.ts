import { describe, expect, it } from "vitest";

import {
  DEFAULT_REMOTE_DEBUGGING_PORT,
  parseRemoteDebuggingPort,
  resolveRemoteDebuggingPlan,
} from "./remote-debugging";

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

describe("remote debugging plan", () => {
  it("is off when neither switch is set", () => {
    expect(
      resolveRemoteDebuggingPlan({ enabled: undefined, port: undefined })
    ).toBeUndefined();
    expect(
      resolveRemoteDebuggingPlan({ enabled: "", port: "" })
    ).toBeUndefined();
  });

  it("binds the default port when the enable switch is set alone", () => {
    expect(
      resolveRemoteDebuggingPlan({ enabled: "1", port: undefined })
    ).toEqual({
      port: DEFAULT_REMOTE_DEBUGGING_PORT,
      connectUrl: `http://127.0.0.1:${DEFAULT_REMOTE_DEBUGGING_PORT}/json/version`,
    });
  });

  it('requires exactly "1" on the enable switch', () => {
    expect(
      resolveRemoteDebuggingPlan({ enabled: "true", port: undefined })
    ).toBeUndefined();
    expect(
      resolveRemoteDebuggingPlan({ enabled: "0", port: undefined })
    ).toBeUndefined();
  });

  it("lets an explicit port win over the enable switch", () => {
    expect(
      resolveRemoteDebuggingPlan({ enabled: "1", port: "9333" })?.port
    ).toBe(9333);
  });

  it("still rejects an invalid explicit port loudly", () => {
    expect(() =>
      resolveRemoteDebuggingPlan({ enabled: "1", port: "abc" })
    ).toThrow(/not a port number between/u);
  });
});
