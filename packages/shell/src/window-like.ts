/** The slice of a BrowserWindow the push service needs. */
export interface SnapshotWindowLike {
  readonly isDestroyed: () => boolean;
  readonly webContents: {
    readonly getURL: () => string;
    readonly isDestroyed: () => boolean;
    /** Used by the push-on-load helpers; only their one channel. */
    readonly on: (channel: "did-finish-load", listener: () => void) => void;
    /** The bridge's one-way push; `IpcSenderLike` minus the unknowns. */
    readonly send: (channel: string, payload: unknown) => void;
  };
}
