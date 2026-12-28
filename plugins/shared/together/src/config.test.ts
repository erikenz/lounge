import { describe, expect, it } from "vitest";

import {
  configSchema,
  DEFAULT_CONFIG,
  NICKNAME_PATH,
  parseUrlList,
  readConfig,
  readTurnSettings,
  RELAY_URLS_PATH,
  TURN_CREDENTIAL_PATH,
  TURN_URLS_PATH,
  TURN_USERNAME_PATH,
} from "./config";

describe("together config", () => {
  it("has usable defaults", () => {
    expect(DEFAULT_CONFIG.nickname).toBe("Guest");
    expect(DEFAULT_CONFIG.relayUrls).toBe("");
    expect(DEFAULT_CONFIG.turnUrls).toBe("");
  });

  it("reads overrides and falls back on invalid values", () => {
    const values = new Map<string, unknown>([
      [NICKNAME_PATH, "Alice"],
      [RELAY_URLS_PATH, "wss://relay.example.test"],
      [TURN_CREDENTIAL_PATH, "secret"],
      [TURN_URLS_PATH, "turn:turn.example.test:3478"],
      [TURN_USERNAME_PATH, "u"],
    ]);
    const ctx = { get: (path: string) => values.get(path) };

    expect(readConfig(ctx)).toStrictEqual({
      nickname: "Alice",
      relayUrls: "wss://relay.example.test",
      turnCredential: "secret",
      turnUrls: "turn:turn.example.test:3478",
      turnUsername: "u",
    });
    expect(readConfig({ get: () => 42 }).nickname).toBe("Guest");
  });

  it("rejects empty nicknames in the schema", () => {
    expect(configSchema.safeParse({ nickname: "" }).success).toBe(false);
    expect(configSchema.safeParse({ nickname: "A".repeat(33) }).success).toBe(
      false
    );
  });

  it("extracts ws relay and turn URLs only", () => {
    expect(
      parseUrlList("wss://a.example, ws://b.example\nnope https://x")
    ).toStrictEqual(["wss://a.example", "ws://b.example"]);
    expect(
      readTurnSettings({
        ...DEFAULT_CONFIG,
        turnUrls: "turn:a.example:3478, invalid, turns:b.example:5349",
        turnUsername: "user",
        turnCredential: "pass",
      })
    ).toStrictEqual([
      {
        credential: "pass",
        urls: ["turn:a.example:3478", "turns:b.example:5349"],
        username: "user",
      },
    ]);
    expect(readTurnSettings(DEFAULT_CONFIG)).toStrictEqual([]);
  });
});
