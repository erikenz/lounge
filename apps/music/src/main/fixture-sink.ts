/**
 * Fixture recorder: dumps watched InnerTube traffic to JSON files.
 *
 * Pure and Electron-free so it is unit-testable: the caller feeds it network
 * events (from the interceptor already running in the integration core) and the
 * filesystem write is injectable.
 *
 * Credential material is never written. The interceptor does not currently
 * forward headers, but redaction is applied to the whole record anyway, so a
 * future transport that does cannot accidentally leak `Authorization` or
 * `Cookie` values into a fixture file.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { JsonValue, NetworkEndpoint } from "@lounge/core";

const REDACTED = "[redacted]";

/** Header names whose VALUES must never reach disk. */
const SENSITIVE_KEY =
  /^(?:authorization|proxy-authorization|cookie|set-cookie|x-goog-authuser|x-goog-api-key|x-goog-visitor-id|x-youtube-identity)$/iu;

/**
 * Short-lived session/playback tokens inside URL query strings. YouTube
 * InnerTube URLs carry opaque, high-entropy values (`token`, `ctoken`,
 * `continuation`, `itct`, `key`, …) that expire within hours but must never
 * reach a public repository. Every query value ≥16 chars is scrubbed; the
 * params fixtures need (`v`, `prettyPrint`, …) are short.
 */
const LONG_URL_QUERY_VALUE =
  /(?<prefix>[?&][A-Za-z_][A-Za-z0-9_.]*=)[A-Za-z0-9_%+/=-]{16,}/gu;

/** Body keys that carry opaque session/continuation state. */
const SENSITIVE_BODY_KEY =
  /^(?:token|ctoken|continuation|itct|atoken|key|visitorData)$/iu;

const scrubTokens = (value: string): string =>
  value.replaceAll(LONG_URL_QUERY_VALUE, "$<prefix>[redacted]");

/**
 * Anything a fixture document may hold. Identical in shape to
 * `@lounge/core`'s `JsonValue`; naming it keeps redaction total and typed.
 */
export type FixtureValue =
  | boolean
  | null
  | number
  | string
  | FixtureValue[]
  | { [key: string]: FixtureValue | undefined };

export interface FixtureEvent {
  readonly endpoint: NetworkEndpoint;
  readonly url: string;
  readonly requestJson?: JsonValue;
  readonly responseJson?: JsonValue;
  /** Any headers a transport may attach; credential values are redacted. */
  readonly headers?: Readonly<Record<string, JsonValue>>;
}

export interface FixtureSinkOptions {
  readonly directory: string;
  /** Clock seam for the file name. */
  readonly now?: () => number;
  /** Write seam; defaults to an atomic-enough single write of fresh files. */
  readonly write?: (filePath: string, contents: string) => Promise<void>;
}

export interface FixtureSink {
  /** Records one request/response pair; failures are logged, never thrown. */
  readonly record: (event: FixtureEvent) => void;
}

/** Deep-replaces credential header values and scrubs URL tokens, at any depth. */
export const redactFixture = (value: FixtureValue): FixtureValue => {
  if (typeof value === "string") {
    return scrubTokens(value);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => redactFixture(entry));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const redacted: Record<string, FixtureValue | undefined> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) {
      continue;
    }
    if (
      SENSITIVE_BODY_KEY.test(key) &&
      typeof entry === "string" &&
      entry.length >= 16
    ) {
      redacted[key] = REDACTED;
      continue;
    }
    redacted[key] = SENSITIVE_KEY.test(key) ? REDACTED : redactFixture(entry);
  }
  return redacted;
};

/** The document written per request: `{ url, requestJson?, responseJson? }`. */
export const toFixtureRecord = (
  event: FixtureEvent
): Record<string, FixtureValue> => {
  const record: Record<string, FixtureValue> = { url: event.url };
  if (event.requestJson !== undefined) {
    record["requestJson"] = event.requestJson;
  }
  if (event.responseJson !== undefined) {
    record["responseJson"] = event.responseJson;
  }
  if (event.headers !== undefined) {
    record["headers"] = { ...event.headers };
  }
  return record;
};

export const fixtureFileName = (
  endpoint: string,
  timestamp: number,
  index: number
): string => `${timestamp}-${endpoint}-${index}.json`;

export const createFixtureSink = (options: FixtureSinkOptions): FixtureSink => {
  const clock = options.now ?? Date.now;
  const write =
    options.write ??
    (async (filePath: string, contents: string): Promise<void> => {
      await mkdir(options.directory, { recursive: true });
      await writeFile(filePath, contents, "utf-8");
    });

  let index = 0;

  return {
    record: (event) => {
      index += 1;
      const filePath = path.join(
        options.directory,
        fixtureFileName(event.endpoint, clock(), index)
      );
      let contents: string;
      try {
        contents = JSON.stringify(
          redactFixture(toFixtureRecord(event)),
          null,
          2
        );
      } catch (error: unknown) {
        // Malformed input (non-serialisable values) must never reach the caller:
        // recording a fixture is best-effort by contract.
        console.error(
          "[lounge-music] fixture serialisation failed",
          filePath,
          error
        );
        return;
      }
      const save = async (): Promise<void> => {
        try {
          await write(filePath, contents);
        } catch (error: unknown) {
          console.error("[lounge-music] fixture write failed", filePath, error);
        }
      };
      void save();
    },
  };
};
