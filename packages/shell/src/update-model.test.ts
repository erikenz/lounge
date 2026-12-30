import type { UpdateState } from "@lounge/ipc";
import { describe, expect, it } from "vitest";

import {
  canCheckNow,
  checkButtonLabel,
  installActionLabel,
  showInstallAction,
  updateStatusView,
  updateToastView,
} from "./update-model";

const state = (overrides: Partial<UpdateState> = {}): UpdateState => ({
  canUpdate: true,
  checkOnStart: true,
  currentVersion: "0.10.1",
  error: null,
  progressPercent: null,
  release: null,
  releasesUrl: "https://github.com/erikenz/lounge/releases",
  status: "idle",
  ...overrides,
});

const release = {
  changelogUrl: "https://github.com/erikenz/lounge/releases/tag/v0.11.0",
  version: "0.11.0",
};

describe(updateStatusView, () => {
  it("reports the idle, checking and up-to-date states", () => {
    expect(updateStatusView(state())).toStrictEqual({
      text: "Not checked yet.",
      tone: "normal",
    });
    expect(updateStatusView(state({ status: "checking" })).text).toBe(
      "Checking for updates…"
    );
    expect(updateStatusView(state({ status: "up-to-date" })).text).toBe(
      "Version 0.10.1 is up to date."
    );
  });

  it("names an available update", () => {
    expect(
      updateStatusView(state({ status: "available", release }))
    ).toStrictEqual({ text: "Version 0.11.0 is available.", tone: "ready" });
  });

  it("shows download progress and the installing message", () => {
    expect(
      updateStatusView(
        state({ progressPercent: 42, release, status: "downloading" })
      ).text
    ).toBe("Downloading version 0.11.0… (42%)");
    expect(
      updateStatusView(
        state({ progressPercent: 100, release, status: "installing" })
      ).text
    ).toBe("Installing version 0.11.0 and restarting…");
  });

  it("reports errors and unsupported builds distinctly", () => {
    expect(
      updateStatusView(state({ error: "offline", status: "error" }))
    ).toStrictEqual({ text: "Update failed: offline", tone: "error" });
    expect(updateStatusView(state({ canUpdate: false }))).toStrictEqual({
      text: "In-app updates are for AppImage, signed macOS and Windows builds. Please update this install through your package manager or GitHub Releases.",
      tone: "normal",
    });
  });
});

describe("the settings actions", () => {
  it("offers install only for a found release, with retry after an error", () => {
    expect(showInstallAction(state())).toBe(false);
    expect(showInstallAction(state({ release, status: "available" }))).toBe(
      true
    );
    expect(showInstallAction(state({ release, status: "downloading" }))).toBe(
      false
    );
    expect(
      showInstallAction(state({ error: "offline", release, status: "error" }))
    ).toBe(true);
    expect(installActionLabel(state({ release, status: "available" }))).toBe(
      "Download & install"
    );
    expect(
      installActionLabel(state({ error: "offline", status: "error" }))
    ).toBe("Retry download");
  });

  it("blocks the manual check while a flow is in-flight or unsupported", () => {
    expect(canCheckNow(state())).toBe(true);
    expect(canCheckNow(state({ status: "checking" }))).toBe(false);
    expect(canCheckNow(state({ status: "downloading" }))).toBe(false);
    expect(canCheckNow(state({ status: "installing" }))).toBe(false);
    expect(canCheckNow(state({ canUpdate: false }))).toBe(false);
    expect(checkButtonLabel(state())).toBe("Check for updates");
    expect(checkButtonLabel(state({ status: "checking" }))).toBe("Checking…");
  });
});

describe(updateToastView, () => {
  it("announces an available update with the download-and-install action", () => {
    expect(
      updateToastView(state({ release, status: "available" }), "Lounge Music")
    ).toStrictEqual({
      body: "Lounge Music 0.11.0 is available. Downloading installs it and restarts the app.",
      primaryDisabled: false,
      primaryLabel: "Download & install",
      showChangelog: true,
      title: "Update available",
    });
  });

  it("shows progress while downloading and disables the action", () => {
    const view = updateToastView(
      state({ progressPercent: 37, release, status: "downloading" }),
      "Lounge Music"
    );

    expect(view?.primaryLabel).toBe("Downloading 37%");
    expect(view?.primaryDisabled).toBe(true);
    expect(view?.body).toBe("Downloading Lounge Music 0.11.0… 37%");
    expect(view?.showChangelog).toBe(false);
  });

  it("offers retry after a failed download", () => {
    const view = updateToastView(
      state({ error: "checksum mismatch", release, status: "error" }),
      "Lounge Music"
    );

    expect(view?.title).toBe("Update failed");
    expect(view?.primaryLabel).toBe("Retry");
    expect(view?.body).toContain("checksum mismatch");
  });

  it("stays hidden when no release was found", () => {
    expect(
      updateToastView(state({ status: "checking" }), "Lounge Music")
    ).toBeUndefined();
    expect(
      updateToastView(
        state({ error: "offline", status: "error" }),
        "Lounge Music"
      )
    ).toBeUndefined();
    expect(
      updateToastView(state({ canUpdate: false }), "Lounge Music")
    ).toBeUndefined();
  });
});
