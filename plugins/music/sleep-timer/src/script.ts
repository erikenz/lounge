/**
 * The in-page half of `sleep-timer`: a compact timer widget injected into the
 * music page. The optional panel remains as a fallback; the widget asks the
 * plugin to start or cancel through the same `plugin-command` channel.
 */
export const SLEEP_TIMER_STATE = "__loungeSleepTimer";

export interface SleepTimerScriptOptions {
  readonly defaultMinutes: number;
  readonly maxMinutes: number;
  readonly minMinutes: number;
}

export const renderSleepTimerScript = (
  options: SleepTimerScriptOptions
): string => `(() => {
  const STATE_KEY = ${JSON.stringify(SLEEP_TIMER_STATE)};
  const MIN = ${JSON.stringify(options.minMinutes)};
  const MAX = ${JSON.stringify(options.maxMinutes)};
  const DEFAULT_MINUTES = ${JSON.stringify(options.defaultMinutes)};
  const previous = globalThis[STATE_KEY];
  if (previous && typeof previous.teardown === "function") {
    previous.teardown();
  }
  const doc = document;
  const send = (action, value) => {
    const api = globalThis.lounge;
    if (!api || typeof api.invoke !== "function") {
      return;
    }
    try {
      const payload = { pluginId: "sleep-timer", action };
      if (value !== undefined) {
        payload.value = value;
      }
      const answer = api.invoke("plugin-command", payload);
      if (answer && typeof answer.catch === "function") {
        answer.catch(() => null);
      }
    } catch {}
  };
  const box = doc.createElement("div");
  box.id = "lounge-sleep-timer";
  box.className = "lounge-ui-scope";
  box.style.cssText = [
    "position:fixed",
    "left:16px",
    "bottom:72px",
    "z-index:2147483646",
    "display:flex",
    "align-items:center",
    "gap:6px",
    "padding:5px 8px",
    "border-radius:calc(var(--radius) * 1.4)",
    "background:var(--card)",
    "border:1px solid var(--border)",
    "color:var(--foreground)",
    "font:11px/1.2 var(--font-sans)",
  ].join(";");
  const input = doc.createElement("input");
  input.type = "number";
  input.min = String(MIN);
  input.max = String(MAX);
  input.value = String(DEFAULT_MINUTES);
  input.title = "Sleep timer length in minutes";
  input.className = "lounge-ui-input";
  input.style.cssText = "width:44px;height:1.75rem;padding:2px 4px";
  const makeButton = (label, action) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.className = "lounge-ui-button lounge-ui-button--default lounge-ui-button--xs";
    button.addEventListener("click", action);
    return button;
  };
  const startButton = makeButton("Sleep", () => {
    const minutes = Number(input.value);
    if (!Number.isFinite(minutes) || minutes < MIN || minutes > MAX) {
      return;
    }
    send("start", minutes);
  });
  startButton.title = "Start the sleep timer";
  const cancelButton = makeButton("Cancel", () => {
    send("cancel");
  });
  cancelButton.title = "Cancel the sleep timer";
  box.append(input, startButton, cancelButton);
  doc.body.appendChild(box);
  globalThis[STATE_KEY] = {
    teardown: () => {
      box.remove();
    },
  };
})();`;

export const renderSleepTimerTeardownScript = (): string =>
  `(() => {
  const key = ${JSON.stringify(SLEEP_TIMER_STATE)};
  const state = globalThis[key];
  if (state && typeof state.teardown === "function") {
    state.teardown();
  }
  delete globalThis[key];
})();`;
