/**
 * The site this plugin mirrors, in one place: the backend builds InnerTube
 * requests for it and the page UI links back to it.
 */
export const SITE_ORIGIN = "https://www.youtube.com";

export const WATCH_LATER_PATH = "/playlist?list=WL";

export const watchUrl = (videoId: string): string =>
  `${SITE_ORIGIN}/watch?v=${videoId}`;

/** True on the site's own Watch Later page, which is where the toolbar mounts. */
export const isWatchLaterPage = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return (
      parsed.pathname === "/playlist" &&
      parsed.searchParams.get("list") === "WL"
    );
  } catch {
    return false;
  }
};
