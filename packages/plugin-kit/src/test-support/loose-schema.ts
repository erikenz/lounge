/**
 * A permissive `ConfigSchemaLike` for tests that are not about validation.
 *
 * Every plugin definition needs a schema now, so a test that writes plugin
 * config has to supply one; this accepts any JSON value so the test can write
 * whatever its subject is about (a path, a round-trip, a clamp).
 */
import { toJsonValue } from "@lounge/store";

import type { ConfigSchemaLike } from "../types";

export const looseSchema: ConfigSchemaLike = {
  safeParse: (value) => {
    const data = toJsonValue(value);
    return data === undefined ? { success: false } : { success: true, data };
  },
};
