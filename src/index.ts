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
 *            model reply via env.LLM                private DM + expiry
 *                                                                 |
 *                                                       outbound Discord Gateway
 *
 * The default export is the public entry point; the named StudyAgent export
 * is the class named by the STUDY_AGENT binding and the SQLite migration in
 * wrangler.jsonc. The Worker calls it only after checking the signed owner.
 * The run ID connects ingress, model, and Discord delivery logs without
 * recording raw prompts or Discord tokens.
 *
 * One Gateway connection belongs to one owner DM session.
 * Owner text and delivered replies stay on that lease, never in SQLite.
 * The scheduler job and model replies only act on their original lease.
 * Owner text refreshes an open lease. Every slash command except /sleep
 * and the Start studying button can also open one after eviction.
 * See gateway.ts for heartbeats, filtering, and reconnects.
 *
 *   /study -> one unanswered question on the lease -> next owner message
 *            -> reference answer + buttons -> signed rating -> D1
 *   practice -> delivering -> waiting -> feedback -> answered -> Next
 *                   |              (memory only, no study mutations)
 *             failed delivery: discard
 *
 * Closing discards unanswered questions. Once answered, the
 * button carries a card ID and version, independent of the Gateway.
 *
 *   /repo -> Repositories -> GitHub snapshot -> SQLite full-text index
 *   /schedule -> Reminders -> SDK dailyReminder -> due count and DM
 *
 * Gateway expiry and daily reminders share the SDK scheduler. Only the
 * agent owns the callbacks and /status combines both schedules.
 */

import { Agent } from "agents";
import { handleDiscord, postChannelReply, studyMessages, type ReminderCommand } from "./discord";
import { DiscordGateway } from "./gateway";
import { generateStudyReply, practiceFeedback, type ChatMessage, type Practice } from "./model";
import { Reminders, type ReminderJob } from "./reminders";
import { Repositories, type RepoAction } from "./repositories";
import { traceTurn } from "./tracing";
import type { Turn } from "./turn";
import { type CardRef, type ReviewRating, getDueCard, isCurrent, dueCount, recordReview, type Question } from "./study/review";

type StudyEnv = Env & {
  DISCORD_BOT_TOKEN?: string; DISCORD_OWNER_ID?: string; GITHUB_TOKEN?: string; TAVILY_API_KEY?: string;
};
type Candidate = Practice & { id: string };
type ChannelSession = {
  channelId: string;
  id: string;
  openedAt: number;
  deadline: number;
  history: ChatMessage[];
  scheduleId?: string;
  expiryAttempt?: symbol;
  question?: Question & { selectedAt: number; hint: number; sendingHint?: boolean };
  latestChat?: string;
  practice?: Candidate & {
    phase: "delivering" | "waiting" | "feedback" | "answered" | "next"; selectedAt: number;
  };
};

const idleMs = 10 * 60_000;
// Outlast the private follow-up budget, but not an indefinitely renewed lease.
const deliveryMs = 30_000;

/** Release only an unacknowledged question. */
function expireDelivery(session: ChannelSession) {
  if (session.practice?.phase === "delivering" && Date.now() - session.practice.selectedAt >= deliveryMs) {
    session.practice = undefined;
  }
}

/** Durable object for the owner's study state and model work. */
export class StudyAgent extends Agent<StudyEnv> {
  #session?: ChannelSession;
  #gateway?: DiscordGateway;
  #repos: Repositories;
  #reminders: Reminders;

