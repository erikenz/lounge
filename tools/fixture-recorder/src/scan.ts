/**
 * Fixture scanning and reporting.
 *
 * Two jobs, both pure given a directory on disk:
 * 1. classify every recorded file by the InnerTube endpoint in its `url`,
 * 2. look for auth headers that survived in-app redaction.
 *
 * The second job is defense in depth: the app redacts `Authorization` and
 * `Cookie` before writing, and the CLI refuses to call a recording successful
 * if any such header value is still present.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describeError } from "./errors.ts";

/** InnerTube endpoints the app dumps; keep in sync with apps/music wiring. */
export const WATCHED_ENDPOINTS = [
  "player",
  "heartbeat",
  "next",
  "browse",
  "get_lyrics",
  "get_transcript",
] as const;

export type WatchedEndpoint = (typeof WATCHED_ENDPOINTS)[number];

/**
 * Order matters: `/youtubei/v1/player/heartbeat` also contains
 * `/youtubei/v1/player`, so the more specific marker is tested first.
 */
const ENDPOINT_MARKERS: readonly {
  readonly endpoint: WatchedEndpoint;
  readonly marker: string;
}[] = [
  { endpoint: "heartbeat", marker: "/youtubei/v1/player/heartbeat" },
  { endpoint: "player", marker: "/youtubei/v1/player" },
  { endpoint: "next", marker: "/youtubei/v1/next" },
  { endpoint: "browse", marker: "/youtubei/v1/browse" },
  { endpoint: "get_lyrics", marker: "/youtubei/v1/get_lyrics" },
  { endpoint: "get_transcript", marker: "/youtubei/v1/get_transcript" },
];

/** What the user has to do while recording to capture each endpoint. */
const ENDPOINT_HINTS: Readonly<Record<WatchedEndpoint, string>> = {
  browse: "open a library, playlist or artist page",
  get_lyrics: "open the lyrics tab while a song plays",
  get_transcript: "open the lyrics tab while a song plays",
  heartbeat: "let a song play for a few seconds",
  next: "start a track or load the queue",
  player: "play any track",
};

const SENSITIVE_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "cookie",
]);
const MAX_SCAN_DEPTH = 16;

export interface RecordedFile {
  readonly endpoint: WatchedEndpoint | undefined;
  readonly name: string;
}

export interface RedactionLeak {
  readonly file: string;
  readonly headerPath: string;
}

export interface MalformedFile {
  readonly file: string;
  readonly message: string;
}

export interface ScanResult {
  readonly dir: string;
  readonly endpointCounts: Readonly<Record<WatchedEndpoint, number>>;
  readonly files: readonly RecordedFile[];
  readonly leaks: readonly RedactionLeak[];
  readonly malformed: readonly MalformedFile[];
}

export const classifyEndpoint = (url: string): WatchedEndpoint | undefined =>
  ENDPOINT_MARKERS.find(({ marker }) => url.includes(marker))?.endpoint;

const createEndpointCounts = (): Record<WatchedEndpoint, number> => ({
  browse: 0,
  get_lyrics: 0,
  get_transcript: 0,
  heartbeat: 0,
  next: 0,
  player: 0,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSensitiveKey = (key: string): boolean =>
  SENSITIVE_HEADERS.has(key.toLowerCase());

const entriesOf = (value: unknown): readonly (readonly [string, unknown])[] => {
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    return items.map((item, index) => [String(index), item] as const);
  }
  if (isRecord(value)) {
    return Object.entries(value);
  }
  return [];
};

const REDACTION_SENTINELS = new Set(["[redacted]", "redacted"]);

/** A header value counts as a leak unless it is empty or a redaction marker. */
const isLeakedValue = (value: unknown): boolean => {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  return trimmed !== "" && !REDACTION_SENTINELS.has(trimmed.toLowerCase());
};

const findLeaks = (
  value: unknown,
  file: string,
  prefix: string,
  depth: number
): readonly RedactionLeak[] => {
  if (depth >= MAX_SCAN_DEPTH) {
    return [];
  }
  return entriesOf(value).flatMap(([key, child]) => {
    const childPath = prefix === "" ? key : `${prefix}.${key}`;
    const own: readonly RedactionLeak[] =
      (isSensitiveKey(key) && isLeakedValue(child)) ||
      (typeof child === "string" && LONG_URL_QUERY_VALUE.test(child)) ||
      (SENSITIVE_BODY_KEY.test(key) &&
        typeof child === "string" &&
        child.length >= 16)
        ? [{ file, headerPath: childPath }]
        : [];
    return [...own, ...findLeaks(child, file, childPath, depth + 1)];
  });
};

/**
 * Session/playback tokens embedded in URL query strings: opaque, high-entropy
 * values (`token`, `ctoken`, `continuation`, `itct`, `key`, …) even though
 * they expire quickly. Any query value ≥16 chars counts as a leak.
 */
const LONG_URL_QUERY_VALUE = /[?&][A-Za-z_][A-Za-z0-9_.]*=[A-Za-z0-9_%-]{16,}/u;

/** Body keys that carry opaque session/continuation state. */
const SENSITIVE_BODY_KEY = /^(?:token|ctoken|continuation|itct|atoken|key)$/iu;

const readUrl = (value: unknown): string | undefined => {
  if (isRecord(value) && typeof value.url === "string") {
    return value.url;
  }
  return undefined;
};

const listRecordingFiles = (dir: string): readonly string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => entry.name)
      .toSorted();
  } catch {
    return [];
  }
};

