import { describe, expect, it } from "vitest";

import type { LoungePageRuntime } from "./index";
import { installLoungeUi } from "./page-runtime";

describe(installLoungeUi, () => {
  it("registers the factories and styles on the scope, idempotently", () => {
    const scope: { loungeUi?: LoungePageRuntime } = {};
    const runtime = installLoungeUi(scope);

    expect(scope.loungeUi).toBe(runtime);
    expect(runtime.createButton).toBeTypeOf("function");
    expect(runtime.createInput).toBeTypeOf("function");
    expect(runtime.createSelect).toBeTypeOf("function");
    expect(runtime.createSearchSelect).toBeTypeOf("function");
    expect(runtime.createMultiSearchSelect).toBeTypeOf("function");
    expect(runtime.styles).toContain(".lounge-ui-row");

    expect(installLoungeUi(scope)).toBe(runtime);
  });
});
