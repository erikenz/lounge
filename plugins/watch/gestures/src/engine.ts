// oxlint-disable consistent-function-scoping -- every helper below must stay
// nested inside `installGestures`: the function is serialised with
// `Function.prototype.toString` and run in the page, where a module-scope helper
// would not exist.
/**
 * The page-world gesture engine, as one self-contained function.
 *
 * Right-button drags over the player drive the standard `<video>` element:
 * up/down for volume, left/right to seek, and Shift + up/down for speed. Right
 * + wheel changes volume too. All properties written are standard media
 * properties (never YouTube's own player API), and the readout is the engine's
 * own fixed HUD element.
 *
 * The right button is tracked from pointer events rather than trusted from a
 * wheel event's bitmask alone; a plain right-click still opens the site's
 * context menu because the menu is only suppressed while a gesture is in
 * flight, and a press that never became a drag re-opens it.
 */
export interface GesturesEngineConfig {
  readonly seek: boolean;
  readonly seekSecondsPer100Px: number;
  readonly speed: boolean;
  readonly speedPer100Px: number;
  readonly volume: boolean;
  readonly volumePer100Px: number;
  readonly wheelVolume: boolean;
  readonly wheelVolumeStep: number;
}

export const installGestures = (config: GesturesEngineConfig): void => {
  interface PageWindow extends Window {
    __loungeGesturesTeardown?: () => void;
  }

  const page = window as PageWindow;

  const SURFACE_SELECTOR = "#movie_player, .html5-video-player, #player, video";
  const CONTROL_SELECTOR = [
    "button",
    "input",
    "select",
    "textarea",
    "[contenteditable='true']",
    "[role='slider']",
    ".ytp-chrome-bottom",
    ".ytp-chrome-top",
    ".ytp-popup",
    ".ytp-settings-menu",
  ].join(", ");
  const DRAG_THRESHOLD_PX = 8;
  const HUD_VISIBLE_MS = 1200;
  const HUD_CLASS = "lounge-gesture-hud";
  const STYLE_ID = "lounge-gesture-hud-style";
  const RATE_MIN = 0.25;
  const RATE_MAX = 4;
  const HUD_STYLE = `
.${HUD_CLASS} {
  position: fixed;
  left: 50%;
  bottom: 15%;
  transform: translateX(-50%);
  z-index: 2147483647;
  padding: 8px 16px;
  border-radius: 8px;
  color: var(--yt-spec-text-primary-inverse, #fff);
  background: var(--yt-spec-general-background-a, rgba(0, 0, 0, 0.7));
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.5);
  font-family: Roboto, Arial, sans-serif;
  font-size: 16px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.4s;
}
`;

  type Mode = "pending" | "volume" | "seek" | "speed";

  interface Drag {
    mode: Mode;
    startRate: number;
    startTime: number;
    startVolume: number;
    startX: number;
    startY: number;
    contextSuppressed: boolean;
  }

  let drag: Drag | undefined;
  let rightButtonDown = false;
  let suppressNextContextMenu = false;
  let hud: HTMLDivElement | undefined;
  let style: HTMLStyleElement | undefined;
  let hudTimeout: ReturnType<typeof setTimeout> | undefined;

  const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, value));

  const getVideo = (): HTMLVideoElement | null =>
    document.querySelector<HTMLVideoElement>("video");

  const rightButtonHeld = (event: MouseEvent): boolean =>
    // oxlint-disable-next-line no-bitwise -- MouseEvent.buttons is a bitmask; bit 2 is the right button.
    (event.buttons & 2) === 2 || rightButtonDown;

  const overSurface = (target: EventTarget | null): boolean =>
    target instanceof Element && target.closest(SURFACE_SELECTOR) !== null;

  const overControl = (target: EventTarget | null): boolean =>
    target instanceof Element && target.closest(CONTROL_SELECTOR) !== null;

  const asSeconds = (seconds: number): string => {
    const total = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    const pad = (value: number): string => String(value).padStart(2, "0");
    return hours > 0
      ? `${hours}:${pad(minutes)}:${pad(rest)}`
      : `${minutes}:${pad(rest)}`;
  };

  const ensureHud = (): HTMLDivElement | undefined => {
    if (style === undefined || !style.isConnected) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = HUD_STYLE;
      (document.head ?? document.documentElement).append(style);
    }
    const host =
      document.fullscreenElement ?? document.body ?? document.documentElement;
    if (hud === undefined || !hud.isConnected) {
      hud = document.createElement("div");
      hud.className = HUD_CLASS;
      hud.id = "lounge-gesture-hud";
    }
    if (hud.parentElement !== host) {
      host.append(hud);
    }
    return hud;
  };

  const showHud = (text: string): void => {
    const element = ensureHud();
    if (element === undefined) {
      return;
    }
    element.textContent = text;
    element.style.opacity = "1";
    clearTimeout(hudTimeout);
    hudTimeout = setTimeout(() => {
      if (hud !== undefined) {
        hud.style.opacity = "0";
      }
    }, HUD_VISIBLE_MS);
  };

  const hideHud = (): void => {
    clearTimeout(hudTimeout);
    if (hud !== undefined) {
      hud.style.opacity = "0";
    }
  };

  const setVolume = (percent: number): void => {
    const video = getVideo();
    if (video === null) {
      return;
    }
    const volume = Math.round(clamp(percent, 0, 100));
    video.volume = volume / 100;
    if (volume > 0 && video.muted) {
      video.muted = false;
    }
    showHud(`${volume}%`);
  };

  const seekTo = (seconds: number): void => {
    const video = getVideo();
    if (video === null) {
      return;
    }
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const target = clamp(seconds, 0, duration > 0 ? duration : seconds);
    video.currentTime = target;
    showHud(asSeconds(target));
  };

  const setRate = (rate: number): void => {
    const video = getVideo();
    if (video === null) {
      return;
    }
    const value = Math.round(clamp(rate, RATE_MIN, RATE_MAX) * 100) / 100;
    video.playbackRate = value;
    showHud(`${value}×`);
  };

  const reset = (): void => {
    drag = undefined;
    rightButtonDown = false;
  };

  const pickMode = (
    dx: number,
    dy: number,
    shiftKey: boolean
  ): Mode | undefined => {
    if (shiftKey && config.speed) {
      return "speed";
    }
    const vertical = Math.abs(dy) >= Math.abs(dx);
    if (vertical && config.volume) {
      return "volume";
    }
    if (!vertical && config.seek) {
      return "seek";
    }
    if (config.volume && config.seek) {
      return undefined;
    }
    if (config.volume) {
      return "volume";
    }
    return config.seek ? "seek" : undefined;
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 2) {
      return;
    }
    rightButtonDown = true;
    if (!overSurface(event.target) || overControl(event.target)) {
      return;
    }
    const video = getVideo();
    drag = {
      contextSuppressed: false,
      mode: "pending",
      startRate: video?.playbackRate ?? 1,
      startTime: video?.currentTime ?? 0,
      startVolume: (video?.volume ?? 0) * 100,
      startX: event.clientX,
      startY: event.clientY,
    };
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (drag === undefined) {
      return;
    }
    if (!rightButtonHeld(event)) {
      reset();
      return;
    }
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (drag.mode === "pending") {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
        return;
      }
      const mode = pickMode(dx, dy, event.shiftKey);
      if (mode === undefined) {
        reset();
        return;
      }
      drag.mode = mode;
    }
    switch (drag.mode) {
      case "volume": {
        const perPixel = config.volumePer100Px / 100;
        setVolume(drag.startVolume - dy * perPixel);
        break;
      }
      case "seek": {
        const perPixel = config.seekSecondsPer100Px / 100;
        seekTo(drag.startTime + dx * perPixel);
        break;
      }
      case "speed": {
        const perPixel = config.speedPer100Px / 100;
        setRate(drag.startRate - dy * perPixel);
        break;
      }
      case "pending": {
        break;
      }
      default: {
        break;
      }
    }
  };

  const reopenContextMenu = (event: PointerEvent): void => {
    if (event.target instanceof Element) {
      event.target.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          button: 2,
          buttons: 2,
          cancelable: true,
          clientX: event.clientX,
          clientY: event.clientY,
        })
      );
    }
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (event.button !== 2) {
      return;
    }
    rightButtonDown = false;
    if (drag === undefined) {
      return;
    }
    const { contextSuppressed, mode } = drag;
    suppressNextContextMenu = mode !== "pending";
    reset();
    if (mode === "pending" && contextSuppressed) {
      reopenContextMenu(event);
    }
  };

  const onContextMenu = (event: MouseEvent): void => {
    if (suppressNextContextMenu) {
      suppressNextContextMenu = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (drag === undefined) {
      return;
    }
    drag.contextSuppressed = true;
    event.preventDefault();
    event.stopPropagation();
  };

  const onWheel = (event: WheelEvent): void => {
    if (!config.wheelVolume) {
      return;
    }
    if (!overSurface(event.target) || overControl(event.target)) {
      return;
    }
    if (!rightButtonHeld(event)) {
      return;
    }
    const direction = event.deltaY > 0 ? -1 : 1;
    event.preventDefault();
    setVolume(
      (getVideo()?.volume ?? 0) * 100 + direction * config.wheelVolumeStep
    );
  };

  const onBlur = (): void => {
    reset();
    hideHud();
  };

  const onNavigated = (): void => {
    reset();
    hideHud();
  };

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("pointermove", onPointerMove, true);
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("pointercancel", onBlur, true);
  document.addEventListener("contextmenu", onContextMenu, true);
  document.addEventListener("wheel", onWheel, {
    capture: true,
    passive: false,
  });
  window.addEventListener("blur", onBlur);
  window.addEventListener("popstate", onNavigated);
  document.addEventListener("yt-navigate-finish", onNavigated);

  page.__loungeGesturesTeardown = () => {
    reset();
    hideHud();
    clearTimeout(hudTimeout);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("pointermove", onPointerMove, true);
    document.removeEventListener("pointerup", onPointerUp, true);
    document.removeEventListener("pointercancel", onBlur, true);
    document.removeEventListener("contextmenu", onContextMenu, true);
    document.removeEventListener("wheel", onWheel, true);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("popstate", onNavigated);
    document.removeEventListener("yt-navigate-finish", onNavigated);
    hud?.remove();
    hud = undefined;
    style?.remove();
    style = undefined;
    page.__loungeGesturesTeardown = undefined;
  };
};
