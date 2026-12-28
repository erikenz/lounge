import { z } from "zod";

export const ROOM_STATE_VERSION = 1;
export const PLAYBACK_STATE_VERSION = 1;
export const MAX_QUEUE_ITEMS = 200;
export const MAX_JOIN_ORDER = 64;
export const MAX_TITLE_LENGTH = 200;
export const MAX_AUTHOR_LENGTH = 120;
export const MAX_VIDEO_ID_LENGTH = 64;
export const MAX_DURATION_SECONDS = 24 * 60 * 60;

export const roomModeSchema = z.enum(["open", "host-dj", "host-only"]);
export type RoomMode = z.infer<typeof roomModeSchema>;

export const ROOM_MODE_OPTIONS: readonly {
  readonly label: string;
  readonly value: RoomMode;
}[] = [
  { label: "Open collaboration", value: "open" },
  { label: "Host DJ", value: "host-dj" },
  { label: "Host only", value: "host-only" },
];

const videoIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_VIDEO_ID_LENGTH)
  .regex(/^[A-Za-z0-9_-]+$/u, "invalid video id");

export const queueItemSchema = z.strictObject({
  id: z.string().min(1).max(80),
  videoId: videoIdSchema,
  title: z.string().trim().max(MAX_TITLE_LENGTH),
  author: z.string().trim().max(MAX_AUTHOR_LENGTH),
  durationSeconds: z
    .number()
    .nonnegative()
    .max(MAX_DURATION_SECONDS)
    .default(0),
});

export type QueueItem = z.infer<typeof queueItemSchema>;

export const roomStateSchema = z.strictObject({
  version: z.literal(ROOM_STATE_VERSION),
  epoch: z.number().int().positive(),
  hostId: z.string().min(1).max(80),
  mode: roomModeSchema,
  joinOrder: z.array(z.string().min(1).max(80)).max(MAX_JOIN_ORDER),
  queue: z.array(queueItemSchema).max(MAX_QUEUE_ITEMS),
});

export type RoomState = z.infer<typeof roomStateSchema>;

export const playbackStateSchema = z.strictObject({
  version: z.literal(PLAYBACK_STATE_VERSION),
  epoch: z.number().int().positive(),
  hostId: z.string().min(1).max(80),
  revision: z.number().int().nonnegative(),
  item: queueItemSchema.nullable(),
  paused: z.boolean(),
  position: z.number().nonnegative().max(MAX_DURATION_SECONDS),
  updatedAt: z.number().nonnegative(),
});

export type PlaybackState = z.infer<typeof playbackStateSchema>;

export const memberStateSchema = z.strictObject({
  nickname: z.string().trim().min(1).max(32),
});

export type MemberState = z.infer<typeof memberStateSchema>;

/** Heartbeat sent by the host while playback is live. */
export const tickSchema = z.strictObject({
  epoch: z.number().int().positive(),
  revision: z.number().int().nonnegative(),
  item: queueItemSchema.nullable(),
  paused: z.boolean(),
  position: z.number().nonnegative().max(MAX_DURATION_SECONDS),
  sentAt: z.number().nonnegative(),
});

export type Tick = z.infer<typeof tickSchema>;

/** A request from a non-host member, sequenced by the host. */
export const controlRequestSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("play") }),
  z.strictObject({ type: z.literal("pause") }),
  z.strictObject({
    position: z.number().nonnegative().max(MAX_DURATION_SECONDS),
    type: z.literal("seek"),
  }),
  z.strictObject({
    item: queueItemSchema,
    type: z.literal("play-now"),
  }),
  z.strictObject({
    items: z.array(queueItemSchema).min(1).max(MAX_QUEUE_ITEMS),
    type: z.literal("queue-add"),
  }),
  z.strictObject({
    id: z.string().min(1).max(80),
    type: z.literal("queue-remove"),
  }),
  z.strictObject({
    id: z.string().min(1).max(80),
    toIndex: z.number().int().nonnegative(),
    type: z.literal("queue-move"),
  }),
  z.strictObject({ type: z.literal("queue-clear") }),
  z.strictObject({
    id: z.string().min(1).max(80),
    type: z.literal("queue-play"),
  }),
  z.strictObject({ type: z.literal("advance") }),
]);

export type ControlRequest = z.infer<typeof controlRequestSchema>;

export const syncRequestSchema = z.strictObject({
  type: z.literal("sync-request"),
});

export type SyncRequest = z.infer<typeof syncRequestSchema>;

/** Empty admin message body; the action name carries the meaning. */
export const EMPTY_MESSAGE = null;

export interface PanelParticipant {
  readonly userId: string;
  readonly nickname: string;
  readonly isHost: boolean;
  readonly online: boolean;
}

export type PanelPrompt =
  | {
      readonly kind: "play-or-queue";
      readonly item: QueueItem;
    }
  | {
      readonly kind: "queue-only";
      readonly item: QueueItem;
    };

export type PanelPhase = "idle" | "joining" | "hosting" | "joined";

export interface PanelLocalPlayback {
  readonly videoId: string | null;
  readonly title: string;
  readonly author: string;
  readonly paused: boolean;
}

export interface PanelView {
  readonly phase: PanelPhase;
  readonly nickname: string;
  readonly roomCode: string | null;
  readonly selfId: string | null;
  readonly hostId: string | null;
  readonly hostReconnecting: boolean;
  readonly isHost: boolean;
  readonly mode: RoomMode;
  readonly canControl: boolean;
  readonly canAddQueue: boolean;
  readonly canEditQueue: boolean;
  readonly participants: readonly PanelParticipant[];
  readonly current: QueueItem | null;
  readonly queue: readonly QueueItem[];
  readonly local: PanelLocalPlayback | null;
  readonly prompt: PanelPrompt | null;
  readonly notice: string | null;
  readonly error: string | null;
  readonly rttMs: number | null;
}
