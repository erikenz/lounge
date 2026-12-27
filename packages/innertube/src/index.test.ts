import { describe, expect, it } from "vitest";

import {
  answeredSignedOut,
  parseEditResult,
  sessionCookieString,
} from "./index";

describe(sessionCookieString, () => {
  it("aliases __Secure-3PAPISID to SAPISID when SAPISID is absent", () => {
    expect(
      sessionCookieString([
        { name: "__Secure-3PAPISID", value: "abc" },
        { name: "SID", value: "s" },
      ])
    ).toBe("__Secure-3PAPISID=abc; SID=s; SAPISID=abc");
  });

  it("keeps a real SAPISID", () => {
    expect(
      sessionCookieString([
        { name: "__Secure-3PAPISID", value: "abc" },
        { name: "SAPISID", value: "real" },
      ])
    ).toBe("__Secure-3PAPISID=abc; SAPISID=real");
  });
});

describe(parseEditResult, () => {
  it("accepts the site's success status and plain 2xx reals", () => {
    expect(parseEditResult(200, { status: "STATUS_SUCCEEDED" })).toStrictEqual({
      ok: true,
    });
    expect(parseEditResult(200, {})).toStrictEqual({ ok: true });
  });

  it("reports a refused edit", () => {
    expect(parseEditResult(200, { status: "STATUS_FAILED" })).toStrictEqual({
      error: "STATUS_FAILED",
      ok: false,
    });
    expect(
      parseEditResult(200, { error: { code: 400, message: "bad" } })
    ).toStrictEqual({ error: "400: bad", ok: false });
  });
});

describe(answeredSignedOut, () => {
  it("reads the logged_in=0 tracking flag", () => {
    const data = {
      responseContext: {
        serviceTrackingParams: [
          {
            params: [{ key: "logged_in", value: "0" }],
            service: "GFEEDBACK",
          },
        ],
      },
    };

    expect(answeredSignedOut(data)).toBe(true);
    expect(answeredSignedOut({ responseContext: {} })).toBe(false);
  });
});
