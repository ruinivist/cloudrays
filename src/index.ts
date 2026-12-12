/*
 * Worker entry point
 *
 * This file is where Wrangler connects the outside HTTP handler to the
 * Durable Object class. It does not check signatures or call the model
 * directly in the HTTP handler. Those decisions live in the modules below.
 *
 *   public HTTP request --> default.fetch --> handleDiscord
 *                                                 |
 *                                       verified owner command
 *                                                 |
 *                     +------------------ StudyAgent ----------------+
 *                     |                                              |
 *            model reply via env.LLM                active channel + expiry
 *                                                                 |
 *                                                       outbound Discord Gateway
 *
 * The default export is the public entry point; the named StudyAgent export
 * is the class named by the STUDY_AGENT binding and the SQLite migration in
 * wrangler.jsonc. The Worker calls it only after checking the signed owner.
 * The run ID connects ingress, model, and Discord delivery logs without
 * recording raw prompts or Discord tokens.
 *
 * One Gateway connection follows the latest authorized study channel.
 * Moving channels creates a new lease without opening another socket.
 * The scheduler job and model replies only act on their original lease.
 * An owner message can extend the lease until the expiry job closes it.
 * No socket is recreated on eviction; the next slash command wakes it.
 * See gateway.ts for heartbeats, filtering, and reconnects.
 */

import { Agent } from "agents";
import { handleDiscord, postChannelReply } from "./discord";
import { DiscordGateway, type StudyChannel } from "./gateway";
import { generateStudyReply } from "./model";

type StudyEnv = Env & { DISCORD_BOT_TOKEN?: string; DISCORD_OWNER_ID?: string };
type ChannelSession = StudyChannel & {
  id: string;
  openedAt: number;
  deadline: number;
  scheduleId?: string;
  expiryAttempt?: symbol;
};

const idleMs = 10 * 60_000;

/** Durable object for the owner's study state and model work. */
export class StudyAgent extends Agent<StudyEnv> {
  #session?: ChannelSession;
  #gateway?: DiscordGateway;

  /** Run a single chat turn with this agent's Workers AI binding. */
  chat(prompt: string, runId: string) {
    return generateStudyReply(this.env.LLM, prompt, runId);
  }

