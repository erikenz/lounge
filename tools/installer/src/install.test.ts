import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

/**
 * Integration tests for the root `install.sh`.
 *
 * The script is run with `/bin/sh` and a `PATH` whose first entry holds fake
 * `curl`, `sudo`, `apt-get` and `pacman` commands. Every network call and
 * package-manager invocation is therefore observable and reversible: no test
 * reaches GitHub or the host's package manager.
 */

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const INSTALL_SCRIPT = path.join(REPO_ROOT, "install.sh");
const RELEASE_TAG = "v1.2.3";
const RELEASE_VERSION = "1.2.3";
const API_LATEST_URL =
  "https://api.github.com/repos/erikenz/lounge/releases/latest";
const RELEASE_BASE_URL = `https://github.com/erikenz/lounge/releases/download/${RELEASE_TAG}`;

const ASSET_CONTENT: Readonly<Record<string, string>> = {
  "lounge-music-x86_64.AppImage": "music appimage payload\n",
  "lounge-watch-x86_64.AppImage": "watch appimage payload\n",
  "lounge-music-1.2.3-amd64.deb": "music deb payload\n",
  "lounge-watch-1.2.3-amd64.deb": "watch deb payload\n",
  "lounge-music-1.2.3-x64.pacman": "music pacman payload\n",
  "lounge-watch-1.2.3-x64.pacman": "watch pacman payload\n",
};

const FAKE_CURL = `#!/bin/sh
out=""
url=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o)
      out=$2
      shift 2
      ;;
    http://* | https://*)
      url=$1
      shift
      ;;
    *)
      shift
      ;;
  esac
done
printf '%s\\n' "$url" >> "$FAKE_LOG"
case "$url" in
  https://api.github.com/repos/erikenz/lounge/releases/*)
    if [ "$FAKE_API_FAIL" = "1" ]; then
      exit 22
    fi
    cp "$FAKE_RELEASE_JSON" "$out"
    ;;
  https://raw.githubusercontent.com/*)
    if [ "$FAKE_ICON_FAIL" = "1" ]; then
      exit 22
    fi
    cp "$FAKE_ICON" "$out"
    ;;
  *)
    name=$(basename "$url")
    if [ ! -f "$FAKE_ASSETS/$name" ]; then
      exit 22
    fi
    cp "$FAKE_ASSETS/$name" "$out"
    ;;
esac
`;

const FAKE_SUDO = `#!/bin/sh
printf 'sudo %s\\n' "$*" >> "$FAKE_LOG"
exec "$@"
`;

const FAKE_APT_GET = `#!/bin/sh
printf 'apt-get %s\\n' "$*" >> "$FAKE_LOG"
`;

const FAKE_PACMAN = `#!/bin/sh
printf 'pacman %s\\n' "$*" >> "$FAKE_LOG"
`;

interface FixtureOptions {
  readonly assets?: readonly string[];
  readonly includeSumsAsset?: boolean;
  readonly sumsContent?: string;
  readonly apiFails?: boolean;
  readonly iconFails?: boolean;
}

interface Fixture {
  readonly root: string;
  readonly home: string;
  readonly logPath: string;
  readonly env: NodeJS.ProcessEnv;
}

interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const tempDirs: string[] = [];

const writeExecutable = (filePath: string, content: string): void => {
  writeFileSync(filePath, content);
  chmodSync(filePath, 0o755);
};

