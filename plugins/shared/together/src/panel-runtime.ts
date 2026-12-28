/**
 * The overlay panel runtime: a self-contained DOM program serialised into the
 * panel's `data:` document by `./panel`. It never imports anything; it talks to
 * the main-process plugin through `window.lounge.invoke("plugin-command", …)`
 * and polls `get-view` for the session snapshot.
 *
 * All user-visible text is written through `textContent`: titles, authors and
 * nicknames come from YouTube or other peers and must never become markup.
 */
/* oxlint-disable consistent-function-scoping -- Everything must stay nested inside installTogetherPanel because the function is serialised with Function.prototype.toString. */
/* oxlint-disable anti-slop/no-chained-type-assertions -- SAFETY: this standalone script cannot import the app-specific Window augmentation. */
/* oxlint-disable promise/prefer-await-to-callbacks -- DOM and bridge APIs are callback based. */

export const installTogetherPanel = (pluginId: string): void => {
  interface LoungeBridge {
    readonly invoke: (channel: string, payload: unknown) => Promise<unknown>;
  }
  interface QueueItemView {
    readonly id: string;
    readonly videoId: string;
    readonly title: string;
    readonly author: string;
    readonly durationSeconds: number;
  }
  interface ParticipantView {
    readonly userId: string;
    readonly nickname: string;
    readonly isHost: boolean;
    readonly online: boolean;
  }
  interface PromptView {
    readonly kind: string;
    readonly item: QueueItemView;
  }
  interface ViewSnapshot {
    readonly phase: string;
    readonly nickname: string;
    readonly roomCode: string | null;
    readonly selfId: string | null;
    readonly hostId: string | null;
    readonly hostReconnecting: boolean;
    readonly isHost: boolean;
    readonly mode: string;
    readonly canControl: boolean;
    readonly canAddQueue: boolean;
    readonly canEditQueue: boolean;
    readonly participants: readonly ParticipantView[];
    readonly current: QueueItemView | null;
    readonly queue: readonly QueueItemView[];
    readonly local: {
      readonly videoId: string | null;
      readonly title: string;
      readonly author: string;
      readonly paused: boolean;
    } | null;
    readonly prompt: PromptView | null;
    readonly notice: string | null;
    readonly error: string | null;
    readonly rttMs: number | null;
  }

  const isBridge = (value: unknown): value is LoungeBridge => {
    if (typeof value !== "object" || value === null) {
      return false;
    }
    const candidate = Object.entries(value).find(([name]) => name === "invoke");
    return typeof candidate?.[1] === "function";
  };
  // SAFETY: the preload injects the `lounge` bridge on window; this script has no app Window type.
  const rawLounge: unknown = (
    window as unknown as { readonly lounge?: unknown }
  ).lounge;
  const api = isBridge(rawLounge) ? rawLounge : undefined;
  const { body } = document;
  body.className = "lounge-ui-scope";

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string
  ): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (className !== undefined && className !== "") {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const button = (
    label: string,
    variant: string,
    onClick: () => void,
    extraClass?: string
  ): HTMLButtonElement => {
    const className =
      extraClass === undefined
        ? `lounge-ui-button lounge-ui-button--${variant}`
        : `lounge-ui-button lounge-ui-button--${variant} ${extraClass}`;
    const node = el("button", className, label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  };

  const panel = el("div", "lounge-ui-panel panel");
  const header = el("header", "app-header");
  const brandMark = el("span", "brand-mark");
  brandMark.setAttribute("aria-hidden", "true");
  const brandText = el("div", "brand-text");
  const title = el("div", "title", "Together");
  const subtitle = el(
    "div",
    "subtitle",
    "Listen and watch together, peer-to-peer"
  );
  brandText.append(title, subtitle);
  header.append(brandMark, brandText);
  const content = el("div", "content");
  panel.append(header, content);
  body.replaceChildren(panel);

  if (api === undefined) {
    content.append(
      el("div", "error-bar", "The app bridge is unavailable in this window.")
    );
    return;
  }

  const fieldOf = (
    value: unknown,
    key: string
  ): string | number | boolean | undefined => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return undefined;
    }
    const entry = Object.entries(value).find(([name]) => name === key);
    const found: unknown = entry?.[1];
    return typeof found === "string" ||
      typeof found === "number" ||
      typeof found === "boolean"
      ? found
      : undefined;
  };

  const readView = (value: unknown): ViewSnapshot | null => {
    if (fieldOf(value, "phase") === undefined) {
      return null;
    }
    // SAFETY: the main-process handler is the only producer of this view; the
    // phase check distinguishes a view payload from a null/error response.
    return value as ViewSnapshot;
  };

  const formatTime = (seconds: number): string => {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return "";
    }
    const total = Math.floor(seconds);
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    return `${minutes}:${rest < 10 ? "0" : ""}${rest}`;
  };

  const formatCode = (code: string): string => {
    const groups: string[] = [];
    for (let index = 0; index < code.length; index += 4) {
      groups.push(code.slice(index, index + 4));
    }
    return groups.join("-");
  };

  const clearNode = (node: HTMLElement): void => {
    while (node.firstChild !== null) {
      node.firstChild.remove();
    }
  };

  const card = (
    titleText: string,
    descText?: string
  ): {
    readonly node: HTMLElement;
    readonly head: HTMLElement;
    readonly titleNode: HTMLElement;
  } => {
    const node = el("section", "card");
    const head = el("div", "card-head");
    const titleNode = el("div", "card-title", titleText);
    head.append(titleNode);
    node.append(head);
    if (descText !== undefined) {
      node.append(el("p", "desc", descText));
    }
    return { head, node, titleNode };
  };

  // --- session state -------------------------------------------------------

  let view: ViewSnapshot | null = null;
  let queueSignature = "";
  let participantsSignature = "";
  let currentSignature = "";
  let promptSignature = "";
  let importing = false;
  let localError = "";

  // --- feedback ------------------------------------------------------------

  const showError = (message: string): void => {
    localError = message;
    errorBar.hidden = false;
    errorText.textContent = message;
  };

  const clearError = (): void => {
    localError = "";
    errorBar.hidden = true;
    errorText.textContent = "";
  };

  const noticeBar = el("div", "notice-bar");
  noticeBar.setAttribute("role", "status");
  const noticeDot = el("span", "notice-dot");
  noticeDot.setAttribute("aria-hidden", "true");
  const noticeText = el("span", "grow");
  const noticeDismiss = button(
    "Dismiss",
    "ghost",
    (): void => {
      noticeBar.hidden = true;
      noticeText.textContent = "";
      send("dismiss-notice");
    },
    "compact"
  );
  noticeBar.append(noticeDot, noticeText, noticeDismiss);
  noticeBar.hidden = true;
  content.append(noticeBar);

  const errorBar = el("div", "error-bar");
  errorBar.setAttribute("role", "alert");
  const errorDot = el("span", "error-dot");
  errorDot.setAttribute("aria-hidden", "true");
  const errorText = el("span", "grow");
  errorBar.append(errorDot, errorText);
  errorBar.hidden = true;
  content.append(errorBar);

  const reconnectBanner = el(
    "div",
    "reconnect-banner",
    "Host connection lost — waiting for the host to return…"
  );
  reconnectBanner.hidden = true;
  content.append(reconnectBanner);

  const copyCode = (): void => {
    const code = view?.roomCode ?? "";
    if (code === "") {
      return;
    }
    const area = el("textarea");
    area.value = code;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    area.style.opacity = "0";
    body.append(area);
    area.select();
    let copied = false;
    try {
      // oxlint-disable-next-line typescript/no-deprecated -- data: overlays are not secure contexts, so navigator.clipboard is unavailable here.
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    area.remove();
    if (copied) {
      noticeBar.hidden = false;
      noticeText.textContent = "Room code copied to the clipboard.";
    } else {
      showError("Could not copy the room code. Select it and copy manually.");
    }
  };

  const invoke = async (action: string, value?: unknown): Promise<unknown> => {
    const payload =
      value === undefined ? { action, pluginId } : { action, pluginId, value };
    return await api.invoke("plugin-command", payload);
  };

  const send = (action: string, value?: unknown): void => {
    clearError();
    invoke(action, value).catch((error: unknown) => {
      showError(error instanceof Error ? error.message : String(error));
    });
  };

  // --- idle view -----------------------------------------------------------

  const idleSection = el("div", "view");

  const nameCard = card("Your name", "Shown to the other people in the room.");
  const nicknameRow = el("div", "row");
  const nicknameInput = el("input", "field grow");
  nicknameInput.type = "text";
  nicknameInput.placeholder = "Your nickname";
  nicknameInput.maxLength = 32;
  const nicknameSave = button("Save", "secondary", (): void => {
    send("set-nickname", { nickname: nicknameInput.value });
  });
  nicknameRow.append(nicknameInput, nicknameSave);
  nameCard.node.append(nicknameRow);
  idleSection.append(nameCard.node);

  const startCard = card(
    "Start a room",
    "Create a private room and share the code with the people you want to listen with."
  );
  const createButton = button(
    "Create room",
    "default",
    (): void => {
      send("create-room");
    },
    "block"
  );
  startCard.node.append(createButton);
  idleSection.append(startCard.node);

  const joinCard = card(
    "Join a room",
    "Paste the room code someone shared with you."
  );
  const joinRow = el("div", "row");
  const joinInput = el("input", "field grow");
  joinInput.type = "text";
  joinInput.placeholder = "Room code";
  joinInput.spellcheck = false;
  const joinButton = button("Join room", "secondary", (): void => {
    send("join-room", { code: joinInput.value });
  });
  joinRow.append(joinInput, joinButton);
  joinCard.node.append(joinRow);
  idleSection.append(joinCard.node);

  idleSection.append(
    el(
      "p",
      "footnote",
      "Rooms are direct peer-to-peer connections. No Lounge server carries playback or state."
    )
  );
  content.append(idleSection);

  // --- room view -----------------------------------------------------------

  const roomSection = el("div", "view");

  const roomCard = card("Room code");
  const roleBadge = el("span", "badge");
  roomCard.head.append(roleBadge);
  roomCard.node.append(
    el(
      "p",
      "desc",
      "Share this code with the people you want to invite. It is the key to your room."
    )
  );
  const codeRow = el("div", "row code-row");
  const codeText = el("code", "room-code grow");
  const copyButton = button("Copy", "secondary", copyCode, "compact code-copy");
  codeRow.append(codeText, copyButton);
  const statusLine = el("div", "status-line");
  const statusDot = el("span", "status-dot");
  statusDot.setAttribute("aria-hidden", "true");
  const statusText = el("span", "grow");
  statusLine.append(statusDot, statusText);
  roomCard.node.append(codeRow, statusLine);
  roomSection.append(roomCard.node);

  const promptSection = el("section", "prompt");
  promptSection.setAttribute("aria-live", "polite");
  promptSection.hidden = true;
  const promptLabel = el("div", "prompt-label", "Playback selection");
  const promptText = el("div", "prompt-text");
  const promptButtons = el("div", "prompt-buttons");
  promptSection.append(promptLabel, promptText, promptButtons);
  roomSection.append(promptSection);

  const nowCard = card("Now playing");
  const nowTitle = el("div", "track-title");
  const nowMeta = el("div", "track-meta");
  const transportRow = el("div", "row controls");
  const toggleButton = button("Play", "default", (): void => {
    send("toggle-playback");
  });
  const nextButton = button("Next", "secondary", (): void => {
    send("advance");
  });
  transportRow.append(toggleButton, nextButton);
  const nowHint = el("p", "hint");
  nowCard.node.append(nowTitle, nowMeta, transportRow, nowHint);
  roomSection.append(nowCard.node);

  const queueCard = card("Queue");
  const queueCountBadge = el("span", "count-pill");
  queueCard.head.append(queueCountBadge);
  const clearQueueButton = button(
    "Clear",
    "ghost",
    (): void => {
      send("queue-clear");
    },
    "compact"
  );
  queueCard.head.append(clearQueueButton);
  const queueDesc = el("p", "desc");
  const importRow = el("div", "row");
  const playlistInput = el("input", "field grow");
  playlistInput.type = "text";
  playlistInput.placeholder = "YouTube playlist link or ID";
  playlistInput.spellcheck = false;
  const importStatus = el("div", "hint import-status");
  const importButton = button("Add playlist", "secondary", (): void => {
    if (importing) {
      return;
    }
    const url = playlistInput.value.trim();
    if (url === "") {
      return;
    }
    importing = true;
    importButton.disabled = true;
    importStatus.textContent = "Reading playlist…";
    clearError();
    invoke("import-playlist", { url })
      .then((result: unknown) => {
        importing = false;
        importButton.disabled = false;
        if (fieldOf(result, "ok") === true) {
          const addedValue = fieldOf(result, "added");
          const added = typeof addedValue === "number" ? addedValue : 0;
          importStatus.textContent = `Added ${added} item${added === 1 ? "" : "s"} to the queue.`;
          playlistInput.value = "";
        } else {
          const errorValue = fieldOf(result, "error");
          importStatus.textContent =
            typeof errorValue === "string"
              ? errorValue
              : "Could not import that playlist.";
        }
        return null;
      })
      .catch((error: unknown) => {
        importing = false;
        importButton.disabled = false;
        importStatus.textContent =
          error instanceof Error ? error.message : String(error);
      });
  });
  importRow.append(playlistInput, importButton);
  const queueList = el("div", "queue-list");
  queueCard.node.append(queueDesc, importRow, importStatus, queueList);
  roomSection.append(queueCard.node);

  const modeCard = card("Room mode");
  const modeSelect = el("select", "field");
  modeSelect.setAttribute("aria-label", "Room mode");
  for (const option of [
    ["open", "Open collaboration"],
    ["host-dj", "Host DJ"],
    ["host-only", "Host only"],
  ]) {
    const optionNode = el("option");
    optionNode.value = option[0] ?? "";
    optionNode.textContent = option[1] ?? "";
    modeSelect.append(optionNode);
  }
  modeSelect.addEventListener("change", (): void => {
    send("set-mode", modeSelect.value);
  });
  const modeDesc = el("p", "desc");
  modeCard.node.append(modeSelect, modeDesc);
  roomSection.append(modeCard.node);

  const participantsCard = card("Participants");
  const participantsCount = el("span", "count-pill");
  participantsCard.head.append(participantsCount);
  const participantsList = el("div", "participant-list");
  participantsCard.node.append(
    el("p", "desc", "People in this room. Offline members keep their place."),
    participantsList
  );
  roomSection.append(participantsCard.node);

  const footer = el("footer", "room-footer");
  const roomActions = el("div", "actions-row");
  const leaveButton = button("Leave room", "secondary", (): void => {
    send("leave-room");
  });
  const endButton = button("End room", "destructive", (): void => {
    send("end-room");
  });
  roomActions.append(leaveButton, endButton);
  const actionsHint = el("p", "footnote");
  footer.append(roomActions, actionsHint);
  roomSection.append(footer);
  content.append(roomSection);

  // --- rendering -----------------------------------------------------------

  const modeHint = (mode: string): string => {
    if (mode === "host-dj") {
      return "Guests can add to the queue; only the host controls playback.";
    }
    if (mode === "host-only") {
      return "Only the host can control playback and edit the queue.";
    }
    return "Everyone can control playback and edit the queue.";
  };

  const renderPrompt = (next: ViewSnapshot): void => {
    const { prompt } = next;
    const signature = JSON.stringify(prompt);
    if (signature === promptSignature) {
      return;
    }
    promptSignature = signature;
    clearNode(promptButtons);
    if (prompt === null) {
      promptSection.hidden = true;
      return;
    }
    promptSection.hidden = false;
    const titleText = prompt.item.title || prompt.item.videoId;
    if (prompt.kind === "play-or-queue") {
      promptText.textContent = `"${titleText}" was selected — play it now or add it to the queue?`;
      promptButtons.append(
        button("Play now", "default", (): void => {
          send("prompt-choice", { choice: "play" });
        }),
        button("Add to queue", "secondary", (): void => {
          send("prompt-choice", { choice: "queue" });
        }),
        button("Cancel", "ghost", (): void => {
          send("prompt-choice", { choice: "cancel" });
        })
      );
    } else {
      promptText.textContent = `"${titleText}" can only be added to the queue in this room mode.`;
      promptButtons.append(
        button("Add to queue", "default", (): void => {
          send("prompt-choice", { choice: "queue" });
        }),
        button("Cancel", "ghost", (): void => {
          send("prompt-choice", { choice: "cancel" });
        })
      );
    }
  };

  const renderParticipants = (next: ViewSnapshot): void => {
    const signature = JSON.stringify({
      participants: next.participants,
      selfId: next.selfId,
    });
    if (signature === participantsSignature) {
      return;
    }
    participantsSignature = signature;
    participantsCount.textContent = String(next.participants.length);
    clearNode(participantsList);
    for (const participant of next.participants) {
      const row = el("div", "participant-row");
      if (!participant.online) {
        row.className += " offline";
      }
      const avatar = el(
        "span",
        participant.isHost
          ? "participant-avatar participant-avatar-host"
          : "participant-avatar",
        participant.nickname.trim().slice(0, 1).toUpperCase() || "?"
      );
      row.append(avatar);
      const name = el("span", "participant-name grow", participant.nickname);
      row.append(name);
      if (participant.isHost) {
        row.append(el("span", "tag tag-host", "Host"));
      }
      if (participant.userId === next.selfId) {
        row.append(el("span", "tag", "You"));
      }
      if (!participant.online) {
        row.append(el("span", "tag tag-offline", "Offline"));
      }
      participantsList.append(row);
    }
  };

  const renderQueue = (next: ViewSnapshot): void => {
    const signature = JSON.stringify({
      canControl: next.canControl,
      canEditQueue: next.canEditQueue,
      currentId: next.current?.id ?? null,
      queue: next.queue,
    });
    if (signature === queueSignature) {
      return;
    }
    queueSignature = signature;
    queueCountBadge.textContent = String(next.queue.length);
    clearQueueButton.hidden = !(next.canEditQueue && next.queue.length > 0);
    clearNode(queueList);
    if (next.queue.length === 0) {
      queueList.append(
        el(
          "div",
          "empty-state",
          "Queue is empty. Add a playlist above, or pick a song in the app."
        )
      );
    }
    for (const [index, item] of next.queue.entries()) {
      const row = el("div", "queue-item");
      const head = el("div", "queue-item-head");
      head.append(el("span", "queue-index", String(index + 1)));
      const info = el("div", "queue-item-info");
      const isCurrent = next.current?.id === item.id;
      info.append(
        el(
          "div",
          isCurrent ? "queue-item-title current" : "queue-item-title",
          item.title || item.videoId
        )
      );
      const metaParts: string[] = [];
      if (item.author !== "") {
        metaParts.push(item.author);
      }
      if (item.durationSeconds > 0) {
        metaParts.push(formatTime(item.durationSeconds));
      }
      if (metaParts.length > 0) {
        info.append(el("div", "queue-meta", metaParts.join(" · ")));
      }
      head.append(info);
      row.append(head);
      const actions = el("div", "queue-item-actions");
      if (next.canControl) {
        actions.append(
          button(
            "Play",
            "secondary",
            (): void => {
              send("queue-play", { id: item.id });
            },
            "compact"
          )
        );
      }
      if (next.canEditQueue) {
        if (index > 0) {
          const upButton = button(
            "↑",
            "ghost",
            (): void => {
              send("queue-move", { delta: -1, id: item.id });
            },
            "compact"
          );
          upButton.title = "Move up";
          upButton.setAttribute("aria-label", "Move up");
          actions.append(upButton);
        }
        if (index < next.queue.length - 1) {
          const downButton = button(
            "↓",
            "ghost",
            (): void => {
              send("queue-move", { delta: 1, id: item.id });
            },
            "compact"
          );
          downButton.title = "Move down";
          downButton.setAttribute("aria-label", "Move down");
          actions.append(downButton);
        }
        actions.append(
          button(
            "Remove",
            "ghost",
            (): void => {
              send("queue-remove", { id: item.id });
            },
            "compact"
          )
        );
      }
      if (actions.firstChild !== null) {
        row.append(actions);
      }
      queueList.append(row);
    }
  };

  const renderIdlePhase = (next: ViewSnapshot): void => {
    const joining = next.phase === "joining";
    createButton.disabled = joining;
    joinButton.disabled = joining;
    subtitle.textContent = joining
      ? "Joining the room…"
      : "Listen and watch together, peer-to-peer";
  };

  const renderRoomSummary = (next: ViewSnapshot): void => {
    roleBadge.textContent = next.isHost ? "Host" : "Guest";
    roleBadge.className = next.isHost ? "badge badge-host" : "badge";
    codeText.textContent = formatCode(next.roomCode ?? "");
    const phaseLabel = next.isHost ? "Hosting" : "Connected";
    const rtt = next.rttMs === null ? "" : ` · ${Math.round(next.rttMs)} ms`;
    statusText.textContent = `${phaseLabel}${rtt}`;
    statusLine.className = next.hostReconnecting
      ? "status-line status-line-warning"
      : "status-line";
    subtitle.textContent = next.isHost
      ? "You are hosting this room"
      : "Connected to the room";
    modeSelect.value = next.mode;
    modeSelect.disabled = !next.isHost;
    modeDesc.textContent = `${modeHint(next.mode)}${
      next.isHost ? "" : " Only the host can change the mode."
    }`;
    renderParticipants(next);
    renderPrompt(next);
    renderQueue(next);
  };

  const renderTransportSection = (next: ViewSnapshot): void => {
    const canTransport = next.canControl;
    toggleButton.disabled = !canTransport;
    nextButton.disabled = !canTransport;
    const { current } = next;
    const signature = JSON.stringify(current);
    if (signature !== currentSignature) {
      currentSignature = signature;
      if (current === null) {
        nowTitle.className = "track-title empty";
        nowTitle.textContent = "Nothing playing yet";
        nowMeta.textContent =
          "Start a song or video in the app, or choose something from the queue.";
      } else {
        nowTitle.className = "track-title";
        nowTitle.textContent = current.title || current.videoId;
        nowMeta.textContent = current.author;
      }
    }
    nowHint.textContent = canTransport
      ? "You can play, pause and skip the shared playback."
      : "Playback is controlled by the host in this room mode.";
    const localPaused = next.local?.paused ?? true;
    toggleButton.textContent = localPaused ? "Play" : "Pause";
  };

  const renderQueueControls = (next: ViewSnapshot): void => {
    queueDesc.textContent = next.canAddQueue
      ? "Add a YouTube or YouTube Music playlist, then reorder or remove items."
      : "Only the host can add to the queue in this room mode.";
    playlistInput.disabled = !next.canAddQueue;
    importButton.disabled = importing || !next.canAddQueue;
    endButton.hidden = !next.isHost;
    actionsHint.textContent = next.isHost
      ? "Leaving hands the host role to the next person. Ending closes the room for everyone."
      : "Leaving removes you from the room. Only the host can end it for everyone.";
  };

  const renderRoom = (next: ViewSnapshot): void => {
    const inRoom = next.phase === "hosting" || next.phase === "joined";
    reconnectBanner.hidden = !(inRoom && next.hostReconnecting);
    idleSection.hidden = inRoom;
    roomSection.hidden = !inRoom;
    if (!inRoom) {
      renderIdlePhase(next);
      return;
    }
    createButton.disabled = false;
    joinButton.disabled = false;
    renderRoomSummary(next);
    renderTransportSection(next);
    renderQueueControls(next);
  };

  const render = (next: ViewSnapshot): void => {
    view = next;
    const message = localError === "" ? (next.error ?? "") : localError;
    errorBar.hidden = message === "";
    errorText.textContent = message;
    noticeBar.hidden = next.notice === null || next.notice === "";
    noticeText.textContent = next.notice ?? "";
    if (document.activeElement !== nicknameInput) {
      nicknameInput.value = next.nickname;
    }
    renderRoom(next);
  };

  let polling = false;
  let lastSignature = "";
  const refresh = (): void => {
    if (polling) {
      return;
    }
    polling = true;
    invoke("get-view")
      .then((result: unknown) => {
        polling = false;
        const snapshot = readView(result);
        if (snapshot === null) {
          return null;
        }
        const signature = JSON.stringify(snapshot);
        if (signature !== lastSignature) {
          lastSignature = signature;
          render(snapshot);
        }
        return null;
      })
      .catch((error: unknown) => {
        polling = false;
        showError(error instanceof Error ? error.message : String(error));
      });
  };

  nicknameInput.addEventListener("keydown", (event: KeyboardEvent): void => {
    if (event.key === "Enter") {
      send("set-nickname", { nickname: nicknameInput.value });
    }
  });
  joinInput.addEventListener("keydown", (event: KeyboardEvent): void => {
    if (event.key === "Enter") {
      send("join-room", { code: joinInput.value });
    }
  });
  playlistInput.addEventListener("keydown", (event: KeyboardEvent): void => {
    if (event.key === "Enter") {
      importButton.click();
    }
  });
  nicknameSave.addEventListener("click", (): void => {
    send("set-nickname", { nickname: nicknameInput.value });
  });
  createButton.addEventListener("click", (): void => {
    send("create-room");
  });
  joinButton.addEventListener("click", (): void => {
    send("join-room", { code: joinInput.value });
  });
  leaveButton.addEventListener("click", (): void => {
    send("leave-room");
  });
  endButton.addEventListener("click", (): void => {
    send("end-room");
  });
  refresh();
  window.setInterval(refresh, 350);
};
