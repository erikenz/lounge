/**
 * The update toast, as a DOM component inside the host page.
 *
 * `main` pushes `update-state`; when a check finds a newer release this renders
 * one small card in the page's bottom-right corner with the user's
 * download-and-install action, and follows it through download progress into
 * the install. Nothing about it is a window: placement is one `position: fixed`
 * rule, so it lands where it says on every compositor — including native
 * Wayland, where a client cannot place a window at all. Dismissing it removes
 * the element.
 *
 * ## Why injection is acceptable here and nowhere else
 *
 * The app's rule is that the page stays the page, and page injection is a
 * per-plugin capability that carries a user-visible warning. This is one of the
 * app's two narrow page-UI exceptions (the settings dialog is the other) and it
 * is deliberately narrow: the component never reads the page, never looks at
 * YouTube markup,
 * and touches exactly one thing — a host element the app appends to
 * `document.body`. It draws in a shadow root, so page CSS cannot style it
 * and app CSS cannot leak out, and it is the visible price of a toast that sits
 * in the window rather than floating over it as a second one.
 *
 * The root is `open` rather than closed on purpose: the isolation that matters
 * here is CSS, and an open root is what makes the card inspectable at all — by
 * devtools, by an accessibility snapshot, by a test. Nothing secret lives inside
 * it (a page script could already delete the host element), while a closed root
 * hides the one piece of app UI in this document from every debugging tool.
 *
 * ## Failure is not fatal
 *
 * Every DOM operation is wrapped by the caller, and this module never throws on a
 * state it did not expect (no release, a page that navigated mid-render): a
 * toast is the least important thing in the app and must never be the reason the
 * music page breaks.
 */
import type { UpdateState, UpdateToastCommand } from "@lounge/ipc";

import type { UpdateToastView } from "./update-model";

/** Host element id, prefixed so it cannot collide with anything the page ships. */
const HOST_ID = "lounge-update-toast";

/**
 * Above anything the page layers over its player. A fixed element with the
 * largest z-index wins against the page's own chrome without the app having to
 * know a single one of its selectors or stacking values.
 */
const Z_INDEX = 2_147_483_647;

/**
 * Card styles, applied inside the shadow root.
 *
 * `all: initial` on the host is what stops inherited page properties (font
 * stack, colour, `direction`, line height) from arriving: a shadow boundary
 * blocks page *rules* but not inheritance.
 */
const STYLES = `
  :host {
    all: initial;
    position: fixed;
    right: 20px;
    bottom: 20px;
    z-index: ${Z_INDEX};
    display: block;
    width: 336px;
    color: #e7e7ea;
    font: 12px/1.5 ui-sans-serif, system-ui, sans-serif;
    text-align: left;
    contain: layout paint;
  }

  * {
    box-sizing: border-box;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: #17171d;
    border: 1px solid #26262e;
    border-radius: 10px;
    box-shadow: 0 12px 28px rgb(0 0 0 / 45%);
    padding: 12px 14px;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .title {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  .body {
    margin: 0;
    color: #8b8b95;
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  button {
    background: #22222b;
    border: 1px solid #26262e;
    border-radius: 6px;
    color: #e7e7ea;
    cursor: pointer;
    font: inherit;
    padding: 4px 10px;
  }

  button:hover,
  button:focus-visible {
    border-color: #7ad3c3;
    outline: none;
  }

  button:disabled {
    cursor: default;
    opacity: 0.55;
  }

  .primary {
    border-color: #7ad3c3;
    color: #7ad3c3;
  }

  .close {
    margin-left: auto;
    background: none;
    border: 0;
    color: #8b8b95;
    font-size: 14px;
    line-height: 1;
    padding: 2px 5px;
  }

  .close:hover,
  .close:focus-visible {
    color: #e7e7ea;
  }
`;

interface ToastParts {
  readonly body: HTMLElement;
  readonly changelog: HTMLButtonElement;
  readonly close: HTMLButtonElement;
  readonly host: HTMLElement;
  readonly install: HTMLButtonElement;
  readonly title: HTMLElement;
}

export interface UpdateToastLabels {
  readonly close: () => string;
  readonly releaseNotes: () => string;
}

