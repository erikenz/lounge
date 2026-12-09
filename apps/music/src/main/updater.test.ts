/**
 * The updater's two pure decisions: is this feed the one we asked for, and where
 * is the feed for this artifact.
 *
 * The module under test is Electron glue around `electron-updater`, so both are
 * faked here: nothing in this file touches the network, a window or a package.
 * What is asserted is exactly what #47 needs — a feed signed by another key, or
 * changed after signing, does not verify — and that the URL builder points at the
 * document beside the artifacts rather than at a second copy of the feed.
 */
import { generateKeyPairSync, sign } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { isPackaged: false } }));
vi.mock("electron-updater", () => ({ autoUpdater: { on: () => null } }));

const { feedUrlFor, verifyFeedSignature } = await import("./updater");

/** A key pair standing in for the release key a maintainer would generate. */
const releaseKey = generateKeyPairSync("ed25519");

/** A second key, so a signature by the wrong one can be tried. */
const otherKey = generateKeyPairSync("ed25519");

const exportedKey = (pair: typeof releaseKey): string =>
  pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");

const RELEASE_KEY = exportedKey(releaseKey);

/** A feed document, as `electron-updater` would read it. */
const FEED = Buffer.from(
  "version: 0.8.0\nfiles:\n  - url: lounge-music-x86_64.AppImage\n    sha512: abc\n"
);

const signedFeed = (feed: Buffer = FEED): Buffer =>
  sign(null, feed, releaseKey.privateKey);

describe("verifyFeedSignature", () => {
  it("accepts a feed signed by the pinned key", () => {
    expect(verifyFeedSignature(RELEASE_KEY, FEED, signedFeed())).toBe(true);
  });

  it("refuses a feed that changed after it was signed", () => {
    const tampered = Buffer.from(
      FEED.toString().replace("0.8.0", "0.9.0"),
      "utf-8"
    );

    expect(verifyFeedSignature(RELEASE_KEY, tampered, signedFeed())).toBe(
      false
    );
  });

  it("refuses a signature made by another key", () => {
    const foreign = sign(null, FEED, otherKey.privateKey);

    expect(verifyFeedSignature(RELEASE_KEY, FEED, foreign)).toBe(false);
    expect(verifyFeedSignature(exportedKey(otherKey), FEED, foreign)).toBe(
      true
    );
  });

  it("refuses everything while no key is pinned", () => {
    expect(verifyFeedSignature("", FEED, signedFeed())).toBe(false);
  });

  it("refuses a pin that is not a public key and a signature of the wrong shape", () => {
    expect(verifyFeedSignature("not a key", FEED, signedFeed())).toBe(false);
    expect(verifyFeedSignature(RELEASE_KEY, FEED, Buffer.alloc(8))).toBe(false);
  });
});

describe("feedUrlFor", () => {
  it("points at the feed in the release the artifact came from", () => {
    expect(
      feedUrlFor(
        "https://github.com/erikenz/lounge/releases/download/v0.8.0/lounge-music-x86_64.AppImage"
      )
    ).toBe(
      "https://github.com/erikenz/lounge/releases/download/v0.8.0/latest-linux.yml"
    );
  });

  it("keeps the directory it was given, not the artifact name", () => {
    expect(
      feedUrlFor(
        "https://updates.example.test/lounge/0.8.0/lounge-music.AppImage"
      )
    ).toBe("https://updates.example.test/lounge/0.8.0/latest-linux.yml");
  });
});