const createFixture = (options: FixtureOptions = {}): Fixture => {
  const root = mkdtempSync(path.join(tmpdir(), "lounge-install-test-"));
  tempDirs.push(root);

  const home = path.join(root, "home");
  const binDir = path.join(root, "bin");
  const assetsDir = path.join(root, "assets");
  const tmpDir = path.join(root, "tmp");
  const logPath = path.join(root, "log.txt");
  const releaseJsonPath = path.join(root, "release.json");
  const iconPath = path.join(root, "icon.png");

  for (const dir of [home, binDir, assetsDir, tmpDir]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(logPath, "");
  writeFileSync(iconPath, "fake png icon\n");

  const assetNames = options.assets ?? Object.keys(ASSET_CONTENT);
  const sumsLines: string[] = [];
  for (const name of assetNames) {
    const content = ASSET_CONTENT[name];
    if (content === undefined) {
      throw new Error(`unknown test asset: ${name}`);
    }
    writeFileSync(path.join(assetsDir, name), content);
    const hash = createHash("sha256").update(content).digest("hex");
    sumsLines.push(`${hash}  ./${name}`);
  }

  const includeSumsAsset = options.includeSumsAsset !== false;
  if (includeSumsAsset) {
    writeFileSync(
      path.join(assetsDir, "SHA256SUMS"),
      options.sumsContent ?? `${sumsLines.join("\n")}\n`
    );
  }

  const releaseAssets = assetNames.map((name) => ({
    name,
    browser_download_url: `${RELEASE_BASE_URL}/${name}`,
  }));
  if (includeSumsAsset) {
    releaseAssets.push({
      name: "SHA256SUMS",
      browser_download_url: `${RELEASE_BASE_URL}/SHA256SUMS`,
    });
  }
  writeFileSync(
    releaseJsonPath,
    JSON.stringify({ tag_name: RELEASE_TAG, assets: releaseAssets })
  );

  writeExecutable(path.join(binDir, "curl"), FAKE_CURL);
  writeExecutable(path.join(binDir, "sudo"), FAKE_SUDO);
  writeExecutable(path.join(binDir, "apt-get"), FAKE_APT_GET);
  writeExecutable(path.join(binDir, "pacman"), FAKE_PACMAN);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    TMPDIR: tmpDir,
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    PATH: `${binDir}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    FAKE_LOG: logPath,
    FAKE_ASSETS: assetsDir,
    FAKE_RELEASE_JSON: releaseJsonPath,
    FAKE_ICON: iconPath,
    FAKE_API_FAIL: options.apiFails === true ? "1" : "0",
    FAKE_ICON_FAIL: options.iconFails === true ? "1" : "0",
  };

  return { root, home, logPath, env };
};

const runInstall = (fixture: Fixture, args: readonly string[]): RunResult => {
  const result = spawnSync("/bin/sh", [INSTALL_SCRIPT, ...args], {
    encoding: "utf-8",
    env: fixture.env,
    input: "",
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
};

const logLines = (fixture: Fixture): string[] =>
  readFileSync(fixture.logPath, "utf-8")
    .split("\n")
    .filter((line) => line.length > 0);

const expectSuccess = (result: RunResult): void => {
  expect(result.status, result.stderr).toBe(0);
};

const appImagePath = (home: string, appId: string): string =>
  path.join(home, ".local", "bin", appId);

const desktopPath = (home: string, appId: string): string =>
  path.join(home, ".local", "share", "applications", `${appId}.desktop`);

// `install.sh` is Linux-only by design (it refuses Darwin and Windows); these
// integration tests need POSIX `/bin/sh`, Linux `uname`, and Linux packages.
describe.skipIf(process.platform !== "linux")("install.sh", () => {
  afterEach(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { force: true, recursive: true });
    }
    tempDirs.length = 0;
  });

  it("prints usage on --help without touching the network", () => {
    const fixture = createFixture();
    const result = runInstall(fixture, ["--help"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage: sh install.sh <music|watch>");
    expect(logLines(fixture)).toStrictEqual([]);
  });

  const usageCases: readonly (readonly [readonly string[], string])[] = [
    [[], "missing app"],
    [["music", "--bogus"], "unknown option: --bogus"],
    [["notanapp"], "unexpected argument: notanapp"],
    [["music", "--format", "rpm"], "unknown format: rpm"],
    [
      ["music", "--system", "--format", "deb"],
      "--system and --format cannot be combined",
    ],
    [
      ["music", "--format", "deb", "--dir", "/tmp/apps"],
      "--dir only applies to AppImage installs",
    ],
    [["music", "--version", "1.0;rm"], "invalid version: v1.0;rm"],
    [["music", "--dir"], "--dir needs a value"],
  ];

  it.each(usageCases)("rejects %j with a usage error", (args, message) => {
    const fixture = createFixture();
    const result = runInstall(fixture, args);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain(message);
    expect(logLines(fixture)).toStrictEqual([]);
  });

  it("installs the latest AppImage, verifies its checksum, and writes a desktop entry", () => {
    const fixture = createFixture();
    const result = runInstall(fixture, ["music", "--yes"]);
    expectSuccess(result);

    const binary = appImagePath(fixture.home, "lounge-music");

    expect(readFileSync(binary, "utf-8")).toBe(
      ASSET_CONTENT["lounge-music-x86_64.AppImage"]
    );
    expect((statSync(binary).mode % 0o1000).toString(8)).toBe("755");

    const desktop = readFileSync(
      desktopPath(fixture.home, "lounge-music"),
      "utf-8"
    );

    expect(desktop).toBe(
      [
        "[Desktop Entry]",
        "Type=Application",
        "Name=Lounge Music",
        "Comment=YouTube Music desktop app",
        `Exec=${binary} %U`,
        "Icon=lounge-music",
        "Terminal=false",
        "Categories=Audio;AudioVideo;",
        "StartupWMClass=com.loungemusic.app",
        "",
      ].join("\n")
    );

    const icon = path.join(
      fixture.home,
      ".local",
      "share",
      "icons",
      "hicolor",
      "512x512",
      "apps",
      "lounge-music.png"
    );

    expect(readFileSync(icon, "utf-8")).toBe("fake png icon\n");

    const log = logLines(fixture);

    expect(log).toContain(API_LATEST_URL);
    expect(log).toContain(`${RELEASE_BASE_URL}/lounge-music-x86_64.AppImage`);
    expect(log).toContain(`${RELEASE_BASE_URL}/SHA256SUMS`);
    expect(log).toContain(
      `https://raw.githubusercontent.com/erikenz/lounge/${RELEASE_TAG}/apps/music/assets/icon.png`
    );
    expect(result.stdout).toContain(
      `Installed Lounge Music ${RELEASE_VERSION} to ${binary}`
    );
    expect(result.stderr).toContain("is not on PATH");
  });

  it("installs watch into a custom directory with spaces", () => {
    const fixture = createFixture();
    const customDir = path.join(fixture.root, "Lounge Apps");
    const result = runInstall(fixture, ["watch", "--dir", customDir, "--yes"]);
    expectSuccess(result);

    const binary = path.join(customDir, "lounge-watch");

    expect(readFileSync(binary, "utf-8")).toBe(
      ASSET_CONTENT["lounge-watch-x86_64.AppImage"]
    );

    const desktop = readFileSync(
      desktopPath(fixture.home, "lounge-watch"),
      "utf-8"
    );

    expect(desktop).toContain(`Exec="${binary}" %U`);
    expect(desktop).toContain("Name=Lounge Watch");
    expect(desktop).toContain("Categories=AudioVideo;");
    expect(desktop).toContain("StartupWMClass=com.loungewatch.app");
    expect(logLines(fixture)).toContain(
      `${RELEASE_BASE_URL}/lounge-watch-x86_64.AppImage`
    );
  });

  it("prints the plan on --dry-run without downloading or confirming", () => {
    const fixture = createFixture();
    const result = runInstall(fixture, ["music", "--dry-run"]);
    expectSuccess(result);

    const binary = appImagePath(fixture.home, "lounge-music");

    expect(result.stdout).toContain("Lounge installer (dry run)");
    expect(result.stdout).toContain("Artifact: lounge-music-x86_64.AppImage");
    expect(result.stdout).toContain(
      `URL:      ${RELEASE_BASE_URL}/lounge-music-x86_64.AppImage`
    );
    expect(result.stdout).toContain(`Install:  ${binary}`);
    expect(logLines(fixture)).toStrictEqual([API_LATEST_URL]);
    expect(existsSync(path.join(fixture.home, ".local", "bin"))).toBe(false);
  });

  it("refuses to install when the checksum does not match", () => {
    const fixture = createFixture({
      sumsContent: `${"0".repeat(64)}  ./lounge-music-x86_64.AppImage\n`,
    });
    const result = runInstall(fixture, ["music", "--yes"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "checksum mismatch for lounge-music-x86_64.AppImage"
    );
    expect(existsSync(appImagePath(fixture.home, "lounge-music"))).toBe(false);
    expect(existsSync(desktopPath(fixture.home, "lounge-music"))).toBe(false);
  });

  it("refuses to install when the release has no SHA256SUMS asset", () => {
    const fixture = createFixture({ includeSumsAsset: false });
    const result = runInstall(fixture, ["music", "--yes"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("does not publish SHA256SUMS");
    expect(existsSync(appImagePath(fixture.home, "lounge-music"))).toBe(false);
    expect(logLines(fixture)).toHaveLength(1);
  });

  it("refuses an artifact missing from SHA256SUMS", () => {
    const fixture = createFixture({
      sumsContent: "abc  ./other-file.AppImage\n",
    });
    const result = runInstall(fixture, ["music", "--yes"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "SHA256SUMS has no entry for lounge-music-x86_64.AppImage"
    );
    expect(existsSync(appImagePath(fixture.home, "lounge-music"))).toBe(false);
  });

  it("installs the deb through apt-get with --system", () => {
    const fixture = createFixture();
    const result = runInstall(fixture, ["music", "--system", "--yes"]);
    expectSuccess(result);

    const log = logLines(fixture);

    expect(log).toContain(
      `${RELEASE_BASE_URL}/lounge-music-${RELEASE_VERSION}-amd64.deb`
    );
    expect(
      log.some((line) =>
        /apt-get install -y .*lounge-music-1\.2\.3-amd64\.deb$/u.test(line)
      )
    ).toBe(true);
    expect(
      log.some((line) => line.includes("lounge-music-x86_64.AppImage"))
    ).toBe(false);
    expect(existsSync(appImagePath(fixture.home, "lounge-music"))).toBe(false);
    expect(result.stdout).toContain(
      `Installed Lounge Music ${RELEASE_VERSION}`
    );
  });

  it("installs the pacman package with --format pacman", () => {
    const fixture = createFixture();
    const result = runInstall(fixture, [
      "watch",
      "--format",
      "pacman",
      "--yes",
    ]);
    expectSuccess(result);

    const log = logLines(fixture);

    expect(log).toContain(
      `${RELEASE_BASE_URL}/lounge-watch-${RELEASE_VERSION}-x64.pacman`
    );
    expect(
      log.some((line) =>
        /pacman -U --noconfirm .*lounge-watch-1\.2\.3-x64\.pacman$/u.test(line)
      )
    ).toBe(true);
    expect(
      log.some((line) => line.includes("lounge-watch-x86_64.AppImage"))
    ).toBe(false);
  });

  it("resolves a pinned version by tag", () => {
    const fixture = createFixture();
    const result = runInstall(fixture, [
      "music",
      "--version",
      "v1.2.3",
      "--yes",
    ]);
    expectSuccess(result);

    const log = logLines(fixture);

    expect(log).toContain(
      "https://api.github.com/repos/erikenz/lounge/releases/tags/v1.2.3"
    );
    expect(log).not.toContain(API_LATEST_URL);
    expect(result.stdout).toContain(
      `Installed Lounge Music ${RELEASE_VERSION}`
    );
  });

  it("reports release lookup failures with the API URL", () => {
    const fixture = createFixture({ apiFails: true });
    const result = runInstall(fixture, ["music", "--yes"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      `could not fetch release metadata from ${API_LATEST_URL}`
    );
    expect(existsSync(path.join(fixture.home, ".local", "bin"))).toBe(false);
  });

  it("fails clearly when no asset matches the platform", () => {
    const fixture = createFixture({ assets: ["lounge-watch-x86_64.AppImage"] });
    const result = runInstall(fixture, ["music", "--yes"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      `no appimage asset for Lounge Music ${RELEASE_VERSION}`
    );
    expect(logLines(fixture)).toStrictEqual([API_LATEST_URL]);
  });

  it("still installs the AppImage when the optional icon download fails", () => {
    const fixture = createFixture({ iconFails: true });
    const result = runInstall(fixture, ["music", "--yes"]);
    expectSuccess(result);

    expect(existsSync(appImagePath(fixture.home, "lounge-music"))).toBe(true);
    expect(
      existsSync(
        path.join(
          fixture.home,
          ".local",
          "share",
          "icons",
          "hicolor",
          "512x512",
          "apps",
          "lounge-music.png"
        )
      )
    ).toBe(false);
  });
});
