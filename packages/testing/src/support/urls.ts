/**
 * InnerTube URLs used by the scenarios.
 *
 * The endpoint classifier reads only the path (and the request body for the
 * heartbeat fallback), so these are the real shapes: `/youtubei/v1/<endpoint>`
 * with the query YouTube Music sends.
 */

const BASE = "https://music.youtube.com/youtubei/v1";

export const PLAYER_URL = `${BASE}/player?prettyPrint=false`;
export const HEARTBEAT_URL = `${BASE}/player/heartbeat?alt=json`;
export const NEXT_URL = `${BASE}/next?prettyPrint=false`;
/** Continuation responses are recognised by `continuation=` in the URL. */
export const NEXT_CONTINUATION_URL = `${NEXT_URL}&continuation=SYNTHETIC_TEST_CONTINUATION_TOKEN`;
export const BROWSE_URL = `${BASE}/browse?prettyPrint=false`;
export const GET_LYRICS_URL = `${BASE}/get_lyrics?prettyPrint=false`;
export const GET_TRANSCRIPT_URL = `${BASE}/get_transcript?prettyPrint=false`;
/** A youtubei URL no endpoint matcher knows: coverage-only traffic. */
export const UNWATCHED_URL = `${BASE}/log_event?prettyPrint=false`;
