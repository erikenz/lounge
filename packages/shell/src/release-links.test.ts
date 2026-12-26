import { describe, expect, it } from "vitest";

import { changelogUrl, releasesUrl } from "./release-links";

const repository = "https://github.com/erikenz/lounge";

describe(changelogUrl, () => {
  it("points at the release tag for the version", () => {
    expect(changelogUrl(repository, "0.6.0")).toBe(
      "https://github.com/erikenz/lounge/releases/tag/v0.6.0"
    );
  });

  it("does not double the slash when the repository has one", () => {
    expect(changelogUrl(`${repository}/`, "0.6.1")).toBe(
      "https://github.com/erikenz/lounge/releases/tag/v0.6.1"
    );
  });

  it("keeps a prerelease version intact", () => {
    expect(changelogUrl(repository, "1.0.0-rc.2")).toBe(
      "https://github.com/erikenz/lounge/releases/tag/v1.0.0-rc.2"
    );
  });
});

describe(releasesUrl, () => {
  it("points at the repository's releases page", () => {
    expect(releasesUrl(repository)).toBe(
      "https://github.com/erikenz/lounge/releases"
    );
  });

  it("does not double the slash when the repository has one", () => {
    expect(releasesUrl(`${repository}/`)).toBe(
      "https://github.com/erikenz/lounge/releases"
    );
  });
});