interface ScannedFile {
  readonly file: RecordedFile;
  readonly leaks: readonly RedactionLeak[];
  readonly malformed: MalformedFile | undefined;
}

const scanFile = (dir: string, name: string): ScannedFile => {
  const fullPath = path.join(dir, name);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(fullPath, "utf-8"));
  } catch (error: unknown) {
    return {
      file: { endpoint: undefined, name },
      leaks: [],
      malformed: { file: name, message: describeError(error) },
    };
  }
  const url = readUrl(parsed);
  const endpoint = url === undefined ? undefined : classifyEndpoint(url);
  return {
    file: { endpoint, name },
    leaks: findLeaks(parsed, name, "", 0),
    malformed: undefined,
  };
};

export const scanRecordedFiles = (dir: string): ScanResult => {
  const dirAbs = path.resolve(dir);
  const endpointCounts = createEndpointCounts();
  const files: RecordedFile[] = [];
  const leaks: RedactionLeak[] = [];
  const malformed: MalformedFile[] = [];

  for (const name of listRecordingFiles(dirAbs)) {
    const scanned = scanFile(dirAbs, name);
    files.push(scanned.file);
    leaks.push(...scanned.leaks);
    if (scanned.malformed !== undefined) {
      malformed.push(scanned.malformed);
    }
    const { endpoint } = scanned.file;
    if (endpoint !== undefined) {
      endpointCounts[endpoint] += 1;
    }
  }

  return { dir: dirAbs, endpointCounts, files, leaks, malformed };
};

const coverageLines = (
  counts: Readonly<Record<WatchedEndpoint, number>>
): readonly string[] =>
  WATCHED_ENDPOINTS.map((endpoint) => {
    const count = counts[endpoint];
    const label = `  ${endpoint.padEnd(15)}`;
    if (count === 0) {
      return `${label} missing — ${ENDPOINT_HINTS[endpoint]}`;
    }
    return `${label} ${count} file(s)`;
  });

/** Human-readable report for the end of a recording session. */
export const formatScanReport = (result: ScanResult): readonly string[] => {
  const lines: string[] = [];
  const { files } = result;

  if (files.length === 0) {
    lines.push(
      `No fixtures were written to ${result.dir}.`,
      "recording flag not honored — check apps/music wiring:",
      "  LOUNGE_RECORD_FIXTURES must be set and the CDP interceptor must be attached.",
      "Is the app rebuilt (pnpm -F lounge-music build) with that wiring?",
      ""
    );
  } else {
    lines.push(`Recorded ${files.length} file(s) in ${result.dir}:`);
    for (const file of files) {
      lines.push(`  - ${file.name} (${file.endpoint ?? "unclassified"})`);
    }
    lines.push("");
  }

  lines.push("Endpoint coverage:", ...coverageLines(result.endpointCounts), "");

  if (result.malformed.length > 0) {
    lines.push(
      `WARNING: ${result.malformed.length} file(s) are not valid JSON:`
    );
    for (const entry of result.malformed) {
      lines.push(`  - ${entry.file}: ${entry.message}`);
    }
    lines.push("");
  }

  if (result.leaks.length > 0) {
    lines.push(
      "SECURITY: unredacted auth headers found in the recorded fixtures:"
    );
    for (const leak of result.leaks) {
      lines.push(`  - ${leak.file} -> ${leak.headerPath}`);
    }
    lines.push(
      "Delete those files and fix the redaction in the apps/music recorder.",
      ""
    );
    return lines;
  }

  lines.push(
    "Auth headers (Authorization, Cookie) were redacted in-app; this scan found none."
  );
  return lines;
};
