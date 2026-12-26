import { describe, expect, it } from "vitest";

import {
  aboutDialogOptions,
  OPEN_REPOSITORY_BUTTON,
  OPEN_SPONSORBLOCK_BUTTON,
} from "./about";

const about = {
  name: "Lounge Music",
  repository: "https://github.com/erikenz/lounge",
  version: "1.2.3",
};

describe(aboutDialogOptions, () => {
  it("names the app and shows its version and repository", () => {
    const options = aboutDialogOptions(about);

    expect(options.title).toBe("About Lounge Music");
    expect(options.message).toBe("Lounge Music");
    expect(options.detail).toContain("1.2.3");
    expect(options.detail).toContain("https://github.com/erikenz/lounge");
    expect(options.detail).toContain("SponsorBlock");
    expect(options.detail).toContain("GPL-3.0");
  });

  it("opens the repository and SponsorBlock pages from their buttons", () => {
    const options = aboutDialogOptions(about);

    expect(options.buttons?.[OPEN_REPOSITORY_BUTTON]).toBe("Open repository");
    expect(options.buttons?.[OPEN_SPONSORBLOCK_BUTTON]).toBe(
      "SponsorBlock on GitHub"
    );
  });

  it("closes by default, so no stray click opens a browser", () => {
    const options = aboutDialogOptions(about);

    expect(options.buttons?.[2]).toBe("Close");
    expect(options.defaultId).toBe(2);
    expect(options.cancelId).toBe(2);
  });
});