  /** Prepare local agent and repository storage independently of the Gateway. */
  constructor(ctx: DurableObjectState, env: StudyEnv) {
    super(ctx, env);
    this.#repos = new Repositories(ctx.storage);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS search_usage (month TEXT PRIMARY KEY, attempts INTEGER NOT NULL)");
    this.#reminders = new Reminders(ctx.storage.sql, () => this.env,
      job => this.schedule(new Date(job.at), "dailyReminder", job),
      (id, runId) => this.#cancelJob(id, runId),
    );
  }

  /** Keep manual GitHub imports independent of Gateway availability. */
  repo(action: RepoAction, name: string, runId: string, interactionId: string, expiresAt: number) {
    return traceTurn(this.env, this.ctx, runId, "rpc",
      () => this.#repos.run(action, name, runId, interactionId, expiresAt, this.env.GITHUB_TOKEN));
  }

  /** Both /study and the reminder button select from the current due cards. */
  async study(channelId: string, runId: string) {
    const waking = this.wakeGateway(channelId, runId);
    const session = this.#session;
    const warning = await waking;
    if (warning) return warning;
    if (!session || session !== this.#session) return "The DM session closed. Run /study again.";

    const pending = session.question;
    if (pending && !await isCurrent(this.env.STUDY_DB, pending) && session.question === pending) {
      session.question = undefined;
    }
    if (session !== this.#session) return "The DM session closed. Run /study again.";
    if (!session.question) {
      const card = await getDueCard(this.env.STUDY_DB);
      if (session !== this.#session) return "The DM session closed. Run /study again.";
      if (card && !session.question) session.question = { ...card, selectedAt: Date.now(), hint: 0 };
    }
    console.log({ event: "study.question", runId, due: !!session.question });
    if (!session.question) return { sessionId: session.id, content: "No cards are due." };

    const notice = session.practice ? "Practice ended. This is a scheduled review.\n\n" : "";
    session.practice = undefined;
    session.latestChat = undefined;
    const wait = this.#gateway?.state === "connected" ? "" : "Wait for /status to show connected before answering. ";
    const hint = session.question.hints.length ? " Type `hint` for a clue." : "";
    const source = `\n[Source](<${session.question.source}>)`;
    const content = `${notice}${session.question.prompt}\n\n${wait}Reply here with your answer.${hint}`;
    return { sessionId: session.id, content: content + source };
  }

  /** Apply a signed owner rating without waking or extending the channel. */
  async rateReview(card: CardRef, rating: ReviewRating, runId: string) {
    const due = await recordReview(this.env.STUDY_DB, card, rating);
    console.log({ event: "study.rating", runId, applied: due !== null });
    if (due === null) return "This review is already rated or out of date. Use /study for a current card.";
    return `Rated **${rating}**. Next review: <t:${Math.ceil(due / 1000)}:f>.`;
  }

  /** Start a new RPC scope; Gateway messages already have a turn. */
  chat(prompt: string, runId: string, channelId: string) {
    return traceTurn(this.env, this.ctx, runId, "rpc", () => this.#chat(prompt, runId, channelId));
  }

  /** Bind a potential practice request to the exact lease that started the turn. */
  async #chat(prompt: string, runId: string, channelId: string, timeoutMs?: number) {
    // wakeGateway installs the lease synchronously, before its scheduling await.
    const waking = this.wakeGateway(channelId, runId);
    const session = this.#session;
    // Snapshot before yielding: overlapping turns see only messages already received.
    const history = session?.history.slice();
    if (session?.channelId === channelId) {
      session.latestChat = runId;
      session.history.push({ role: "user", content: prompt });
    }
    const warning = await waking;
    if (warning) return warning;
    if (!session || session !== this.#session) return "DM session closed. Run /chat again.";
    const reply = await generateStudyReply({
      binding: this.env.LLM, prompt, runId, sql: this.ctx.storage.sql,
      tavilyKey: this.env.TAVILY_API_KEY, history, timeoutMs,
    });
    if (session !== this.#session) return "DM session closed. Run /chat again.";
    if (typeof reply === "string") return { sessionId: session.id, content: reply };
    if (session.question) return { sessionId: session.id, content: "Answer your scheduled review before starting practice." };
    expireDelivery(session);
    if (session.practice && session.practice.phase !== "answered") {
      return { sessionId: session.id, content: "Finish the current practice question first." };
    }
    if (session.latestChat !== runId) return { sessionId: session.id, content: "The practice session changed. Ask again." };
    return this.#offer(session, runId, { ...reply, id: crypto.randomUUID() });
  }

  /** Never revive evidence from a removed and re-added repository. */
  #allowed(item: Practice) {
    return this.ctx.storage.sql.exec("SELECT 1 FROM repos WHERE registration = ?", item.registration).toArray().length > 0;
  }

  /** Stage only the latest turn; never pass the hidden answer over Discord RPC. */
  #offer(session: ChannelSession, runId: string, item: Candidate) {
    if (this.#session !== session || session.latestChat !== runId || !this.#allowed(item)) {
      return "The practice session or source changed. Ask again.";
    }
    session.practice = { ...item, phase: "delivering", selectedAt: Date.now() };
    const wait = this.#gateway?.state === "connected" ? "" : "Wait for /status to show connected. ";
    const content = `${item.question}\n\n[Source](<${item.url}>)\n${wait}Reply here with your answer.`;
    return { content, sessionId: session.id, practiceId: item.id };
  }

  /** Closing and reopening the same DM invalidates outstanding interaction replies. */
  canDeliverSession(sessionId: string) {
    return this.#session?.id === sessionId;
  }

  /** Record only text Discord accepted for this exact lease, including its message limit. */
  replyDelivered(sessionId: string, content: string) {
    const session = this.#session;
    if (session?.id === sessionId) session.history.push({ role: "assistant", content: content.slice(0, 2000) });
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

  /** Resolve signed controls against the live selection; button data never supplies card text. */
  async nextPractice(channelId: string, id: string, runId: string) {
    const session = this.#session;
    const stale = "This question is no longer active.";
    if (!session || session.channelId !== channelId) return stale;
    const item = session.practice;
    if (item?.id !== id || item.phase !== "answered" || !this.#allowed(item)) return stale;
    return traceTurn(this.env, this.ctx, runId, "rpc", () => this.#generateNext(session, item, runId));
  }

  /** Consume a signed Next click on the original lease, once, without waking a socket. */
  async #generateNext(session: ChannelSession, item: NonNullable<ChannelSession["practice"]>, runId: string) {
    session.latestChat = runId;
    item.phase = "next";
    const reply = await generateStudyReply({
      binding: this.env.LLM, prompt: item.request, runId, sql: this.ctx.storage.sql, previous: item,
    });
    if (this.#session !== session || session.practice !== item) return "Practice ended.";
    item.phase = "answered";
    if (!this.#allowed(item)) return "This practice source was removed. Ask for a new question.";
    if (typeof reply === "string") return reply;
    return this.#offer(session, runId, { ...reply, id: crypto.randomUUID() });
  }

  /** Refresh the current DM in place, or connect once for a new lease. */
  async wakeGateway(channelId: string, runId: string): Promise<string | null> {
    const { DISCORD_BOT_TOKEN: token, DISCORD_OWNER_ID: ownerId } = this.env;
    if (!token || !ownerId) return "DM sessions need the Discord bot token and owner ID.";

    const now = Date.now();
    if (this.#session) {
      if (this.#session.channelId !== channelId) return "Run /sleep before reopening chat.";
      this.#session.deadline = now + idleMs;
    } else {
      this.#session = { channelId, id: crypto.randomUUID(), openedAt: now, deadline: now + idleMs, history: [] };
      console.log({ event: "gateway.wake", runId, sessionId: this.#session.id });
    }
    const session = this.#session;

    try {
      if (!(await this.#armExpiry(session, runId))) return "Could not schedule the DM session timeout.";
      if (this.#session !== session) return "The DM session closed before it was ready.";
      if (!this.#gateway) this.#connectGateway(session, token, ownerId, runId);
      return null;
    } catch {
      await this.#endSession(session, "wake_failed", runId);
      return "Could not start the DM session. Try again later.";
    }
  }

  /** Bind this socket and its callbacks to one lease, including after reconnect. */
  #connectGateway(session: ChannelSession, token: string, ownerId: string, runId: string) {
    const gateway = new DiscordGateway({
      token, ownerId, runId,
      channelId: session.channelId, openedAt: session.openedAt,
      /** The turn checks its lease before processing and delivery. */
      onMessage: (prompt, writtenAt) => {
        this.ctx.waitUntil(traceTurn(this.env, this.ctx, crypto.randomUUID(), "gateway",
          turn => this.#answerInChannel(session, token, prompt, writtenAt, turn)));
      },
      /** Close the current lease if this connection cannot recover. */
      onFailure: () => {
        this.ctx.waitUntil(this.#endSession(session, "connection_failure", runId));
      },
    });
    this.#gateway = gateway;
    gateway.start();
  }

  /** Apply an owner command independently of the Gateway lease. */
  async reminders(command: ReminderCommand, version: string, expiresAt: number, runId: string, owner: string) {
    return this.#reminders.command(command, version, expiresAt, runId, owner);
  }

  /** Preserve the callback and payload of existing SDK jobs. */
  async dailyReminder(job: ReminderJob) {
    return this.#reminders.deliver(job);
  }

  /** Read the schedules after the slash handler's wake attempt. */
  async gatewayStatus() {
    const count = await dueCount(this.env.STUDY_DB);
    const session = this.#session;
    const state = this.#gateway?.state ?? "connecting";
    const channel = session
      ? `DM session: ${state}. Idle cutoff: <t:${Math.ceil(session.deadline / 1000)}:R>.`
      : "DM session: asleep. Any slash command except /sleep wakes chat.";
    const reminder = this.#reminders.current();
    const job = session && (!reminder?.next || session.deadline <= reminder.next) ? "DM expiry" :
      reminder?.next ? "reminder check" : "none";
    const status = `${channel}\nDue cards: ${count}. ${this.#reminders.status(reminder)} Next job: ${job}.`;
    const repos = this.#repos.status(1999 - status.length);
    return repos ? `${status}\n${repos}` : status;
  }

  /** Close the live channel session without touching any other scheduled task. */
  async sleepGateway(runId: string) {
    const session = this.#session;
    if (!session) return "The DM session is already asleep.";

    await this.#endSession(session, "sleep", runId);
    return "DM session closed.";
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
      await this.#cancelJob(nextId, runId);
      return true;
    }

    // Cancellation is best-effort: a remaining stale job rechecks the lease.
    const previous = session.scheduleId;
    session.scheduleId = nextId;
    await this.#cancelJob(previous, runId);
    return true;
  }

  /** Clean up an old job without rolling back a newer deadline. */
  async #cancelJob(scheduleId: string | undefined, runId: string) {
    if (!scheduleId) return;

    try {
      await this.cancelSchedule(scheduleId);
    } catch {
      console.warn({ event: "schedule.cancel_failed", runId, scheduleId });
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

    await this.#cancelJob(session.scheduleId, runId);
  }

  /** Extend the open lease, run one turn, and reply only if that lease is still current. */
  async #answerInChannel(session: ChannelSession, token: string, prompt: string, writtenAt: number, turn: Turn) {
    if (this.#session !== session) return;

    const { runId } = turn;
    console.log({ event: "gateway.owner_message", runId, sessionId: session.id });

    // A replay from before selection is chat. Claim a real answer before yielding.
    const question = session.question;
    const item = session.practice;
    const practicing = item?.phase === "waiting" && writtenAt > item.selectedAt;
    if (practicing) item.phase = "feedback";
    const scheduled = question && writtenAt > question.selectedAt ? question : undefined;
    const hint = scheduled && scheduled.hints.length > 0 && prompt.trim().toLowerCase() === "hint";
    if (scheduled && !hint) session.question = undefined;
    if (practicing || scheduled) {
      session.history.push({ role: "user", content: prompt });
      if (await this.wakeGateway(session.channelId, runId)) return;
    }
    if (this.#session !== session) return;

    let reply: string | { content: string; practiceId?: string };
    let nextId: string | undefined;
    let rating: CardRef | undefined;
    if (scheduled) {
      const { id, version, answer } = scheduled;
      if (!await isCurrent(this.env.STUDY_DB, scheduled)) {
        if (session.question === scheduled) session.question = undefined;
        reply = "This question is out of date. Run /study again.";
      } else if (hint) {
        if (session.question !== scheduled || scheduled.sendingHint) return;
        reply = scheduled.hints[scheduled.hint] ?? "No more hints. Reply with your answer.";
      } else {
        const exact = prompt.trim() === answer.trim();
        const result = exact ? undefined : await practiceFeedback(this.env.LLM,
          { question: scheduled.prompt, answer }, prompt, runId);
        const label = exact ? "Exact match." : result?.feedback ?? result?.error ?? "Compare your answer with the reference:";
        reply = `${label}\n${answer}\n\nRate your recall:`;
        rating = { id, version };
        console.log({ event: "study.answer", runId });
      }
    } else if (practicing) {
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
      // Gateway messages bypass the 28-second deferred interaction deadline.
      reply = await this.#chat(prompt, runId, session.channelId, 36_000);
    }
    if (this.#session !== session) return;

    // Post only in the original channel, and only for its still-current lease.
    const content = typeof reply === "string" ? reply : reply.content;
    const pending = typeof reply === "string" ? undefined : reply.practiceId;
    const clue = hint && scheduled === session.question ? scheduled : undefined;
    const current = () => this.#session === session && (!clue || session.question === clue) && (!pending || this.canDeliverPractice(pending)) &&
      (!nextId || session.practice?.id === nextId);
    if (!current()) return;
    let sent = false;
    if (clue) clue.sendingHint = true;
    try {
      const parts = scheduled ? studyMessages(content) : [content];
      for (const [index, part] of parts.entries()) {
        if (!current()) return;
        const controls = index === parts.length - 1 ? rating : undefined;
        const status = await postChannelReply(session.channelId, token, part, current, controls, nextId);
        if (status === null) return;
        if (status < 200 || status >= 300) {
          turn.outcome = "failed";
          console.warn({ event: "gateway.channel_reply_failed", runId, status });
          return;
        }
        this.replyDelivered(session.id, part);
        console.log({ event: "gateway.channel_reply", runId, status });
      }
      sent = true;
      turn.outcome = "delivered";
      if (clue && clue.hint < clue.hints.length) clue.hint++;
    } catch {
      turn.outcome = "failed";
      console.warn({ event: "gateway.channel_reply_failed", runId });
    } finally {
      if (clue) clue.sendingHint = false;
      if (pending) this.practiceDelivered(pending, sent);
      if (!sent && nextId && item && session.practice === item && item.phase === "answered") item.phase = "waiting";
    }
  }
}

// Public requests enter through the Discord handler.
export default {
  /** Keep the command trace open across the immediate acknowledgement. */
  fetch(request, env, ctx) {
    return handleDiscord(request, env, ctx, (runId, started, work) =>
      traceTurn(env, ctx, runId, "command", work, started));
  },
} satisfies ExportedHandler<Env>;