export interface UpdateToastOptions {
  readonly document: Document;
  readonly labels: UpdateToastLabels;
  /** Sends one action to main; the caller logs a rejection. */
  readonly send: (command: UpdateToastCommand) => void;
  /** Subscribes to the pushed update state; returns a disposer. */
  readonly subscribe: (handler: (state: UpdateState) => void) => () => void;
  /** Builds the copy the toast shows for one state. */
  readonly view: (state: UpdateState) => UpdateToastView | undefined;
  readonly warn: (message: string) => void;
}

export interface UpdateToast {
  /** Re-renders the last state, e.g. after a language change. */
  readonly refresh: () => void;
  /** Removes the element and unsubscribes. Safe to call more than once. */
  readonly stop: () => void;
}

/**
 * Builds the card once and returns the parts that later renders touch.
 *
 * Every node is created imperatively and every string is assigned with
 * `textContent`: the version comes over IPC and is validated, but a toast is
 * still not a place to start interpreting markup.
 */
const build = (
  document: Document,
  actions: {
    readonly dismiss: () => void;
    readonly send: (command: UpdateToastCommand) => void;
  }
): ToastParts => {
  const host = document.createElement("div");
  host.id = HOST_ID;

  const root = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = STYLES;

  const card = document.createElement("section");
  card.className = "card";
  card.setAttribute("role", "status");

  const head = document.createElement("div");
  head.className = "head";

  const title = document.createElement("p");
  title.className = "title";

  const close = document.createElement("button");
  close.className = "close";
  close.type = "button";
  close.textContent = "×";
  close.addEventListener("click", actions.dismiss);

  head.append(title, close);

  const body = document.createElement("p");
  body.className = "body";

  const buttons = document.createElement("div");
  buttons.className = "actions";

  const install = document.createElement("button");
  install.className = "primary";
  install.type = "button";
  install.addEventListener("click", () => {
    actions.send({ action: "install" });
  });

  const changelog = document.createElement("button");
  changelog.type = "button";
  changelog.addEventListener("click", () => {
    actions.send({ action: "changelog" });
  });

  buttons.append(install, changelog);
  card.append(head, body, buttons);
  root.append(style, card);

  return { body, changelog, close, host, install, title };
};

/**
 * Starts the toast for one document.
 *
 * The component is created on the first ready state rather than at load, so a
 * session with nothing to announce adds no element to the page at all.
 */
export const startUpdateToast = (options: UpdateToastOptions): UpdateToast => {
  const { document } = options;

  let parts: ToastParts | undefined;
  let shownVersion: string | undefined;
  let dismissed = false;
  let lastState: UpdateState | undefined;

  const remove = (): void => {
    parts?.host.remove();
    parts = undefined;
  };

  const dismiss = (): void => {
    dismissed = true;
    remove();
  };

  const show = (view: UpdateToastView): void => {
    if (parts === undefined) {
      parts = build(document, {
        dismiss,
        send: options.send,
      });
      // `body` can still be missing if a state arrived before the document
      // finished parsing; the document element is then the only host there is.
      (document.body ?? document.documentElement).append(parts.host);
    }
    const closeLabel = options.labels.close();
    parts.close.title = closeLabel;
    parts.close.setAttribute("aria-label", closeLabel);
    parts.changelog.textContent = options.labels.releaseNotes();
    parts.title.textContent = view.title;
    parts.body.textContent = view.body;
    parts.install.textContent = view.primaryLabel;
    parts.install.disabled = view.primaryDisabled;
    parts.changelog.hidden = !view.showChangelog;
  };

  const render = (state: UpdateState): void => {
    lastState = state;
    const { release } = state;

    if (release === null) {
      shownVersion = undefined;
      remove();
      return;
    }

    // A dismissal is final for that version: main keeps pushing the same state
    // (download progress, a settings toggle, a reload) and none of those may
    // resurrect the card.
    if (release.version !== shownVersion) {
      shownVersion = release.version;
      dismissed = false;
    }

    const view = options.view(state);
    if (view === undefined) {
      remove();
      return;
    }
    if (dismissed) {
      return;
    }

    show(view);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && parts !== undefined) {
      dismiss();
    }
  };

  let unsubscribe: (() => void) | null = null;
  try {
    document.addEventListener("keydown", onKeyDown);
    unsubscribe = options.subscribe(render);
  } catch {
    options.warn("update toast could not subscribe");
  }

  return {
    refresh: () => {
      if (lastState !== undefined) {
        render(lastState);
      }
    },
    stop: () => {
      unsubscribe?.();
      unsubscribe = null;
      document.removeEventListener("keydown", onKeyDown);
      remove();
    },
  };
};
