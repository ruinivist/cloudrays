/*
 * Discord Gateway transport for one live StudyAgent session.
 *
 *   Hello -> Identify -> READY ------------> owner in active channel -> onMessage
 *         \-> Resume ---> replay -> RESUMED -----/
 *   missed ACK / disconnect -> bounded reconnect -> onFailure if exhausted
 *   stop -> clear timers and close, without reconnect
 *
 * StudyAgent chooses the active server channel and owns expiry and replies.
 * The filter reads that choice for each message, so moving channels does
 * not restart the socket. This class never logs frame contents.
 */

const gatewayUrl = "wss://gateway.discord.gg/?v=10&encoding=json";
const handshakeMs = 15_000;
const retryMs = 5_000;
const maxRetries = 3;

export type StudyChannel = { guildId: string; channelId: string };

type Options = {
  token: string;
  ownerId: string;
  activeChannel: () => (StudyChannel & { openedAt: number }) | undefined;
  runId: string;
  onMessage: (prompt: string, writtenAt: number) => void;
  onFailure: () => void;
};

type State = "connecting" | "connected" | "reconnecting";

/** Narrow untrusted JSON to an object before reading its fields. */
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** Resume only on Discord hosts, with the original protocol settings. */
function resumeUrl(value: unknown) {
  if (typeof value !== "string") return gatewayUrl;
  try {
    const url = new URL(value);
    if (
      url.protocol === "wss:" && !url.port && !url.username && !url.password &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.discord\.gg$/.test(url.hostname)
    ) {
      return `${url.origin}/?v=10&encoding=json`;
    }
  } catch {
    // Fall back to the official endpoint without logging the supplied URL.
  }
  return gatewayUrl;
}

/** Manage one outbound Discord socket at a time. */
export class DiscordGateway {
  readonly #options: Options;
  #state: State = "connecting";
  #started = false;
  #stopped = false;
  #socket?: WebSocket;
  #handshake?: ReturnType<typeof setTimeout>;
  #heartbeat?: ReturnType<typeof setTimeout>;
  #ackTimeout?: ReturnType<typeof setTimeout>;
  #retry?: ReturnType<typeof setTimeout>;
  #attempts = 0;
  #session?: { id: string; url: string; sequence: number };

  /** Capture the owner and callbacks for one connection. */
  constructor(options: Options) {
    this.#options = options;
  }

  /** Report the current transport state while the owner holds this instance. */
  get state(): State {
    return this.#state;
  }

