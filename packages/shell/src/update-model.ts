/**
 * Pure copy and action rules for the update toast and the settings card.
 *
 * Both surfaces render the same `UpdateState`; keeping the wording and the
 * enable/disable decisions here means they cannot drift apart, and the rules
 * are testable without a DOM.
 */
import type { UpdateState } from "@lounge/ipc";

export type UpdateTone = "error" | "normal" | "ready";

export interface UpdateStatusView {
  readonly text: string;
  readonly tone: UpdateTone;
}

const percentSuffix = (percent: number | null): string =>
  percent === null ? "" : ` (${Math.round(percent)}%)`;

/** The status line the settings card shows under the installed version. */
export const updateStatusView = (state: UpdateState): UpdateStatusView => {
  if (!state.canUpdate) {
    return {
      text: "In-app updates are for AppImage, signed macOS and Windows builds. Please update this install through your package manager or GitHub Releases.",
      tone: "normal",
    };
  }

  switch (state.status) {
    case "idle": {
      return { text: "Not checked yet.", tone: "normal" };
    }
    case "checking": {
      return { text: "Checking for updates…", tone: "normal" };
    }
    case "up-to-date": {
      return {
        text: `Version ${state.currentVersion} is up to date.`,
        tone: "normal",
      };
    }
    case "available": {
      const version = state.release?.version;
      return {
        text:
          version === undefined
            ? "An update is available."
            : `Version ${version} is available.`,
        tone: "ready",
      };
    }
    case "downloading": {
      const version = state.release?.version ?? "the update";
      return {
        text: `Downloading version ${version}…${percentSuffix(state.progressPercent)}`,
        tone: "ready",
      };
    }
    case "installing": {
      const version = state.release?.version ?? "the update";
      return {
        text: `Installing version ${version} and restarting…`,
        tone: "ready",
      };
    }
    case "error": {
      return {
        text: `Update failed: ${state.error ?? "unknown error"}`,
        tone: "error",
      };
    }
    default: {
      state.status satisfies never;
      return { text: "", tone: "normal" };
    }
  }
};

/** Whether the settings card shows its download-and-install button. */
export const showInstallAction = (state: UpdateState): boolean =>
  state.canUpdate &&
  state.release !== null &&
  (state.status === "available" || state.status === "error");

/** The download-and-install button's label. */
export const installActionLabel = (state: UpdateState): string =>
  state.status === "error" ? "Retry download" : "Download & install";

/** Whether the manual check button is clickable right now. */
export const canCheckNow = (state: UpdateState): boolean =>
  state.canUpdate &&
  state.status !== "checking" &&
  state.status !== "downloading" &&
  state.status !== "installing";

/** The manual check button's label. */
export const checkButtonLabel = (state: UpdateState): string =>
  state.status === "checking" ? "Checking…" : "Check for updates";

export interface UpdateToastView {
  readonly body: string;
  readonly primaryDisabled: boolean;
  readonly primaryLabel: string;
  readonly showChangelog: boolean;
  readonly title: string;
}

/**
 * What the corner toast announces, or `undefined` when it has nothing to show.
 *
 * Only a found release produces a toast: a failed background check stays in
 * settings, since an offline launch is ordinary and the manual button is the
 * recovery path.
 */
export const updateToastView = (
  state: UpdateState,
  appName: string
): UpdateToastView | undefined => {
  const { release } = state;
  if (!state.canUpdate || release === null) {
    return undefined;
  }

  switch (state.status) {
    case "available": {
      return {
        body: `${appName} ${release.version} is available. Downloading installs it and restarts the app.`,
        primaryDisabled: false,
        primaryLabel: "Download & install",
        showChangelog: true,
        title: "Update available",
      };
    }
    case "downloading": {
      const percent = state.progressPercent;
      const label =
        percent === null
          ? "Downloading…"
          : `Downloading ${Math.round(percent)}%`;
      return {
        body: `Downloading ${appName} ${release.version}…${percent === null ? "" : ` ${Math.round(percent)}%`}`,
        primaryDisabled: true,
        primaryLabel: label,
        showChangelog: false,
        title: "Downloading update",
      };
    }
    case "installing": {
      return {
        body: `${appName} ${release.version} is installing. The app will restart.`,
        primaryDisabled: true,
        primaryLabel: "Restarting…",
        showChangelog: false,
        title: "Installing update",
      };
    }
    case "error": {
      return {
        body:
          state.error === null
            ? `${appName} ${release.version} could not be installed.`
            : `${appName} ${release.version}: ${state.error}`,
        primaryDisabled: false,
        primaryLabel: "Retry",
        showChangelog: true,
        title: "Update failed",
      };
    }
    case "checking":
    case "idle":
    case "up-to-date": {
      return undefined;
    }
    default: {
      state.status satisfies never;
      return undefined;
    }
  }
};
