import type { Track } from "@lounge/core";
import { z } from "zod";

import {
  MAX_AUTHOR_LENGTH,
  MAX_DURATION_SECONDS,
  MAX_QUEUE_ITEMS,
  MAX_TITLE_LENGTH,
  MAX_VIDEO_ID_LENGTH,
  queueItemSchema,
} from "./protocol";
import type { QueueItem } from "./protocol";

const clampText = (value: unknown, maxLength: number): string =>
  typeof value === "string" ? value.trim().slice(0, maxLength) : "";

const toNonNegativeNumber = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(MAX_DURATION_SECONDS, Math.max(0, value));
};

const rawQueueItemSchema = z.object({
  id: z.unknown().optional(),
  videoId: z.unknown().optional(),
  title: z.unknown().optional(),
  author: z.unknown().optional(),
  durationSeconds: z.unknown().optional(),
});

/** Coerces untrusted data into a valid queue item; keeps the caller's id if valid. */
export const sanitizeQueueItem = (
  value: unknown,
  fallbackId?: string
): QueueItem | null => {
  const parsedInput = rawQueueItemSchema.safeParse(value);
  if (!parsedInput.success) {
    return null;
  }
  const record = parsedInput.data;
  const rawId =
    typeof record.id === "string" && record.id.trim() !== ""
      ? record.id.trim().slice(0, 80)
      : fallbackId;
  if (rawId === undefined || rawId === "") {
    return null;
  }
  if (typeof record.videoId !== "string") {
    return null;
  }
  const videoId = record.videoId.trim().slice(0, MAX_VIDEO_ID_LENGTH);
  if (!/^[A-Za-z0-9_-]+$/u.test(videoId)) {
    return null;
  }
  const parsed = queueItemSchema.safeParse({
    id: rawId,
    videoId,
    title: clampText(record.title, MAX_TITLE_LENGTH),
    author: clampText(record.author, MAX_AUTHOR_LENGTH),
    durationSeconds: toNonNegativeNumber(record.durationSeconds),
  });
  return parsed.success ? parsed.data : null;
};

export const queueItemFromTrack = (track: Track, id: string): QueueItem => ({
  id,
  videoId: track.videoId,
  title: track.title.slice(0, MAX_TITLE_LENGTH),
  author: track.author.slice(0, MAX_AUTHOR_LENGTH),
  durationSeconds: toNonNegativeNumber(track.lengthSeconds),
});

export const appendQueueItems = (
  queue: readonly QueueItem[],
  incoming: readonly QueueItem[],
  makeId: () => string
): readonly QueueItem[] => {
  const next = [...queue];
  for (const item of incoming) {
    if (next.length >= MAX_QUEUE_ITEMS) {
      break;
    }
    const sanitized = sanitizeQueueItem({ ...item, id: makeId() });
    if (sanitized !== null) {
      next.push(sanitized);
    }
  }
  return next;
};

export const removeQueueItem = (
  queue: readonly QueueItem[],
  id: string
): readonly QueueItem[] => queue.filter((item) => item.id !== id);

export const moveQueueItem = (
  queue: readonly QueueItem[],
  id: string,
  toIndex: number
): readonly QueueItem[] => {
  const fromIndex = queue.findIndex((item) => item.id === id);
  if (fromIndex === -1) {
    return queue;
  }
  const target = Math.min(queue.length - 1, Math.max(0, Math.trunc(toIndex)));
  if (target === fromIndex) {
    return queue;
  }
  const next = [...queue];
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) {
    return queue;
  }
  next.splice(target, 0, moved);
  return next;
};

export const takeQueueItem = (
  queue: readonly QueueItem[],
  id: string
): {
  readonly item: QueueItem | null;
  readonly queue: readonly QueueItem[];
} => {
  const item = queue.find((entry) => entry.id === id) ?? null;
  if (item === null) {
    return { item: null, queue };
  }
  return { item, queue: removeQueueItem(queue, id) };
};

export const takeFirstQueueItem = (
  queue: readonly QueueItem[]
): {
  readonly item: QueueItem | null;
  readonly queue: readonly QueueItem[];
} => {
  const [item, ...rest] = queue;
  return item === undefined ? { item: null, queue } : { item, queue: rest };
};

/** Removes the first queue entry with the same video id (after a host play-now). */
export const removeFirstByVideoId = (
  queue: readonly QueueItem[],
  videoId: string
): readonly QueueItem[] => {
  const index = queue.findIndex((item) => item.videoId === videoId);
  if (index === -1) {
    return queue;
  }
  return [...queue.slice(0, index), ...queue.slice(index + 1)];
};
