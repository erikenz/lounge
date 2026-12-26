import { describe, expect, it } from "vitest";

import {
  answeredSignedOut,
  parseMutationResponse,
} from "../backend/inner-tube";
import { appliedEditAnswer, refusedEditAnswer } from "./fixture-answers";

describe("inner tube", () => {
  it("a refused write is a failure, whatever its 200 said", () => {
    const result = parseMutationResponse(200, refusedEditAnswer());

    expect(result.ok).toBe(false);
    expect(result.error).toBe("STATUS_FAILED");
  });

  it("an applied write is a success", () => {
    expect(parseMutationResponse(200, appliedEditAnswer())).toStrictEqual({
      ok: true,
    });
  });

  // An `error` object is a refusal however its code is written: the check this replaced only
  // recognised a string there, so a numeric one read as success.
  it("an error object is a refusal even when its code is a number", () => {
    expect(
      parseMutationResponse(200, {
        error: { code: 429, message: "Too Many Requests" },
      })
    ).toStrictEqual({ error: "429: Too Many Requests", ok: false });
  });

  it("a status code outside 2xx is a refusal", () => {
    expect(parseMutationResponse(500, {})).toStrictEqual({
      error: "request failed with 500",
      ok: false,
    });
  });

  it("the signed-out flag is read out of the answer's own tracking", () => {
    expect(answeredSignedOut(refusedEditAnswer())).toBe(true);
    expect(answeredSignedOut(appliedEditAnswer())).toBe(false);
    // No flag to read: an answer is taken at face value.
    expect(answeredSignedOut({ alerts: [] })).toBe(false);
  });
});
