/**
 * The pinned official SponsorBlock Chrome release and the compatibility shim
 * the host prepends to its scripts.
 *
 * Nothing of SponsorBlock is bundled: the user consents, the app downloads this
 * pinned release, verifies its SHA-256 and loads it as a Chromium extension.
 */
import type { WebExtensionSpec } from "@lounge/plugin-kit";

const SHIM = `(() => {
  try {
    const g = globalThis;
    if (typeof g.window === "undefined") {
      g.window = g;
    }
    const c = g.chrome;
    const storage = c ? c.storage : null;
    if (!(storage && storage.local) || storage.sync === storage.local) {
      return;
    }
    try {
      Object.defineProperty(storage, "sync", {
        configurable: true,
        get: () => storage.local,
      });
    } catch (error) {
      void error;
    }
  } catch (error) {
    void error;
  }
})();`;

export const SPONSORBLOCK_PINNED_TAG = "6.1.7";
export const SPONSORBLOCK_SHA256 =
  "7c8e3dc8b5e560b480ae8efdf28f4f1101fce0cc32434562a336a89e4962eda3";

export const sponsorBlockExtension: WebExtensionSpec = {
  assetName: "ChromeExtension.zip",
  installName: "sponsorblock-extension",
  pinnedTag: SPONSORBLOCK_PINNED_TAG,
  releaseUrl:
    "https://api.github.com/repos/ajayyy/SponsorBlock/releases/latest",
  sha256: SPONSORBLOCK_SHA256,
  shim: SHIM,
  shimVersion: 1,
  userAgent: "Lounge Watch",
};
