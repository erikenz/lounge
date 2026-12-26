import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import {
  emptyParamsSchema,
  queryParamsSchema,
  sessionIndexParamsSchema,
  videoParamsSchema,
} from "./page-protocol";

describe("watch-later page protocol", () => {
  it("accepts valid page requests and rejects malformed ones", () => {
    expect(emptyParamsSchema.parse({})).toStrictEqual({});
    expect(emptyParamsSchema.parse(undefined)).toBeUndefined();
    expect(videoParamsSchema.parse({ videoId: "dQw4w9WgXcQ" })).toStrictEqual({
      videoId: "dQw4w9WgXcQ",
    });
    expect(() => videoParamsSchema.parse({ videoId: "" })).toThrow(ZodError);
    expect(() => videoParamsSchema.parse({ videoId: "bad id!" })).toThrow(
      ZodError
    );
    expect(
      queryParamsSchema.parse({
        bucket: "in-progress",
        limit: 500,
        search: "lofi",
      })
    ).toMatchObject({ bucket: "in-progress", limit: 500, search: "lofi" });
    expect(() => queryParamsSchema.parse({ bucket: "unknown" })).toThrow(
      ZodError
    );
    expect(
      sessionIndexParamsSchema.parse({ index: 1, loggedIn: true })
    ).toStrictEqual({ index: 1, loggedIn: true });
    expect(() =>
      sessionIndexParamsSchema.parse({ index: -1, loggedIn: true })
    ).toThrow(ZodError);
  });
});
