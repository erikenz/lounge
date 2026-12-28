/**
 * In-memory stand-in for the Trystero room adapter used by session tests.
 *
 * It models the parts the session relies on: validated shared state slots,
 * per-user state, message actions with targeted delivery, presence events and
 * room errors. Tests drive remote updates explicitly through the `emit*`
 * helpers instead of real WebRTC.
 */
/* oxlint-disable max-classes-per-file -- the in-memory action, state, user-state and room doubles belong together. */
/* oxlint-disable no-useless-spread -- dispatch iterates a snapshot because a handler can unsubscribe itself. */
/* oxlint-disable anti-slop/no-chained-type-assertions -- SAFETY: namespace storage holds heterogeneous test doubles on purpose. */
/* oxlint-disable anti-slop/no-unsafe-dictionary-type -- the test double accepts arbitrary initial namespace seeds. */
import type {
  JoinPartyRoom,
  PartyAction,
  PartyMessageContext,
  PartyRoom,
  PartySelf,
  PartyState,
  PartyStateConfig,
  PartyStateContext,
  PartyUserState,
  PartyUserStateConfig,
  PartyUserStateContext,
} from "../room";

type MessageHandler<T> = (data: T, context: PartyMessageContext) => unknown;
type StateHandler<T> = (value: T, context: PartyStateContext<T>) => unknown;
type UserStateHandler<T> = (
  value: T | undefined,
  context: PartyUserStateContext<T>
) => unknown;
type JoinHandler = (context: { readonly userId: string }) => unknown;
type LeaveHandler = (context: { readonly userId: string }) => unknown;

interface SentMessage<T> {
  readonly data: T;
  readonly target?: string;
}

export class FakeAction<T> implements PartyAction<T> {
  readonly sent: SentMessage<T>[] = [];
  readonly #handlers = new Set<MessageHandler<T>>();

  async send(data: T, options?: { readonly target?: string }): Promise<void> {
    await Promise.resolve();
    this.sent.push(
      options?.target === undefined
        ? { data }
        : { data, target: options.target }
    );
  }

  onMessage(handler: MessageHandler<T>): () => void {
    this.#handlers.add(handler);
    return () => {
      this.#handlers.delete(handler);
    };
  }

  emit(data: T, context: PartyMessageContext): void {
    for (const handler of [...this.#handlers]) {
      handler(data, context);
    }
  }

  lastSent(): SentMessage<T> | undefined {
    return this.sent.at(-1);
  }
}

export class FakeState<T> implements PartyState<T> {
  value: T;
  readonly #selfId: string;
  readonly #handlers = new Set<StateHandler<T>>();
  readonly #validate:
    | ((next: T, context: PartyStateContext<T>) => boolean)
    | undefined;

  constructor(initial: T, selfId: string, config?: PartyStateConfig<T>) {
    this.value = initial;
    this.#selfId = selfId;
    this.#validate = config?.validate;
  }

  get(): T {
    return this.value;
  }

  async set(next: T | ((prev: T) => T)): Promise<void> {
    const candidate =
      typeof next === "function" ? (next as (prev: T) => T)(this.value) : next;
    if (
      this.#validate !== undefined &&
      !this.#validate(candidate, {
        prev: this.value,
        userId: this.#selfId,
      })
    ) {
      throw new Error("FakeState: local write rejected by validator");
    }
    this.#commit(candidate, this.#selfId);
    await Promise.resolve();
  }

  onChange(
    handler: StateHandler<T>,
    options?: { readonly replay?: boolean }
  ): () => void {
    this.#handlers.add(handler);
    if (options?.replay === true) {
      handler(this.value, {
        prev: this.value,
        userId: this.#selfId,
      });
    }
    return () => {
      this.#handlers.delete(handler);
    };
  }

  /** Delivers a remote record to the validator and listeners if accepted. */
  emitRemote(value: T, userId: string): boolean {
    if (
      this.#validate !== undefined &&
      !this.#validate(value, { prev: this.value, userId })
    ) {
      return false;
    }
    this.#commit(value, userId);
    return true;
  }

  #commit(value: T, userId: string): void {
    const previous = this.value;
    this.value = value;
    for (const handler of [...this.#handlers]) {
      handler(value, { prev: previous, userId });
    }
  }
}

