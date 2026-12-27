/**
 * `duplicate-finder`: adds "Find duplicates" to the playlist header's action
 * menu and reports duplicate songs (exact video matches and variants) in an
 * in-page dialog.
 *
 * Reading and removing go through YouTube's InnerTube API with the signed-in
 * session cookies, so long playlists are fully paginated instead of scraped
 * from a virtualised DOM. Nothing is removed without the dialog's checkbox and
 * confirmation step; album pages are read-only.
 */
import {
  createInnerTubeSession,
  parseEditResult,
  sessionCookieString,
} from "@lounge/innertube";
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { rejectPanelCommand } from "@lounge/plugin-kit";
import type { JsonValue } from "@lounge/store";

import { buildDuplicateReport } from "./duplicates";
import type { DuplicateEntry, PlaylistItem } from "./duplicates";
import { parsePlaylistPage } from "./playlist";
import {
  renderDuplicateFinderScript,
  renderDuplicateFinderTeardownScript,
} from "./script";
import type { DuplicateDialogPayload } from "./script";

const MUSIC_ORIGIN = "https://music.youtube.com";
const MAX_PAGES = 100;
const MAX_REMOVE_ITEMS = 500;

interface FetchedPlaylist {
  readonly editable: boolean;
  readonly items: readonly PlaylistItem[];
  readonly title?: string;
}

type RawNode = JsonValue | undefined;
type RawRecord = Readonly<Record<string, RawNode>>;

const isRecord = (value: unknown): value is RawRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const cookieStringFor = async (ctx: PluginContext): Promise<string> => {
  const { cookies } = ctx;
  if (cookies === undefined) {
    return "";
  }
  try {
    return sessionCookieString(await cookies.read(MUSIC_ORIGIN));
  } catch {
    return "";
  }
};

const readPlaylistId = (value: unknown): string | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const { playlistId } = value;
  return typeof playlistId === "string" &&
    /^[A-Za-z0-9_-]{6,}$/u.test(playlistId)
    ? playlistId
    : undefined;
};

interface RemoveItem {
  readonly setVideoId?: string;
  readonly videoId: string;
}

const readRemoveItems = (
  value: unknown
):
  | { readonly items: readonly RemoveItem[]; readonly playlistId: string }
  | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const playlistId = readPlaylistId(value);
  const { items } = value;
  if (playlistId === undefined || !Array.isArray(items) || items.length === 0) {
    return undefined;
  }
  const parsed: RemoveItem[] = [];
  for (const item of items.slice(0, MAX_REMOVE_ITEMS)) {
    if (!isRecord(item)) {
      continue;
    }
    const { videoId } = item;
    if (typeof videoId !== "string" || !/^[A-Za-z0-9_-]{4,}$/u.test(videoId)) {
      continue;
    }
    const { setVideoId } = item;
    parsed.push({
      setVideoId:
        typeof setVideoId === "string" && setVideoId !== ""
          ? setVideoId
          : undefined,
      videoId,
    });
  }
  return parsed.length === 0 ? undefined : { items: parsed, playlistId };
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const fetchPlaylist = async (
  ctx: PluginContext,
  playlistId: string
): Promise<FetchedPlaylist> => {
  const session = await createInnerTubeSession(await cookieStringFor(ctx));
  const items: PlaylistItem[] = [];
  let continuation: string | undefined;
  let editable = false;
  let title: string | undefined;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    // oxlint-disable-next-line no-await-in-loop -- continuation tokens are sequential: page N+1 needs the token returned by page N.
    const response = await session.execute(
      "/browse",
      continuation === undefined
        ? { browseId: `VL${playlistId}` }
        : { continuation }
    );
    const {
      continuation: nextContinuation,
      editable: pageEditable,
      items: pageItems,
      title: pageTitle,
    } = parsePlaylistPage(response.data);
    if (page === 0) {
      editable = pageEditable;
      title = pageTitle;
    }
    for (const item of pageItems) {
      items.push(item);
    }
    continuation = nextContinuation;
    if (nextContinuation === undefined || pageItems.length === 0) {
      break;
    }
  }

  return { editable, items, title };
};

