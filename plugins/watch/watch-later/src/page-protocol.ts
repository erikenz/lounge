/**
 * Page-plugin request validation for Watch Later.
 *
 * The page script talks to the main-process component through the generic
 * `plugin-page-request` channel; these schemas are the plugin's boundary, so a
 * compromised remote page cannot send anything but well-formed JSON commands
 * to the database and the YouTube session.
 */
import { z } from "zod";

export const PAGE_PLUGIN_ID = "watch-later";

export const PAGE_METHODS = [
  "state",
  "membership",
  "query",
  "add",
  "remove",
  "sync",
  "session-index",
] as const;

export type PageMethod = (typeof PAGE_METHODS)[number];

export const PAGE_EVENTS = ["state-changed", "sync-progress"] as const;

export type PageEvent = (typeof PAGE_EVENTS)[number];

const videoIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/u, "invalid video id");

export const emptyParamsSchema = z.union([z.undefined(), z.strictObject({})]);

export const queryParamsSchema = z.strictObject({
  bucket: z.enum(["watched", "in-progress", "unwatched"]).optional(),
  limit: z.number().int().positive().max(10_000).optional(),
  offset: z.number().int().nonnegative().optional(),
  search: z.string().max(300).optional(),
});

export const videoParamsSchema = z.strictObject({
  videoId: videoIdSchema,
});

export const sessionIndexParamsSchema = z.strictObject({
  index: z.number().int().min(0).max(10).nullable(),
  loggedIn: z.boolean(),
});

export type QueryParams = z.infer<typeof queryParamsSchema>;
export type SessionIndexParams = z.infer<typeof sessionIndexParamsSchema>;
