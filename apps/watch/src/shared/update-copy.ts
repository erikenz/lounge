import { t } from "@lounge/i18n";
import type { UpdateState } from "@lounge/ipc";
import type {
  UpdateStatusView,
  UpdateToastView,
} from "@lounge/shell/update-model";

const APP_NAME = "Lounge Watch";

/** The status line the watch settings card shows for an update state. */
export const watchUpdateStatusView = (state: UpdateState): UpdateStatusView => {
  if (!state.canUpdate) {
    return { text: t("update.unavailable"), tone: "normal" };
  }

  switch (state.status) {
    case "idle": {
      return { text: t("update.idle"), tone: "normal" };
    }
    case "checking": {
      return { text: t("update.checking"), tone: "normal" };
    }
    case "up-to-date": {
      return {
        text: t("update.upToDate", { version: state.currentVersion }),
        tone: "normal",
      };
    }
    case "available": {
      const version = state.release?.version;
      return {
        text:
          version === undefined
            ? t("update.availableFallback")
            : t("update.available", { version }),
        tone: "ready",
      };
    }
    case "downloading": {
      const version = state.release?.version ?? "?";
      const percent = state.progressPercent;
      return {
        text:
          percent === null
            ? t("update.downloading", { version })
            : t("update.downloadingProgress", {
                percent: Math.round(percent),
                version,
              }),
        tone: "ready",
      };
    }
    case "installing": {
      const version = state.release?.version ?? "?";
      return {
        text: t("update.installing", { version }),
        tone: "ready",
      };
    }
    case "error": {
      return {
        text: t("update.error", {
          error: state.error ?? "unknown error",
        }),
        tone: "error",
      };
    }
    default: {
      state.status satisfies never;
      return { text: "", tone: "normal" };
    }
  }
};

/** What the watch update toast shows, or `undefined` when hidden. */
export const watchUpdateToastView = (
  state: UpdateState
): UpdateToastView | undefined => {
  const { release } = state;
  if (!state.canUpdate || release === null) {
    return undefined;
  }

  switch (state.status) {
    case "available": {
      return {
        body: t("update.toast.availableBody", {
          app: APP_NAME,
          version: release.version,
        }),
        primaryDisabled: false,
        primaryLabel: t("update.toast.downloadAndInstall"),
        showChangelog: true,
        title: t("update.toast.availableTitle"),
      };
    }
    case "downloading": {
      const percent = state.progressPercent;
      return {
        body:
          percent === null
            ? t("update.toast.downloadingBody", {
                app: APP_NAME,
                version: release.version,
              })
            : t("update.toast.downloadingBodyProgress", {
                app: APP_NAME,
                percent: Math.round(percent),
                version: release.version,
              }),
        primaryDisabled: true,
        primaryLabel:
          percent === null
            ? t("update.toast.downloadingLabel")
            : t("update.toast.downloadingLabelProgress", {
                percent: Math.round(percent),
              }),
        showChangelog: false,
        title: t("update.toast.downloadingTitle"),
      };
    }
    case "installing": {
      return {
        body: t("update.toast.installingBody", {
          app: APP_NAME,
          version: release.version,
        }),
        primaryDisabled: true,
        primaryLabel: t("update.toast.installingLabel"),
        showChangelog: false,
        title: t("update.toast.installingTitle"),
      };
    }
    case "error": {
      return {
        body:
          state.error === null
            ? t("update.toast.errorFallback", {
                app: APP_NAME,
                version: release.version,
              })
            : t("update.toast.errorBody", {
                app: APP_NAME,
                error: state.error,
                version: release.version,
              }),
        primaryDisabled: false,
        primaryLabel: t("update.toast.retry"),
        showChangelog: true,
        title: t("update.toast.errorTitle"),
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

export const updateToastLabels = (): {
  readonly close: () => string;
  readonly releaseNotes: () => string;
} => ({
  close: () => t("update.toast.dismiss"),
  releaseNotes: () => t("update.toast.releaseNotes"),
});
