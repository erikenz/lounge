/**
 * The small page-world script the plugin injects into the active YouTube page.
 *
 * It does two things: listens for the `<video>` `ended` event (which the app's
 * video hook does not forward) and, when a target video id is supplied, steers
 * a full navigation to that item's watch URL unless the page is already there.
 * Every run also re-installs the ended listener, so a reload caused by the
 * navigation keeps both behaviors and the navigation guard stops it looping.
 */

const HOOK_FLAG = "__loungeTogetherHook";

export const renderTogetherTeardownScript = (): string =>
  `(() => {
  const hook = window.${HOOK_FLAG};
  if (hook) {
    document.removeEventListener("ended", hook, true);
    delete window.${HOOK_FLAG};
  }
})();`;

export const renderTogetherPageScript = (
  targetVideoId: string | null = null
): string => `(() => {
  const FLAG = ${JSON.stringify(HOOK_FLAG)};
  if (!window[FLAG]) {
    const onEnded = () => {
      try {
        const api = window.lounge;
        if (!api || typeof api.invoke !== "function") return;
        const result = api.invoke("plugin-command", {
          action: "page-ended",
          pluginId: "together",
        });
        if (result && typeof result.catch === "function") {
          result.catch(() => {});
        }
      } catch {}
    };
    document.addEventListener("ended", onEnded, true);
    window[FLAG] = onEnded;
  }
  const target = ${JSON.stringify(targetVideoId)};
  if (!target) return;
  let current = null;
  try {
    current = new URLSearchParams(location.search).get("v");
  } catch {}
  if (location.pathname === "/watch" && current === target) return;
  const host = location.hostname === "music.youtube.com"
    ? "music.youtube.com"
    : "www.youtube.com";
  location.assign("https://" + host + "/watch?v=" + encodeURIComponent(target));
})();`;
