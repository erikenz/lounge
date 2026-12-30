/**
 * The in-page half of `picture-in-picture`: a small button injected into the
 * music page's player bar. Clicking it asks the plugin for picture-in-picture
 * through the same `plugin-command` channel the optional panel uses; the panel
 * stays available as a fallback when injection cannot work.
 */
import { YOUTUBE_SELECTORS } from "@lounge/core";

export const PICTURE_IN_PICTURE_STATE = "__loungePictureInPicture";

export const renderPictureInPictureScript = (): string => `(() => {
  const STATE_KEY = ${JSON.stringify(PICTURE_IN_PICTURE_STATE)};
  const PLAYER_BAR_CONTAINERS = ${JSON.stringify(YOUTUBE_SELECTORS.music.playerBarContainerFallbacks)};
  const VOLUME_ICONS = ${JSON.stringify(YOUTUBE_SELECTORS.music.volumeIconFallbacks)};
  const previous = globalThis[STATE_KEY];
  if (previous && typeof previous.teardown === "function") {
    previous.teardown();
  }
  const doc = document;
  const button = doc.createElement("button");
  button.type = "button";
  button.id = "lounge-pip-button";
  button.title = "Picture in picture";
  button.setAttribute("aria-label", "Picture in picture");
  button.textContent = "PiP";
  button.className =
    "lounge-ui-button lounge-ui-button--ghost lounge-ui-button--icon-lg lounge-ui-scope";
  const send = (event) => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const api = globalThis.lounge;
    if (!api || typeof api.invoke !== "function") {
      return;
    }
    try {
      const answer = api.invoke("plugin-command", {
        pluginId: "picture-in-picture",
        action: "enter-pip",
      });
      if (answer && typeof answer.catch === "function") {
        answer.catch(() => null);
      }
    } catch {}
  };
  const swallow = (event) => {
    event.stopPropagation();
  };
  button.addEventListener("click", send);
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick"]) {
    button.addEventListener(type, swallow);
  }
  const findVolumeIcon = () => {
    for (const selector of VOLUME_ICONS) {
      const element = doc.querySelector(selector);
      if (element) {
        return element;
      }
    }
    return null;
  };
  const findContainer = () => {
    for (const selector of PLAYER_BAR_CONTAINERS) {
      const element = doc.querySelector(selector);
      if (element) {
        return element;
      }
    }
    return doc.body || doc.documentElement;
  };
  const attach = () => {
    const volumeIcon = findVolumeIcon();
    if (volumeIcon && volumeIcon.parentElement) {
      if (volumeIcon.previousSibling !== button) {
        volumeIcon.parentElement.insertBefore(button, volumeIcon);
      }
      return;
    }
    const container = findContainer();
    if (container && button.parentElement !== container) {
      container.appendChild(button);
    }
  };
  attach();
  let attachTimer = null;
  const scheduleAttach = () => {
    if (attachTimer !== null) {
      return;
    }
    attachTimer = setTimeout(() => {
      attachTimer = null;
      attach();
    }, 50);
  };
  const observer = new MutationObserver(scheduleAttach);
  const observeRoot = doc.body || doc.documentElement;
  if (observeRoot) {
    observer.observe(observeRoot, { childList: true, subtree: true });
  }
  globalThis[STATE_KEY] = {
    teardown: () => {
      observer.disconnect();
      if (attachTimer !== null) {
        clearTimeout(attachTimer);
      }
      button.removeEventListener("click", send);
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick"]) {
        button.removeEventListener(type, swallow);
      }
      button.remove();
    },
  };
})();`;

export const renderPictureInPictureTeardownScript = (): string =>
  `(() => {
  const key = ${JSON.stringify(PICTURE_IN_PICTURE_STATE)};
  const state = globalThis[key];
  if (state && typeof state.teardown === "function") {
    state.teardown();
  }
  delete globalThis[key];
})();`;
