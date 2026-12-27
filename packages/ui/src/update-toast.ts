/**
 * The update toast, as a DOM component inside the host page.
 *
 * `main` pushes update state; when a check finds a newer release this renders
 * one small card in the page's bottom-right corner with the user's
 * download-and-install action, and follows it through download progress into
 * the install. Nothing about it is a window: placement is one `position: fixed`
 * rule, so it lands where it says on every compositor — including native
 * Wayland, where a client cannot place a window at all. Dismissing it removes
 * the element.
 *
 * The component lives in the design-system package (not `@lounge/shell`) so it
 * can share the Lounge shadcn theme; its state/command types are structural, so
 * this leaf package does not import `@lounge/ipc`.
 */
import { LOUNGE_UI_STYLES } from "./generated-styles";

/** Host element id, prefixed so it cannot collide with anything the page ships. */
const HOST_ID = "lounge-update-toast";

/** Above anything the page layers over its player. */
const Z_INDEX = 2_147_483_647;

/** Positioning styles for the shadow host; everything else is shared. */
const STYLES = `
  :host {
    all: initial;
    position: fixed;
    right: 20px;
    bottom: 20px;
    z-index: ${Z_INDEX};
    display: block;
    width: 336px;
    color: var(--foreground);
    font: 12px/1.5 var(--font-sans);
    text-align: left;
    contain: layout paint;
  }

  * {
    box-sizing: border-box;
  }

  ${LOUNGE_UI_STYLES}
`;

export interface UpdateToastView {
  readonly body: string;
  readonly primaryDisabled: boolean;
  readonly primaryLabel: string;
  readonly showChangelog: boolean;
  readonly title: string;
}

export type UpdateToastCommand =
  | { readonly action: "changelog" }
  | { readonly action: "install" };

export interface UpdateToastLabels {
  readonly close: () => string;
  readonly releaseNotes: () => string;
}

export interface UpdateToastState {
  readonly release: { readonly version: string } | null;
}

export interface UpdateToastOptions<State extends UpdateToastState> {
  readonly document: Document;
  readonly labels: UpdateToastLabels;
  /** Sends one action to main; the caller logs a rejection. */
  readonly send: (command: UpdateToastCommand) => void;
  /** Subscribes to the pushed update state; returns a disposer. */
  readonly subscribe: (handler: (state: State) => void) => () => void;
  /** Builds the copy the toast shows for one state. */
  readonly view: (state: State) => UpdateToastView | undefined;
  readonly warn: (message: string) => void;
}

export interface UpdateToast {
  /** Re-renders the last state, e.g. after a language change. */
  readonly refresh: () => void;
  /** Removes the element and unsubscribes. Safe to call more than once. */
  readonly stop: () => void;
}

interface ToastParts {
  readonly body: HTMLElement;
  readonly changelog: HTMLButtonElement;
  readonly close: HTMLButtonElement;
  readonly host: HTMLElement;
  readonly install: HTMLButtonElement;
  readonly title: HTMLElement;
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
  card.className = "lounge-ui-toast lounge-ui-scope";
  card.setAttribute("role", "status");

  const head = document.createElement("div");
  head.className = "lounge-ui-toast-head";

  const title = document.createElement("p");
  title.className = "lounge-ui-toast-title";

  const close = document.createElement("button");
  close.className = "lounge-ui-close";
  close.type = "button";
  close.textContent = "×";
  close.addEventListener("click", actions.dismiss);

  head.append(title, close);

  const body = document.createElement("p");
  body.className = "lounge-ui-toast-body";

  const buttons = document.createElement("div");
  buttons.className = "lounge-ui-toast-actions";

  const install = document.createElement("button");
  install.className = "lounge-ui-button lounge-ui-button--default";
  install.type = "button";
  install.addEventListener("click", () => {
    actions.send({ action: "install" });
  });

  const changelog = document.createElement("button");
  changelog.className = "lounge-ui-button lounge-ui-button--outline";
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
export const startUpdateToast = <State extends UpdateToastState>(
  options: UpdateToastOptions<State>
): UpdateToast => {
  const { document } = options;

  let parts: ToastParts | undefined;
  let shownVersion: string | undefined;
  let dismissed = false;
  let lastState: State | undefined;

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

  const render = (state: State): void => {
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
