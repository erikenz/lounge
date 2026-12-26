import { describe, expect, it } from "vitest";

import type { LoungePageRuntime } from "./index";
import { installLoungeUi } from "./page-runtime";

describe("installLoungeUi", () => {
  it("registers the factories and styles on the scope, idempotently", () => {
    const scope: { loungeUi?: LoungePageRuntime } = {};
    const runtime = installLoungeUi(scope);

    expect(scope.loungeUi).toBe(runtime);
    expect(typeof runtime.createButton).toBe("function");
    expect(typeof runtime.createInput).toBe("function");
    expect(typeof runtime.createSelect).toBe("function");
    expect(typeof runtime.createSearchSelect).toBe("function");
    expect(typeof runtime.createMultiSearchSelect).toBe("function");
    expect(runtime.styles).toContain(".lounge-ui-row");

    expect(installLoungeUi(scope)).toBe(runtime);
  });
});