  /** Open the initial connection once. */
  start(): void {
    if (this.#started || this.#stopped) return;
    this.#started = true;
    this.#log("connecting");
    this.#connect();
  }

  /** End this instance permanently and invalidate any pending socket work. */
  stop(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    if (this.#retry !== undefined) clearTimeout(this.#retry);
    this.#disposeSocket(1000);
    this.#session = undefined;
    this.#log("stopped");
  }

  /** Start a handshake and keep its protocol state local to this socket. */
  #connect() {
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.#session?.url ?? gatewayUrl);
    } catch {
      this.#reconnect("open_failed");
      return;
    }
    this.#socket = socket;
    let phase: "hello" | "identify" | "resume" | "active" = "hello";
    let interval = 0;

    /** Send on the current socket or recover from a transport failure. */
    const send = (op: number, d: unknown) => {
      if (this.#socket !== socket || socket.readyState !== WebSocket.OPEN) return false;
      try {
        socket.send(JSON.stringify({ op, d }));
        return true;
      } catch {
        this.#reconnect("send_failed");
        return false;
      }
    };

    /** Give the oldest unacknowledged heartbeat one full interval. */
    const heartbeat = () => {
      if (send(1, this.#session?.sequence ?? null) && this.#ackTimeout === undefined) {
        this.#ackTimeout = setTimeout(() => {
          if (this.#socket === socket) this.#reconnect("heartbeat_ack_timeout");
        }, interval);
      }
    };

    /** Guard each handshake stage against indefinitely silent connections. */
    const deadline = (reason: string) => {
      if (this.#handshake !== undefined) clearTimeout(this.#handshake);
      this.#handshake = setTimeout(() => {
        if (this.#socket === socket) this.#reconnect(reason);
      }, handshakeMs);
    };
    deadline("hello_timeout");

    socket.addEventListener("close", ({ code }) => {
      if (this.#socket !== socket) return;

      // Authentication, shard configuration, version and intent failures are terminal.
      if ([4004, 4010, 4011, 4012, 4013, 4014].includes(code)) {
        this.#fail("close", code);
      } else {
        if ([1000, 1001, 4003, 4005, 4007, 4009].includes(code)) this.#session = undefined;
        this.#reconnect("close", code);
      }
    });

    socket.addEventListener("message", ({ data }) => {
      if (this.#socket !== socket || typeof data !== "string") return;
      let frame;
      try {
        frame = record(JSON.parse(data));
      } catch {
        return;
      }
      if (!frame) return;
      const payload = record(frame.d);

      // Hello starts the heartbeat clock and selects Identify or Resume.
      if (frame.op === 10 && phase === "hello") {
        const heartbeatInterval = payload?.heartbeat_interval;
        if (
          typeof heartbeatInterval !== "number" || !Number.isInteger(heartbeatInterval) ||
          heartbeatInterval < 1 || heartbeatInterval > 2_147_483_647
        ) return;
        interval = heartbeatInterval;

        /** Send a heartbeat on the regular schedule. */
        const tick = () => {
          if (this.#socket !== socket) return;
          heartbeat();
          if (this.#socket === socket) this.#heartbeat = setTimeout(tick, interval);
        };
        this.#heartbeat = setTimeout(tick, Math.floor(interval * Math.random()));
        deadline("ready_timeout");
        const { token } = this.#options;
        if (this.#session) {
          if (send(6, { token, session_id: this.#session.id, seq: this.#session.sequence })) phase = "resume";
        } else {
          // Receive guild messages and access unmentioned plain text.
          const intents = (1 << 9) | (1 << 15);
          if (send(2, { token, intents, properties: { os: "cloudflare", browser: "cloudrays", device: "cloudrays" } })) phase = "identify";
        }
        return;
      }

      // Discord can ask for an immediate extra heartbeat or a new connection.
      if (frame.op === 1 && phase !== "hello") heartbeat();
      if (frame.op === 11 && this.#ackTimeout !== undefined) {
        clearTimeout(this.#ackTimeout);
        this.#ackTimeout = undefined;
      }
      if (frame.op === 7 || frame.op === 9) {
        if (frame.op === 9 && frame.d !== true) this.#session = undefined;
        this.#reconnect(frame.op === 7 ? "server_reconnect" : "invalid_session");
        return;
      }
      if (frame.op !== 0 || typeof frame.s !== "number" || !Number.isSafeInteger(frame.s) || frame.s < 0) return;

      // A resume replays dispatches from an already validated session before RESUMED.
      if (phase === "identify" && frame.t === "READY" && typeof payload?.session_id === "string" && payload.session_id) {
        this.#session = { id: payload.session_id, url: resumeUrl(payload.resume_gateway_url), sequence: frame.s };
      } else if (!(phase === "resume" && frame.t === "RESUMED")) {
        if ((phase !== "active" && phase !== "resume") || !this.#session) return;
        this.#session.sequence = frame.s;
        if (frame.t === "MESSAGE_CREATE" && payload) this.#message(payload);
        return;
      }

      if (this.#session) this.#session.sequence = frame.s;
      phase = "active";
      if (this.#handshake !== undefined) clearTimeout(this.#handshake);
      this.#handshake = undefined;
      this.#attempts = 0;
      this.#state = "connected";
      this.#log(frame.t === "READY" ? "ready" : "resumed");
    });
  }

  /** Forward the owner's plain text and replies in the active server channel. */
  #message(message: Record<string, unknown>) {
    const author = record(message.author);
    const { ownerId, activeChannel, onMessage } = this.#options;
    const target = activeChannel();
    const content = message.content;
    const writtenAt = typeof message.timestamp === "string" ? Date.parse(message.timestamp) : NaN;

    // Replayed messages must belong to the current channel lease too.
    if (
      (message.type !== 0 && message.type !== 19) ||
      !target || message.channel_id !== target.channelId || message.guild_id !== target.guildId ||
      !Number.isFinite(writtenAt) || writtenAt <= target.openedAt ||
      message.webhook_id !== undefined || message.system === true || author?.id !== ownerId ||
      author.bot === true || author.system === true ||
      typeof content !== "string" || content.length > 1000
    ) return;

    const prompt = content.trim();
    if (prompt) onMessage(prompt, writtenAt);
  }

  /** Retry with bounded backoff, preserving resume information unless invalidated. */
  #reconnect(reason: string, code?: number) {
    if (this.#attempts >= maxRetries) {
      this.#fail(reason, code);
      return;
    }
    this.#disposeSocket(4000);
    this.#state = "reconnecting";
    this.#attempts++;
    this.#log("reconnecting", reason, code);
    this.#retry = setTimeout(() => {
      this.#retry = undefined;
      if (!this.#stopped) this.#connect();
    }, retryMs * 2 ** (this.#attempts - 1));
  }

  /** Stop permanently and notify the owner after invalidating all socket work. */
  #fail(reason: string, code?: number) {
    this.#log("failed", reason, code);
    this.stop();
    this.#options.onFailure();
  }

  /** Invalidate the old socket before closing it so queued events do nothing. */
  #disposeSocket(code: number) {
    const socket = this.#socket;
    this.#socket = undefined;
    if (this.#handshake !== undefined) clearTimeout(this.#handshake);
    if (this.#heartbeat !== undefined) clearTimeout(this.#heartbeat);
    if (this.#ackTimeout !== undefined) clearTimeout(this.#ackTimeout);
    this.#handshake = this.#heartbeat = this.#ackTimeout = undefined;
    socket?.close(code);
  }

  /** Log only transport metadata with the originating run ID. */
  #log(event: string, reason?: string, code?: number) {
    console.log({ event: `gateway.${event}`, runId: this.#options.runId, reason, code, attempt: this.#attempts });
  }
}
