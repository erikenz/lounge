/**
 * Fails the build when the main bundle's minifier has renamed a value the
 * plugins' serialised page UI depends on.
 *
 * Plugin page UI is shipped with `Function.prototype.toString`: the
 * synced-lyrics layer embeds the @lounge/ui factories' source beside its
 * hooks, and those bodies reference module-scope values by name. A minified
 * bundle renames them (`buildSkeleton` arrived in the page as `j_` live,
 * throwing ReferenceError and killing the whole layer), so the main bundle
 * must keep its real names — `minify: false` in electron.vite.config.ts.
 *
 * This check is the guard rail for that config: if minification is ever
 * re-enabled, the names disappear from `out/main/index.js` and the build
 * fails here instead of failing live in the music page.
 */
// Built as a plain script by the build task; Node's globals arrive untyped.
/* global process */
import { readFileSync } from "node:fs";

const bundlePath = new URL("../out/main/index.js", import.meta.url);
const bundle = readFileSync(bundlePath, "utf-8");

/** The serialized factory set's anchors, with the names the page must see. */
const REQUIRED_NAMES = [
  "buildSkeleton",
  "buildTemplate",
  "asListData",
  "isStringValue",
  "isStringValueList",
  "createSearchSelect",
];

const missing = REQUIRED_NAMES.filter(
  (name) =>
    !bundle.includes(`function ${name}(`) &&
    !bundle.includes(`const ${name} =`) &&
    !bundle.includes(`var ${name} =`)
);

if (missing.length > 0) {
  console.error(
    `[check-serialization-names] main bundle lost serialised names: ${missing.join(", ")}.
The main bundle must not be minified (see electron.vite.config.ts) — plugin page
UI ships those functions' source to the page by name.`
  );
  process.exit(1);
}

console.log("[check-serialization-names] serialised names intact.");