const removePlaylistItems = async (
  ctx: PluginContext,
  playlistId: string,
  items: readonly RemoveItem[]
): Promise<{ readonly error?: string; readonly ok: boolean }> => {
  const cookieString = await cookieStringFor(ctx);
  const session = await createInnerTubeSession(cookieString);
  const actions: JsonValue[] = [];
  for (const item of items) {
    if (item.setVideoId === undefined) {
      actions.push({
        action: "ACTION_REMOVE_VIDEO_BY_VIDEO_ID",
        removedVideoId: item.videoId,
      });
    } else {
      actions.push({
        action: "ACTION_REMOVE_VIDEO",
        setVideoId: item.setVideoId,
      });
    }
  }
  const response = await session.execute("/browse/edit_playlist", {
    actions,
    playlistId,
  });
  return parseEditResult(response.statusCode, response.data);
};

const pushPayload = (
  ctx: PluginContext,
  payload: DuplicateDialogPayload
): void => {
  if (ctx.inject === undefined) {
    return;
  }
  void ctx.inject.page(renderDuplicateFinderScript(payload));
};

const analyzeAndPush = async (
  ctx: PluginContext,
  playlistId: string
): Promise<void> => {
  try {
    const playlist = await fetchPlaylist(ctx, playlistId);
    const entries: DuplicateEntry[] = playlist.items.map((item, index) => ({
      ...item,
      index: index + 1,
    }));
    const report = buildDuplicateReport(entries);
    pushPayload(ctx, {
      editable: playlist.editable,
      exact: report.exact,
      playlistId,
      title: playlist.title,
      total: entries.length,
      variants: report.variants,
    });
  } catch (error: unknown) {
    pushPayload(ctx, {
      editable: false,
      exact: [],
      playlistId,
      status: `Could not read the playlist: ${errorMessage(error)}`,
      variants: [],
    });
  }
};

const removeAndPush = async (
  ctx: PluginContext,
  playlistId: string,
  items: readonly RemoveItem[]
): Promise<void> => {
  try {
    const result = await removePlaylistItems(ctx, playlistId, items);
    if (!result.ok) {
      pushPayload(ctx, {
        editable: false,
        exact: [],
        playlistId,
        status: `Could not remove tracks: ${result.error ?? "request refused"}`,
        variants: [],
      });
      return;
    }
    await analyzeAndPush(ctx, playlistId);
  } catch (error: unknown) {
    pushPayload(ctx, {
      editable: false,
      exact: [],
      playlistId,
      status: `Could not remove tracks: ${errorMessage(error)}`,
      variants: [],
    });
  }
};

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject } = ctx;
  if (inject === undefined) {
    console.warn(
      "[duplicate-finder] host has no page-injection seam; duplicate finder is inactive"
    );
    return undefined;
  }
  void inject.page(renderDuplicateFinderScript());
  return () => {
    void inject.page(renderDuplicateFinderTeardownScript());
  };
};

const handlePanelCommand: NonNullable<
  PluginDefinition["handlePanelCommand"]
> = (ctx, action, value) => {
  if (action === "analyze") {
    const playlistId = readPlaylistId(value);
    if (playlistId === undefined) {
      rejectPanelCommand(action, "value must carry a playlist id");
      return;
    }
    void analyzeAndPush(ctx, playlistId);
    return;
  }
  if (action === "remove") {
    const parsed = readRemoveItems(value);
    if (parsed === undefined) {
      rejectPanelCommand(action, "value must carry a playlist id and tracks");
      return;
    }
    void removeAndPush(ctx, parsed.playlistId, parsed.items);
    return;
  }
  rejectPanelCommand(action, "unknown action");
};

const plugin: PluginDefinition = {
  capabilities: { dom: true },
  component,
  description:
    "Finds exact and variant duplicate songs in a playlist and lets you remove the ones you pick.",
  handlePanelCommand,
  id: "duplicate-finder",
  name: "Duplicate finder",
};

export default plugin;
