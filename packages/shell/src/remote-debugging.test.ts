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
    expect(parseRemoteDebuggingPort("9223")).toStrictEqual({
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

/** Resolver call with the build-type default spelled out: unpackaged. */
const resolvePlan = (
  overrides: Partial<Parameters<typeof resolveRemoteDebuggingPlan>[0]>
) =>
  resolveRemoteDebuggingPlan({
    enabled: undefined,
    isPackaged: false,
    port: undefined,
    ...overrides,
  });

describe("remote debugging plan", () => {
  it("defaults unpackaged builds to the default port", () => {
    expect(resolvePlan({})?.port).toBe(DEFAULT_REMOTE_DEBUGGING_PORT);
  });

  it("defaults packaged builds to off", () => {
    expect(resolvePlan({ isPackaged: true })).toBeUndefined();
  });

  it("lets the enable switch override the build-type default", () => {
    expect(resolvePlan({ enabled: "0" })).toBeUndefined();
    expect(resolvePlan({ isPackaged: true, enabled: "1" })?.port).toBe(
      DEFAULT_REMOTE_DEBUGGING_PORT
    );
  });

  it("treats other enable values as unspecified", () => {
    expect(resolvePlan({ enabled: "true" })?.port).toBe(
      DEFAULT_REMOTE_DEBUGGING_PORT
    );
  });

  it("lets an explicit port win over everything, including the opt-out", () => {
    expect(resolvePlan({ enabled: "0", port: "9333" })?.port).toBe(9333);
    expect(resolvePlan({ isPackaged: true, port: "9333" })?.port).toBe(9333);
  });

  it("still rejects an invalid explicit port loudly", () => {
    expect(() => resolvePlan({ port: "abc" })).toThrow(
      /not a port number between/u
    );
  });
});
