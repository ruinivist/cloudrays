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
 *
 *   /study -> one unanswered question on the lease -> next owner message
 *            -> reference answer + buttons -> signed rating -> SQLite
 *   practice -> delivering -> waiting -> feedback -> answered -> Next
 *                   |              (memory only, no study mutations)
 *             failed delivery: discard
 *
 * Moving or closing discards unanswered questions. Once answered, the
 * pending rating lives in SQLite and does not need a connected Gateway.
 *
 *   /repo -> Repositories -> GitHub snapshot -> SQLite full-text index
 *   /status reads the mirror even while the channel session is asleep.
 */

import { Agent } from "agents";
import { handleDiscord, postChannelReply, type ReviewRating } from "./discord";
import { DiscordGateway, type StudyChannel } from "./gateway";
import { generateStudyReply, practiceFeedback, type Practice } from "./model";
import { Repositories, type RepoAction } from "./repositories";
import { answerCard, get_due_cards, initStudy, record_fsrs_review, type Question } from "./tools/study";

type StudyEnv = Env & { DISCORD_BOT_TOKEN?: string; DISCORD_OWNER_ID?: string };
type ChannelSession = StudyChannel & {
  id: string;
  openedAt: number;
  deadline: number;
  scheduleId?: string;
  expiryAttempt?: symbol;
  question?: Question & { selectedAt: number };
  latestChat?: string;
  practice?: Practice & {
    id: string; phase: "delivering" | "waiting" | "feedback" | "answered" | "next"; selectedAt: number;
  };
};

const idleMs = 10 * 60_000;
// Outlast the private follow-up budget, but not an indefinitely renewed lease.
const deliveryMs = 30_000;

/** Durable object for the owner's study state and model work. */
export class StudyAgent extends Agent<StudyEnv> {
  #session?: ChannelSession;
  #gateway?: DiscordGateway;
  #repos: Repositories;

  /** Prepare study and repository storage independently of the Gateway. */
  constructor(ctx: DurableObjectState, env: StudyEnv) {
    super(ctx, env);
    initStudy(ctx.storage.sql);
    this.#repos = new Repositories(ctx.storage);
  }

  /** Manage the owner's manual GitHub imports without starting a session. */
  repo(action: RepoAction, name: string, runId: string, interactionId: string, expiresAt: number) {
    return this.#repos.run(action, name, runId, interactionId, expiresAt);
  }

  /** Keep one unanswered card on this lease, never on a replacement channel. */
  async study(target: StudyChannel, runId: string) {
    const warning = await this.wakeGateway(target, runId);
    if (warning) return warning;

    const session = this.#session;
    if (!session || session.guildId !== target.guildId || session.channelId !== target.channelId) {
      return "The channel session changed. Run /study again.";
    }

    if (!session.question) {
      const card = get_due_cards(this.ctx.storage.sql);
      if (card) session.question = { ...card, selectedAt: Date.now() };
    }
    console.log({ event: "study.question", runId, due: !!session.question });
    if (!session.question) return "No cards are due. Use /status to check the channel session.";

    const notice = session.practice ? "Practice ended. This is a scheduled review.\n\n" : "";
    session.practice = undefined;
    session.latestChat = undefined;
    const wait = this.#gateway?.state === "connected" ? "" : "Wait for /status to show connected before answering. ";
    return `${notice}${session.question.prompt.slice(0, 1750)}\n\n${wait}Answer in this channel. Your answer and feedback will be visible here.`;
  }

  /** Apply a signed owner rating without waking or extending the channel. */
  rateReview(reviewId: string, rating: ReviewRating, runId: string) {
    const due = record_fsrs_review(this.ctx.storage, reviewId, rating);
    console.log({ event: "study.rating", runId, reviewId, applied: due !== null });
    if (due === null) return "This review is already rated or out of date. Use /study for a current card.";
    return `Rated **${rating}**. Next review: <t:${Math.ceil(due / 1000)}:f>.`;
  }

  /** Bind a potential practice request to the exact lease that started the turn. */
  async chat(prompt: string, runId: string, target?: StudyChannel) {
    // wakeGateway installs the lease synchronously, before its scheduling await.
    const waking = target ? this.wakeGateway(target, runId) : null;
    const session = target && this.#session?.guildId === target.guildId && this.#session.channelId === target.channelId
      ? this.#session : undefined;
    if (session) session.latestChat = runId;
    const warning = await waking;
    if (!warning && session !== undefined && session !== this.#session) {
      return "Channel session changed. Ask again in the active channel.";
    }
    const reply = await generateStudyReply(this.env.LLM, prompt, runId, this.ctx.storage.sql);
    if (typeof reply === "string") return warning ? `${warning}\n\n${reply}` : reply;
    if (!session || warning) return warning ?? "Start practice with /chat in a server channel.";
    if (session.question) return "Answer your scheduled review in this channel before starting practice.";
    if (session.practice?.phase === "delivering" && Date.now() - session.practice.selectedAt >= deliveryMs) {
      session.practice = undefined;
    }
    if (session.practice && session.practice.phase !== "answered") return "Finish the current practice question first.";
    return this.#offer(session, runId, reply);
  }