export class FakeUserState<T> implements PartyUserState<T> {
  readonly #initial: T;
  readonly #values = new Map<string, T>();
  readonly #handlers = new Set<UserStateHandler<T>>();
  readonly #selfId: string;
  readonly #validate:
    | ((next: T, context: PartyUserStateContext<T>) => boolean)
    | undefined;

  constructor(initial: T, selfId: string, config?: PartyUserStateConfig<T>) {
    this.#initial = initial;
    this.#selfId = selfId;
    this.#validate = config?.validate;
  }

  get(id?: string): T {
    const target = id ?? this.#selfId;
    return this.#values.get(target) ?? this.#initial;
  }

  getAll(): Readonly<Record<string, T>> {
    return Object.fromEntries(this.#values);
  }

  async set(next: T): Promise<void> {
    if (
      this.#validate !== undefined &&
      !this.#validate(next, {
        prev: this.#initial,
        self: true,
        userId: this.#selfId,
      })
    ) {
      throw new Error("FakeUserState: local write rejected by validator");
    }
    this.#values.set(this.#selfId, next);
    for (const handler of [...this.#handlers]) {
      handler(next, {
        prev: this.#initial,
        self: true,
        userId: this.#selfId,
      });
    }
    await Promise.resolve();
  }

  onChange(
    handler: UserStateHandler<T>,
    options?: { readonly replay?: boolean }
  ): () => void {
    this.#handlers.add(handler);
    if (options?.replay === true) {
      for (const [userId, value] of this.#values) {
        handler(value, {
          prev: this.#initial,
          self: userId === this.#selfId,
          userId,
        });
      }
    }
    return () => {
      this.#handlers.delete(handler);
    };
  }

  emitRemoteRemove(userId: string): void {
    this.#values.delete(userId);
    for (const handler of [...this.#handlers]) {
      handler(undefined, {
        prev: this.#initial,
        removed: true,
        self: false,
        userId,
      });
    }
  }
}

export interface FakeRoomOptions {
  readonly self: PartySelf;
  readonly initialStates?: Readonly<Record<string, unknown>>;
  readonly initialUsers?: readonly string[];
  readonly pingMs?: number;
}

export class FakeRoom implements PartyRoom {
  readonly self: PartySelf;
  readonly #actions = new Map<string, FakeAction<never>>();
  readonly #states = new Map<string, FakeState<unknown>>();
  readonly #userStates = new Map<string, FakeUserState<unknown>>();
  readonly #joinHandlers = new Set<JoinHandler>();
  readonly #leaveHandlers = new Set<LeaveHandler>();
  readonly #errorHandlers = new Set<
    (error: { readonly code: string; readonly message: string }) => unknown
  >();
  readonly #users: Set<string>;
  readonly #initialStates: Readonly<Record<string, unknown>>;
  #left = false;
  #pingMs: number;

  constructor(options: FakeRoomOptions) {
    this.self = options.self;
    this.#users = new Set(options.initialUsers);
    this.#initialStates = options.initialStates ?? {};
    this.#pingMs = options.pingMs ?? 40;
  }

  get left(): boolean {
    return this.#left;
  }

  async getSelf(): Promise<PartySelf> {
    await Promise.resolve();
    return this.self;
  }