  /** Wake or move the active channel; return a warning only on failure. */
  async wakeGateway(target: StudyChannel, runId: string): Promise<string | null> {
    const previous = this.#session;
    if (previous?.guildId === target.guildId && previous.channelId === target.channelId) return null;

    const { DISCORD_BOT_TOKEN: token, DISCORD_OWNER_ID: ownerId } = this.env;
    if (!token || !ownerId) return "Channel sessions need the Discord bot token and owner ID.";

    // Switch the filter immediately; the new expiry replaces the old job.
    const openedAt = Date.now();
    const session: ChannelSession = {
      ...target,
      id: crypto.randomUUID(),
      openedAt,
      deadline: openedAt + idleMs,
      scheduleId: previous?.scheduleId,
    };
    this.#session = session;
    console.log({ event: previous ? "gateway.move" : "gateway.wake", runId, sessionId: session.id });

    try {
      if (!(await this.#armExpiry(session, runId))) return "Could not schedule the channel session timeout.";
      if (this.#session !== session) return "The channel session moved or closed before it was ready.";

      // An open or reconnecting socket already follows the latest channel.
      if (!this.#gateway) this.#connectGateway(token, ownerId, runId);
      return null;
    } catch {
      await this.#endSession(session, "wake_failed", runId);
      return "Could not start the channel session. You can still use /chat.";
    }
  }

  /** Start one socket with callbacks that follow the current channel lease. */
  #connectGateway(token: string, ownerId: string, runId: string) {
    const gateway = new DiscordGateway({
      token, ownerId, runId,
      /** Get the active channel only for this connection. */
      activeChannel: () => this.#gateway === gateway ? this.#session : undefined,
      /** Capture the current lease before handing it to an async turn. */
      onMessage: (prompt) => {
        const session = this.#session;
        if (this.#gateway === gateway && session) this.ctx.waitUntil(this.#answerInChannel(session, token, prompt));
      },
      /** Close the current lease if this connection cannot recover. */
      onFailure: () => {
        const session = this.#session;
        if (this.#gateway === gateway && session) this.ctx.waitUntil(this.#endSession(session, "connection_failure", runId));
      },
    });
    this.#gateway = gateway;
    gateway.start();
  }

  /** Report the live Gateway and idle deadline without waking or extending it. */
  gatewayStatus() {
    const session = this.#session;
    if (!session) return "Channel session: asleep. Use /chat or /study in a server channel to wake it.";

    const state = this.#gateway?.state ?? "connecting";
    return `Channel session: ${state} in <#${session.channelId}>. Idle cutoff: <t:${Math.ceil(session.deadline / 1000)}:R>.`;
  }

  /** Close the live channel session without touching any other scheduled task. */
  async sleepGateway(runId: string) {
    const session = this.#session;
    if (!session) return "The channel session is already asleep.";

    await this.#endSession(session, "sleep", runId);
    return "Channel session closed.";
  }

  /** Close only the matching session if its current idle deadline has passed. */
  async expireGateway(sessionId: string) {
    const session = this.#session;
    if (!session || session.id !== sessionId || Date.now() < session.deadline) return;

    await this.#endSession(session, "idle", crypto.randomUUID());
  }

  /** Install the new expiry before canceling the previous job for this lease. */
  async #armExpiry(session: ChannelSession, runId: string) {
    const attempt = Symbol();
    session.expiryAttempt = attempt;

    // The scheduler stores seconds; rounding up avoids an early final alarm.
    const when = new Date(Math.ceil(session.deadline / 1000) * 1000);
    let nextId: string;
    try {
      nextId = (await this.schedule(when, "expireGateway", session.id)).id;
    } catch {
      // A failed superseded attempt must not undo a newer expiry.
      if (this.#session !== session || session.expiryAttempt !== attempt) return true;
      await this.#endSession(session, "expiry_schedule_failed", runId);
      return false;
    }
    if (this.#session !== session || session.expiryAttempt !== attempt) {
      await this.#cancelExpiry(nextId, session.id, runId);
      return true;
    }

    // Cancellation is best-effort: a remaining stale job rechecks the lease.
    const previous = session.scheduleId;
    session.scheduleId = nextId;
    await this.#cancelExpiry(previous, session.id, runId);
    return true;
  }

  /** Clean up an old job without rolling back a newer deadline. */
  async #cancelExpiry(scheduleId: string | undefined, sessionId: string, runId: string) {
    if (!scheduleId) return;

    try {
      await this.cancelSchedule(scheduleId);
    } catch {
      console.warn({ event: "gateway.expiry_cancel_failed", runId, sessionId });
    }
  }

  /** Invalidate the lease immediately, then stop its socket and expiry job. */
  async #endSession(session: ChannelSession, reason: string, runId: string) {
    if (this.#session !== session) return;

    this.#session = undefined;
    const gateway = this.#gateway;
    this.#gateway = undefined;
    gateway?.stop();
    console.log({ event: "gateway.sleep", runId, sessionId: session.id, reason });

    await this.#cancelExpiry(session.scheduleId, session.id, runId);
  }

  /** Extend the open lease, run one turn, and reply only if that lease is still current. */
  async #answerInChannel(session: ChannelSession, token: string, prompt: string) {
    if (this.#session !== session) return;

    // An accepted message may win the race against a delayed expiry job.
    const runId = crypto.randomUUID();
    session.deadline = Date.now() + idleMs;
    console.log({ event: "gateway.owner_message", runId, sessionId: session.id });

    if (!(await this.#armExpiry(session, runId)) || this.#session !== session) return;

    const content = await this.chat(prompt, runId);
    if (this.#session !== session) return;

    // Post only in the original channel, and only for its still-current lease.
    try {
      const status = await postChannelReply(session.channelId, token, content, () => this.#session === session);
      if (status >= 200 && status < 300) {
        console.log({ event: "gateway.channel_reply", runId, status });
      } else {
        console.warn({ event: "gateway.channel_reply_failed", runId, status });
      }
    } catch {
      console.warn({ event: "gateway.channel_reply_failed", runId });
    }
  }
}

// Public requests enter through the Discord handler.
export default {
  fetch: handleDiscord,
} satisfies ExportedHandler<Env>;