  /** Never revive evidence from a removed and re-added repository. */
  #allowed(item: Practice) {
    return this.ctx.storage.sql.exec("SELECT 1 FROM repos WHERE registration = ?", item.registration).toArray().length > 0;
  }

  /** Stage only the latest turn; never pass the hidden answer over Discord RPC. */
  #offer(session: ChannelSession, runId: string, item: Practice) {
    if (this.#session !== session || session.latestChat !== runId || !this.#allowed(item)) {
      return "The practice session or source changed. Ask again.";
    }
    const id = crypto.randomUUID();
    session.practice = { ...item, id, phase: "delivering", selectedAt: Date.now() };
    const wait = this.#gateway?.state === "connected" ? "" : "Wait for /status to show connected. ";
    const content = `${item.question}\n\n[Source](<${item.url}>)\n${wait}Answer in this channel. Your answer and feedback will be visible here.`;
    return { content, practiceId: id };
  }

  /** Each opaque ID belongs to exactly one question on one channel lease. */
  canDeliverPractice(id: string) {
    const item = this.#session?.practice;
    return item?.id === id && item.phase === "delivering" &&
      Date.now() - item.selectedAt < deliveryMs && this.#allowed(item);
  }

  /** Only a successfully delivered question may claim the owner's next message. */
  practiceDelivered(id: string, sent: boolean) {
    const session = this.#session;
    const item = session?.practice;
    if (!session || item?.id !== id || item.phase !== "delivering") return;
    if (!sent || !this.canDeliverPractice(id)) session.practice = undefined;
    else {
      item.selectedAt = Date.now();
      item.phase = "waiting";
    }
  }

  /** Consume a signed Next click on the original lease, once, without waking a socket. */
  async nextPractice(target: StudyChannel, id: string, runId: string) {
    const session = this.#session;
    const item = session?.practice;
    if (!session || session.channelId !== target.channelId || session.guildId !== target.guildId ||
        item?.id !== id || item.phase !== "answered" || !this.#allowed(item)) {
      return "This practice question is no longer active.";
    }
    item.phase = "next";
    session.latestChat = runId;
    const reply = await generateStudyReply(this.env.LLM, item.request, runId, this.ctx.storage.sql, item);
    if (this.#session !== session || session.practice !== item) return "Practice ended.";
    item.phase = "answered";
    if (!this.#allowed(item)) return "This practice source was removed. Ask for a new question.";
    if (typeof reply === "string") return reply;
    return this.#offer(session, runId, reply);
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
      onMessage: (prompt, writtenAt) => {
        const session = this.#session;
        if (this.#gateway === gateway && session) {
          this.ctx.waitUntil(this.#answerInChannel(session, token, prompt, writtenAt));
        }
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

  /** Report the channel and latest sync results without waking or extending it. */
  gatewayStatus() {
    const session = this.#session;
    const state = this.#gateway?.state ?? "connecting";
    const channel = session
      ? `Channel session: ${state} in <#${session.channelId}>. Idle cutoff: <t:${Math.ceil(session.deadline / 1000)}:R>.`
      : "Channel session: asleep. Use /chat or /study in a server channel to wake it.";
    const repos = this.#repos.status();
    return repos ? `${channel}\n${repos}` : channel;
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
  async #answerInChannel(session: ChannelSession, token: string, prompt: string, writtenAt: number) {
    if (this.#session !== session) return;

    // An accepted message may win the race against a delayed expiry job.
    const runId = crypto.randomUUID();
    session.deadline = Date.now() + idleMs;
    console.log({ event: "gateway.owner_message", runId, sessionId: session.id });

    // A replay from before selection is chat. Claim a real answer before yielding.
    const question = session.question;
    const item = session.practice;
    const practicing = item?.phase === "waiting" && writtenAt > item.selectedAt;
    if (practicing) item.phase = "feedback";
    let feedback: ReturnType<typeof answerCard> | undefined;
    if (question && writtenAt > question.selectedAt) {
      session.question = undefined;
      try {
        feedback = answerCard(this.ctx.storage.sql, question, prompt);
        console.log({ event: "study.answer", runId, reviewId: feedback.reviewId });
      } catch {
        console.warn({ event: "study.answer_failed", runId });
        feedback = { content: "Could not save this review. Run /study to try again." };
      }
    }

    if (!(await this.#armExpiry(session, runId)) || this.#session !== session) return;

    let reply;
    let nextId: string | undefined;
    if (practicing) {
      if (session.practice !== item) return;
      const result = this.#allowed(item) ? await practiceFeedback(this.env.LLM, item, prompt, runId) : undefined;
      if (this.#session !== session || session.practice !== item) return;
      if (!result || !this.#allowed(item)) {
        session.practice = undefined;
        reply = "This practice source was removed. Ask for a new question.";
      } else if (result.feedback) {
        item.phase = "answered";
        nextId = item.id;
        const source = `\n\n[Source](<${item.url}>)`;
        reply = result.feedback.slice(0, 2000 - source.length) + source;
      } else {
        item.phase = "waiting";
        reply = result.error ?? "Try answering again.";
      }
    } else {
      reply = feedback?.content ?? await this.chat(prompt, runId, session);
    }
    if (this.#session !== session) return;

    // Post only in the original channel, and only for its still-current lease.
    const content = typeof reply === "string" ? reply : reply.content;
    const pending = typeof reply === "string" ? undefined : reply.practiceId;
    const current = () => this.#session === session && (!pending || this.canDeliverPractice(pending)) &&
      (!nextId || session.practice?.id === nextId);
    if (!current()) return;
    let sent = false;
    try {
      const status = await postChannelReply(session.channelId, token, content, current, feedback?.reviewId, nextId);
      sent = status >= 200 && status < 300;
      if (sent) {
        console.log({ event: "gateway.channel_reply", runId, status });
      } else {
        console.warn({ event: "gateway.channel_reply_failed", runId, status });
      }
    } catch {
      console.warn({ event: "gateway.channel_reply_failed", runId });
    } finally {
      if (pending) this.practiceDelivered(pending, sent);
      if (!sent && nextId && item && session.practice === item && item.phase === "answered") item.phase = "waiting";
    }
  }
}

// Public requests enter through the Discord handler.
export default {
  fetch: handleDiscord,
} satisfies ExportedHandler<Env>;
