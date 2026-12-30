/**
 * Minimal InnerTube session helpers shared by the music plugins.
 *
 * A browser session's cookies are the only credential the web client needs; the
 * same alias the watch-later plugin uses is kept here so a `__Secure-3PAPISID`
 * cookie can sign requests when YouTube omits the plain `SAPISID` name.
 */
import type { JsonValue } from "@lounge/store";
import { ClientType, Innertube } from "youtubei.js";
import type { Types } from "youtubei.js";

export type InnerTubePayload = Readonly<Record<string, JsonValue>>;

export interface SessionCookie {
  readonly name: string;
  readonly value: string;
}

/** The site's own cookies as one header string, aliasing SAPISID when needed. */
export const sessionCookieString = (
  cookies: readonly SessionCookie[]
): string => {
  const byName = new Map<string, string>();
  for (const cookie of cookies) {
    byName.set(cookie.name, cookie.value);
  }
  const siteApisid = byName.get("__Secure-3PAPISID");
  if (!byName.has("SAPISID") && siteApisid !== undefined && siteApisid !== "") {
    byName.set("SAPISID", siteApisid);
  }
  return [...byName].map(([name, value]) => `${name}=${value}`).join("; ");
};

export const looksSignedIn = (cookieString: string): boolean =>
  cookieString.includes("SAPISID=") || cookieString.includes("SID=");

export interface InnerTubeResponse {
  readonly data: unknown;
  readonly statusCode: number;
}

export interface InnerTubeSession {
  readonly execute: (
    path: string,
    payload: InnerTubePayload
  ) => Promise<InnerTubeResponse>;
}

export interface InnerTubeOptions {
  /** Test seam; the library's own fetch when omitted. */
  readonly fetch?: Types.FetchFunction;
  /** The page's client surface; defaults to YouTube's WEB client. */
  readonly client?: "music";
  /** Interface language (`hl`). */
  readonly language?: string;
  /** Catalog location (`gl`). Defaults to the library's `US`. */
  readonly location?: string;
}

/**
 * Builds a session that executes raw InnerTube actions.
 *
 * Nothing is requested while creating the client: the session is generated
 * locally and neither the player nor the config is fetched, so the first network
 * call is the action the caller asked for.
 */
export const createInnerTubeSession = async (
  cookieString: string,
  options: InnerTubeOptions = {}
): Promise<InnerTubeSession> => {
  const client = await Innertube.create({
    ...(options.client === "music" ? { client_type: ClientType.MUSIC } : {}),
    cookie: cookieString,
    fetch: options.fetch,
    generate_session_locally: true,
    ...(options.language === undefined ? {} : { lang: options.language }),
    ...(options.location === undefined ? {} : { location: options.location }),
    retrieve_innertube_config: false,
    retrieve_player: false,
  });
  return {
    execute: async (path, payload) => {
      const response = await client.actions.execute(path, {
        ...payload,
        parse: false as const,
      });
      return {
        data: response.data,
        statusCode: response.status_code,
      };
    },
  };
};

type RawNode = JsonValue | undefined;
type RawRecord = Readonly<Record<string, RawNode>>;

const isRecord = (value: unknown): value is RawRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const child = (value: unknown, key: string): RawNode =>
  isRecord(value) ? value[key] : undefined;

const children = (value: unknown, key: string): unknown[] => {
  const found = child(value, key);
  return Array.isArray(found) ? found : [];
};

/** Whether a response says the session is signed out (YouTube's own flag). */
export const answeredSignedOut = (data: unknown): boolean => {
  const services = children(
    child(data, "responseContext"),
    "serviceTrackingParams"
  );
  for (const service of services) {
    if (child(service, "service") !== "GFEEDBACK") {
      continue;
    }
    for (const param of children(service, "params")) {
      if (child(param, "key") === "logged_in") {
        return child(param, "value") === "0";
      }
    }
  }
  return false;
};

/** The site's own success status for playlist edits. */
const EDIT_SUCCEEDED = "STATUS_SUCCEEDED";

export const parseEditResult = (
  statusCode: number,
  data: unknown
): { readonly error?: string; readonly ok: boolean } => {
  const error = child(data, "error");
  if (error !== undefined) {
    const parts = [child(error, "code"), child(error, "message")].filter(
      (part): part is number | string =>
        typeof part === "number" || typeof part === "string"
    );
    return {
      error: parts.length > 0 ? parts.join(": ") : "request failed",
      ok: false,
    };
  }
  const status = child(data, "status");
  if (status === EDIT_SUCCEEDED) {
    return { ok: true };
  }
  if (typeof status === "string") {
    return { error: status, ok: false };
  }
  return statusCode >= 200 && statusCode < 300
    ? { ok: true }
    : { error: `request failed with ${statusCode}`, ok: false };
};
