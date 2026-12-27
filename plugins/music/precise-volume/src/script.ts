/**
 * The in-page half of `precise-volume`: snap YouTube Music's volume control to
 * the configured step and show a numeric percentage while adjusting.
 *
 * The page script is a plain string (no serialisation tricks needed: it is
 * generated from one numeric config value). It is idempotent and replaces its
 * previous install, so re-injecting after a config change or a page reload is
 * enough to update it; the teardown script removes everything it added.
 *
 * When YouTube's own volume slider can be found, the script listens to it and
 * snaps the committed value; when it cannot (a layout change, or the page has
 * not built the player yet), a compact replacement slider is injected until the
 * native one appears.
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
  const snap = (value) => Math.round(clamp(value) / STEP) * STEP;
  const invoke = (action, value) => {
    const api = globalThis.lounge;
    if (!api || typeof api.invoke !== "function") {
      return;
    }
    try {
      const answer = api.invoke("plugin-command", {
        pluginId: "precise-volume",
        action,
        value,
      });
      if (answer && typeof answer.catch === "function") {
        answer.catch(() => null);
      }
    } catch {}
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
  doc.body.appendChild(readout);
  mark(videoVolume());
  readout.style.opacity = "0";
  cleanups.push(() => {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
    }
    readout.remove();
  });

  const onVolumeChange = (event) => {
    const target = event.target;
    if (!target || target.tagName !== "VIDEO") {
      return;
    }
    if (activeFallback) {
      activeFallback.update(target.volume);
    }
    mark(target.volume);
  };
  doc.addEventListener("volumechange", onVolumeChange, true);
  cleanups.push(() => doc.removeEventListener("volumechange", onVolumeChange, true));

  let activeFallback = null;
  let attachedSlider = null;

  const attachSlider = (slider) => {
    if (attachedSlider === slider) {
      return;
    }
    const rawValue = () => {
      const numeric = Number(slider.value);
      return Number.isFinite(numeric) ? numeric : 0;
    };
    const scale = () => {
      const max = Number(slider.max);
      return Number.isFinite(max) && max > 1 ? max : 1;
    };
    const onInput = () => {
      flash(rawValue() / scale());
    };
    const onChange = () => {
      const level = snap(rawValue() / scale());
      flash(level);
      invoke("set-volume", level);
      if (typeof slider.value === "number") {
        slider.value = level * scale();
      }
    };
    slider.addEventListener("input", onInput);
    slider.addEventListener("change", onChange);
    cleanups.push(() => {
      slider.removeEventListener("input", onInput);
      slider.removeEventListener("change", onChange);
    });
    attachedSlider = slider;
  };

  const mountFallback = () => {
    if (activeFallback !== null) {
      return;
    }
    const box = doc.createElement("div");
    box.id = "lounge-precise-volume-fallback";
    box.className = "lounge-ui-scope";
    box.style.cssText = [
      "position:fixed",
      "left:16px",
      "bottom:104px",
      "z-index:2147483646",
      "display:flex",
      "align-items:center",
      "gap:8px",
      "padding:6px 10px",
      "border-radius:calc(var(--radius) * 1.4)",
      "background:var(--card)",
      "border:1px solid var(--border)",
      "color:var(--foreground)",
      "font:12px/1.2 var(--font-sans)",
    ].join(";");
    const slider = doc.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "1";
    slider.step = String(STEP);
    slider.value = String(videoVolume());
    slider.style.accentColor = "var(--primary)";
    slider.style.width = "140px";
    const label = doc.createElement("span");
    label.style.fontVariantNumeric = "tabular-nums";
    const update = (value) => {
      const level = clamp(value);
      slider.value = String(level);
      label.textContent = Math.round(level * 100) + "%";
    };
    update(videoVolume());
    slider.addEventListener("input", () => {
      update(Number(slider.value));
      flash(Number(slider.value));
    });
    slider.addEventListener("change", () => {
      const level = snap(Number(slider.value));
      update(level);
      flash(level);
      invoke("set-volume", level);
    });
    box.append(slider, label);
    doc.body.appendChild(box);
    activeFallback = {
      update,
      teardown: () => {
        box.remove();
      },
    };
    cleanups.push(() => {
      if (activeFallback !== null) {
        activeFallback.teardown();
        activeFallback = null;
      }
    });
  };

  let attempts = 0;
  const tryAttach = () => {
    const slider = findSlider();
    if (slider === null) {
      mountFallback();
      return false;
    }
    if (activeFallback !== null) {
      activeFallback.teardown();
      activeFallback = null;
    }
    attachSlider(slider);
    return true;
  };

  if (!tryAttach()) {
    const timer = setInterval(() => {
      attempts += 1;
      if (tryAttach() || attempts >= 20) {
        clearInterval(timer);
      }
    }, 500);
    cleanups.push(() => clearInterval(timer));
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