  getUsers(): readonly string[] {
    return [...this.#users];
  }

  setUsers(users: readonly string[]): void {
    this.#users.clear();
    for (const user of users) {
      this.#users.add(user);
    }
  }

  addUser(userId: string): void {
    if (this.#users.has(userId)) {
      return;
    }
    this.#users.add(userId);
    for (const handler of [...this.#joinHandlers]) {
      handler({ userId });
    }
  }

  removeUser(userId: string): void {
    if (!this.#users.delete(userId)) {
      return;
    }
    for (const handler of [...this.#leaveHandlers]) {
      handler({ userId });
    }
  }

  setPingMs(ms: number): void {
    this.#pingMs = ms;
  }

  action<T>(namespace: string): FakeAction<T> {
    const existing = this.#actions.get(namespace);
    if (existing === undefined) {
      const created = new FakeAction<T>();
      // SAFETY: the map erases per-namespace payload types; action() recovers the caller's T.
      this.#actions.set(namespace, created as unknown as FakeAction<never>);
      return created;
    }
    // SAFETY: the map erases per-namespace payload types; action() recovers the caller's T.
    return existing as unknown as FakeAction<T>;
  }

  state<T>(namespace: string): FakeState<T> | undefined {
    return this.#states.get(namespace) as FakeState<T> | undefined;
  }

  makeAction<T>(namespace: string): PartyAction<T> {
    return this.action<T>(namespace);
  }

  makeState<T>(
    namespace: string,
    initial: T,
    config?: PartyStateConfig<T>
  ): PartyState<T> {
    const existing = this.#states.get(namespace);
    if (existing !== undefined) {
      // SAFETY: the state slot's type is determined by its namespace and caller.
      return existing as unknown as PartyState<T>;
    }
    const seed = Object.hasOwn(this.#initialStates, namespace)
      ? (this.#initialStates[namespace] as T)
      : initial;
    const state = new FakeState<T>(seed, this.self.userId, config);
    this.#states.set(namespace, state as FakeState<unknown>);
    return state;
  }

  makeUserState<T>(
    namespace: string,
    initial: T,
    config?: PartyUserStateConfig<T>
  ): PartyUserState<T> {
    const existing = this.#userStates.get(namespace);
    if (existing !== undefined) {
      // SAFETY: the user-state slot's type is determined by its namespace and caller.
      return existing as unknown as PartyUserState<T>;
    }
    const state = new FakeUserState<T>(initial, this.self.userId, config);
    this.#userStates.set(namespace, state as FakeUserState<unknown>);
    return state;
  }

  userState<T>(namespace: string): FakeUserState<T> | undefined {
    return this.#userStates.get(namespace) as FakeUserState<T> | undefined;
  }

  onUserJoin(
    handler: JoinHandler,
    options?: { readonly replay?: boolean }
  ): () => void {
    this.#joinHandlers.add(handler);
    if (options?.replay === true) {
      for (const userId of this.#users) {
        handler({ userId });
      }
    }
    return () => {
      this.#joinHandlers.delete(handler);
    };
  }

  onUserLeave(handler: LeaveHandler): () => void {
    this.#leaveHandlers.add(handler);
    return () => {
      this.#leaveHandlers.delete(handler);
    };
  }

  onError(
    handler: (error: {
      readonly code: string;
      readonly message: string;
    }) => unknown
  ): () => void {
    this.#errorHandlers.add(handler);
    return () => {
      this.#errorHandlers.delete(handler);
    };
  }

  emitError(code: string, message: string): void {
    for (const handler of [...this.#errorHandlers]) {
      handler({ code, message });
    }
  }

  async ping(_id: string): Promise<number> {
    await Promise.resolve();
    return this.#pingMs;
  }

  async leave(): Promise<void> {
    await Promise.resolve();
    this.#left = true;
  }
}

export const createSimpleFakeJoin = (
  factory: (roomCode: string) => FakeRoom
): { readonly joinPartyRoom: JoinPartyRoom; readonly rooms: FakeRoom[] } => {
  const rooms: FakeRoom[] = [];
  return {
    joinPartyRoom: (roomCode) => {
      const room = factory(roomCode);
      rooms.push(room);
      return room;
    },
    rooms,
  };
};
