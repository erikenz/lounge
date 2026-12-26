/**
 * Every string the page-world UI renders, resolved through `@lounge/i18n` at
 * install time and passed into the self-contained page script as data.
 */
import { t } from "@lounge/i18n";

export interface WatchLaterPageStrings {
  readonly button: {
    readonly remove: string;
    readonly removeFailed: string;
    readonly save: string;
    readonly saveFailed: string;
    readonly signedOut: string;
  };
  readonly filter: {
    readonly all: string;
    readonly inProgress: string;
    readonly label: string;
    readonly unwatched: string;
    readonly watched: string;
  };
  readonly row: {
    readonly inProgress: string;
    readonly percent: string;
    readonly saved: string;
    readonly title: string;
    readonly unwatched: string;
    readonly watched: string;
  };
  readonly search: {
    readonly clear: string;
    readonly label: string;
    readonly placeholder: string;
  };
  readonly status: {
    readonly emptyPage: string;
    readonly failed: string;
    readonly lastError: string;
    readonly mirrored: string;
    readonly mirroredOf: string;
    readonly signedOut: string;
  };
  readonly sync: {
    readonly now: string;
    readonly progress: string;
    readonly reconciling: string;
    readonly running: string;
  };
}

export const readPageStrings = (): WatchLaterPageStrings => ({
  button: {
    remove: t("plugins.watchLater.button.remove"),
    removeFailed: t("plugins.watchLater.button.removeFailed"),
    save: t("plugins.watchLater.button.save"),
    saveFailed: t("plugins.watchLater.button.saveFailed"),
    signedOut: t("plugins.watchLater.button.signedOut"),
  },
  filter: {
    all: t("plugins.watchLater.filter.all"),
    inProgress: t("plugins.watchLater.filter.inProgress"),
    label: t("plugins.watchLater.filter.label"),
    unwatched: t("plugins.watchLater.filter.unwatched"),
    watched: t("plugins.watchLater.filter.watched"),
  },
  row: {
    inProgress: t("plugins.watchLater.row.inProgress"),
    percent: t("plugins.watchLater.row.percent"),
    saved: t("plugins.watchLater.row.saved"),
    title: t("plugins.watchLater.row.title"),
    unwatched: t("plugins.watchLater.row.unwatched"),
    watched: t("plugins.watchLater.row.watched"),
  },
  search: {
    clear: t("plugins.watchLater.search.clear"),
    label: t("plugins.watchLater.search.label"),
    placeholder: t("plugins.watchLater.search.placeholder"),
  },
  status: {
    emptyPage: t("plugins.watchLater.status.emptyPage"),
    failed: t("plugins.watchLater.status.failed"),
    lastError: t("plugins.watchLater.status.lastError"),
    mirrored: t("plugins.watchLater.status.mirrored"),
    mirroredOf: t("plugins.watchLater.status.mirroredOf"),
    signedOut: t("plugins.watchLater.status.signedOut"),
  },
  sync: {
    now: t("plugins.watchLater.sync.now"),
    progress: t("plugins.watchLater.sync.progress"),
    reconciling: t("plugins.watchLater.sync.reconciling"),
    running: t("plugins.watchLater.sync.running"),
  },
});
