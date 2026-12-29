/**
 * The About dialog's content.
 *
 * Built as plain data (`MessageBoxOptions`) rather than opened here, so what the
 * dialog says is testable without a display: `index.ts` only supplies the parent
 * and acts on the answer. The version is `app.getVersion()`, the same number the
 * update feed is compared against, so the About entry is also the quickest way
 * to see whether an update landed.
 */
import { t } from "@lounge/i18n";
import type { MessageBoxOptions } from "electron";

export interface AboutInfo {
  readonly name: string;
  /** The GitHub repository, opened by the dialog's first button. */
  readonly repository: string;
  readonly version: string;
}

/** Response index of "Open repository" in {@link aboutDialogOptions}. */
export const OPEN_REPOSITORY_BUTTON = 0;

export const aboutDialogOptions = (info: AboutInfo): MessageBoxOptions => ({
  type: "info",
  title: t("about.title", { name: info.name }),
  message: info.name,
  detail: t("about.detailMusic", {
    version: info.version,
    repository: info.repository,
  }),
  buttons: [t("about.openRepository"), t("about.close")],
  // Opening the browser is the unusual action, so the safe one is the default
  // and is what Escape and the window's close button answer.
  defaultId: 1,
  cancelId: 1,
  noLink: true,
});
