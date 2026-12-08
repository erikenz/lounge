/**
 * Capability declarations: what a plugin says it does, and the one warning that
 * comes with the only capability that carries breakage risk.
 *
 * Declaring a capability is a LABELLING decision, not an enforcement mechanism:
 * nothing here gates anything at runtime. The app reads the declaration to warn
 * the user, the docs derive from it, and code review is what keeps a declaration
 * honest. A plugin that injects and does not declare it is a review failure, not
 * a sandbox escape (see `docs/DECISIONS.md` entry 12).
 */
import { PluginKitError } from "./errors";
import type { PluginCapabilities, PluginDefinition } from "./types";

/**
 * The one text a DOM-injecting plugin is labelled with, wherever it is shown.
 *
 * It says what the plugin does, what it costs, and where to go when the cost is
 * paid. One constant, so the settings window, the docs and a future plugin list
 * cannot drift into three different promises.
 */
export const INJECTION_WARNING =
  "Injects into the page — more likely to break when YouTube changes. If it breaks, open an issue at https://github.com/erikenz/lounge/issues";

/**
 * Keys `capabilities` may carry, one per known capability.
 *
 * Adding a capability is adding a key to {@link PluginCapabilities} and to this
 * list — no restructuring of the definition, no churn in the settings surface.
 */
const KNOWN_CAPABILITY_KEYS: readonly string[] = ["dom"];

/**
 * Throws when a definition declares a capability the contract does not know.
 *
 * A typo (`{ DOM: true }`) must not silently read as "no injection", which is
 * exactly what an ignored unknown key would do: the plugin would inject and be
 * labelled plain. Fail loudly at registration instead.
 */
export const assertKnownCapabilities = (
  definition: PluginDefinition
): PluginCapabilities => {
  const capabilities = definition.capabilities ?? {};

  for (const key of Object.keys(capabilities)) {
    if (!KNOWN_CAPABILITY_KEYS.includes(key)) {
      throw new PluginKitError(
        "unknown-capability",
        `Plugin "${definition.id}" declares an unknown capability "${key}" (known: ${KNOWN_CAPABILITY_KEYS.join(", ")})`
      );
    }
  }

  return capabilities;
};

/**
 * True when the plugin declares DOM injection into the YouTube page.
 *
 * Absent capabilities (and an explicit `dom: false`) mean no injection: declared
 * is the only thing that counts, so a plugin cannot end up labelled injecting by
 * accident.
 */
export const injectsIntoPage = (definition: PluginDefinition): boolean =>
  definition.capabilities?.dom === true;
