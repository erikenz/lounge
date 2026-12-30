/**
 * The in-page half of `precise-volume`: snap YouTube Music's volume control to
 * the configured step and show a numeric percentage while adjusting.
 *
 * YouTube Music's slider is a *display* control. Its 0..100 value goes through
 * the player's own perceptual curve and per-track loudness normalisation before
 * it reaches the `<video>` element's 0..1 `volume`, so the slider fraction is
 * NOT the app's volume level. This script therefore never turns a slider value
 * into a `set-volume` command: it snaps the committed slider value before
 * YouTube's own `change` handler reads it, and YouTube applies the snapped value
 * through its normal path. The app's store follows the resulting
 * `volumechange` like any other volume change, and the panel keeps its own
 * write path.
 *
 * The readout shows the slider's own percentage (the control the user is
 * moving), not the normalised `video.volume`: marking one and flashing the other
 * is what made the readout twitch between two conflicting numbers.
 *
 * The page script is a plain string (no serialisation tricks needed: it is
 * generated from one numeric config value). It is idempotent and replaces its
 * previous install, so re-injecting after a config change or a page reload is
 * enough to update it; the teardown script removes everything it added.
 *
 * When YouTube's own volume slider can be found, the script snaps it and lets
 * YouTube apply the volume. When it cannot (a layout change, or the page has
 * not built the player yet), the script keeps watching for it and leaves the
 * page alone; the plugin's own panel remains the place to set volume.
 */
import { YOUTUBE_SELECTORS } from "@lounge/core";

export const PRECISE_VOLUME_STATE = "__loungePreciseVolume";

export const renderPreciseVolumeScript = (step: number): string => {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 0.01;
  return `(() => {
  const STEP = ${JSON.stringify(safeStep)};
  const SELECTORS = ${JSON.stringify(YOUTUBE_SELECTORS.music.volumeSliderFallbacks)};
  const VIDEO_SELECTOR = ${JSON.stringify(YOUTUBE_SELECTORS.media.video)};
  const STATE_KEY = ${JSON.stringify(PRECISE_VOLUME_STATE)};
  const previous = globalThis[STATE_KEY];
  if (previous && typeof previous.teardown === "function") {
    previous.teardown();
  }
  const doc = document;
  const clamp = (value) => Math.min(1, Math.max(0, value));
  const snap = (value) => {
    const steps = Math.round(clamp(value) / STEP);
    return clamp(Number((steps * STEP).toFixed(6)));
  };
  const findSlider = () => {
    for (const selector of SELECTORS) {
      const element = doc.querySelector(selector);
      if (element && typeof element.value === "number") {
        return element;
      }
    }
    return null;
  };
  const cleanups = [];
  const videoVolume = () => {
    const video = doc.querySelector(VIDEO_SELECTOR);
    return video && typeof video.volume === "number" ? video.volume : 0;
  };

  const readout = doc.createElement("div");
  readout.id = "lounge-precise-volume-readout";
  readout.className = "lounge-ui-scope";
  readout.style.cssText = [
    "position:fixed",
    "left:16px",
    "bottom:72px",
    "z-index:2147483646",
    "padding:4px 8px",
    "border-radius:calc(var(--radius) * 1.4)",
    "background:var(--card)",
    "border:1px solid var(--border)",
    "color:var(--foreground)",
    "font:600 12px/1.2 var(--font-sans)",
    "font-variant-numeric:tabular-nums",
    "pointer-events:none",
    "opacity:1",
    "transition:opacity 160ms ease-out",
  ].join(";");
  let hideTimer = null;
  const mark = (value) => {
    readout.textContent = Math.round(clamp(value) * 100) + "%";
  };
  const flash = (value) => {
    mark(value);
    readout.style.opacity = "1";
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
    }
    hideTimer = setTimeout(() => {
      readout.style.opacity = "0";
    }, 1400);
  };
  const readoutHost = doc.body || doc.documentElement;
  if (readoutHost) {
    readoutHost.appendChild(readout);
  }
  mark(videoVolume());
  readout.style.opacity = "0";
  cleanups.push(() => {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
    }
    readout.remove();
  });

  let attachedSlider = null;
  let observer = null;
  let retryTimer = null;

  const onVolumeChange = (event) => {
    const target = event.target;
    if (!target || target.tagName !== "VIDEO") {
      return;
    }
    if (attachedSlider) {
      // The slider path's readout is in the slider's display percentage; the
      // video's normalised volume is a different scale and must not overwrite
      // the number the user is adjusting.
      return;
    }
    mark(target.volume);
  };
  doc.addEventListener("volumechange", onVolumeChange, true);
  cleanups.push(() => doc.removeEventListener("volumechange", onVolumeChange, true));

  const sliderScale = (slider) => {
    const max = Number(slider.max);
    return Number.isFinite(max) && max > 1 ? max : 1;
  };
  const sliderFraction = (slider, value) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? clamp(numeric / sliderScale(slider)) : 0;
  };

  const attachSlider = (slider) => {
    if (attachedSlider === slider) {
      return;
    }
    const readValue = () => sliderFraction(slider, slider.value);
    const readImmediate = () => {
      const immediate = Number(slider.immediateValue);
      return Number.isFinite(immediate)
        ? clamp(immediate / sliderScale(slider))
        : readValue();
    };
    const onSliderValue = () => {
      flash(readValue());
    };
    const onSliderImmediate = () => {
      flash(readImmediate());
    };
    // Capture on the document runs before YouTube's own change listener on the
    // slider target, so YouTube reads and applies the snapped value.
    const onSliderCommit = (event) => {
      if (event.target !== slider) {
        return;
      }
      const snapped = snap(readValue());
      const scale = sliderScale(slider);
      const next = Number((snapped * scale).toFixed(6));
      if (typeof slider.value === "number") {
        slider.value = next;
      }
      if (typeof slider.immediateValue === "number") {
        slider.immediateValue = next;
      }
      flash(readValue());
    };
    slider.addEventListener("value-change", onSliderValue);
    slider.addEventListener("immediate-value-change", onSliderImmediate);
    doc.addEventListener("change", onSliderCommit, true);
    cleanups.push(() => {
      slider.removeEventListener("value-change", onSliderValue);
      slider.removeEventListener("immediate-value-change", onSliderImmediate);
      doc.removeEventListener("change", onSliderCommit, true);
    });
    attachedSlider = slider;
  };

  const stopWaiting = () => {
    if (observer !== null) {
      observer.disconnect();
      observer = null;
    }
    if (retryTimer !== null) {
      clearInterval(retryTimer);
      retryTimer = null;
    }
  };

  const tryAttach = () => {
    const slider = findSlider();
    if (slider === null) {
      return false;
    }
    stopWaiting();
    attachSlider(slider);
    return true;
  };

  if (!tryAttach()) {
    const watchRoot = doc.documentElement || doc.body;
    if (watchRoot && typeof MutationObserver === "function") {
      observer = new MutationObserver(() => {
        tryAttach();
      });
      observer.observe(watchRoot, { childList: true, subtree: true });
    }
    retryTimer = setInterval(() => {
      tryAttach();
    }, 500);
    cleanups.push(stopWaiting);
  }

  const teardown = () => {
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup();
      } catch {}
    }
  };
  globalThis[STATE_KEY] = { teardown };
})();`;
};

export const renderPreciseVolumeTeardownScript = (): string =>
  `(() => {
  const key = ${JSON.stringify(PRECISE_VOLUME_STATE)};
  const state = globalThis[key];
  if (state && typeof state.teardown === "function") {
    state.teardown();
  }
  delete globalThis[key];
})();`;
