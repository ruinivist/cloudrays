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
 *            -> reference answer + buttons -> signed rating -> SQLite
 *   practice -> delivering -> waiting -> feedback -> answered -> Next
 *                   |              (memory only, no study mutations)
 *             failed delivery: discard
 *   set -> Preview / Practice only: same candidates, no regeneration
 *       -> Add all / Remember this: current signed selection -> SQLite
 *
 * Closing discards unanswered questions. Once answered, the
 * pending rating lives in SQLite and does not need a connected Gateway.
 *
 *   /repo -> Repositories -> GitHub snapshot -> SQLite full-text index
 *   /schedule set -> SDK job -> arm next date -> count due -> claim day -> DM
 *             off -> invalidate version before canceling the pending job
 *
 * The opt-in belongs to the signed owner, not the fixed-name object.
 * The signed interaction ID orders schedule changes. Stale callbacks and
 * retries recheck that version, independently of the Gateway lease. Claim
 * the local date before network I/O: prefer a missed DM over a duplicate
 * after a crash. /status reads both schedules even when chat is asleep.
 */

import { Agent } from "agents";
import { handleDiscord, postChannelReply, type ReminderCommand, type ReviewRating, type StudyAction } from "./discord";
import { DiscordGateway } from "./gateway";
import { generateStudyReply, practiceFeedback, type ChatMessage, type Practice } from "./model";
import { sendReminder } from "./reminder-dm";
import { nextReminder, reminderDay } from "./reminder-time";
import { Repositories, type RepoAction } from "./repositories";
import { traceTurn } from "./tracing";
import type { Turn } from "./turn";
import { answerCard, enrollCards, get_due_cards, initStudy, record_fsrs_review, type Question } from "./tools/study";

type StudyEnv = Env & {
  DISCORD_BOT_TOKEN?: string; DISCORD_OWNER_ID?: string; GITHUB_TOKEN?: string; TAVILY_API_KEY?: string;
};
type Reminder = { owner: string; version: string; time: string; zone: string; job: string; next: number };
type Candidate = Practice & { id: string };
type ChannelSession = {
  channelId: string;
  id: string;
  openedAt: number;
  deadline: number;
  history: ChatMessage[];
  scheduleId?: string;
  expiryAttempt?: symbol;
  question?: Question & { selectedAt: number };
  latestChat?: string;
  set?: { id: string; items: Candidate[]; phase: "delivering" | "ready" | "practicing"; selectedAt: number; index: number };
  practice?: Candidate & {
    phase: "delivering" | "waiting" | "feedback" | "answered" | "next"; selectedAt: number;
  };
};

const idleMs = 10 * 60_000;
// Outlast the private follow-up budget, but not an indefinitely renewed lease.
const deliveryMs = 30_000;

/** Release only an unacknowledged question, leaving the set cursor available for retry. */
function expireDelivery(session: ChannelSession) {
  if (session.practice?.phase === "delivering" && Date.now() - session.practice.selectedAt >= deliveryMs) {
    session.practice = undefined;
  }
}

/** Number each distinct revision link once; previews use the same source numbers. */
function describeSet(items: Candidate[]) {
  const urls = [...new Set(items.map(item => item.url))];
  const links = urls.map((url, index) => `[${index + 1}](<${url}>)`).join(" ");
  return { urls, content: `${items.length} questions. Sources: ${links}` };
}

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
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS search_usage (month TEXT PRIMARY KEY, attempts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS reminder (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1), owner TEXT NOT NULL, version TEXT NOT NULL,
        time TEXT NOT NULL, zone TEXT NOT NULL, job TEXT NOT NULL, next INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reminder_days (
        owner TEXT NOT NULL, day TEXT NOT NULL, outcome TEXT NOT NULL, PRIMARY KEY (owner, day)
      );
    `);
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

    if (!session.question) {
      const card = get_due_cards(this.ctx.storage.sql);
      if (card) session.question = { ...card, selectedAt: Date.now() };
    }
    console.log({ event: "study.question", runId, due: !!session.question });
    if (!session.question) return { sessionId: session.id, content: "No cards are due." };

    const notice = session.practice ? "Practice ended. This is a scheduled review.\n\n" : "";
    session.practice = undefined;
    session.set = undefined;
    session.latestChat = undefined;
    const wait = this.#gateway?.state === "connected" ? "" : "Wait for /status to show connected before answering. ";
    const content = `${notice}${session.question.prompt.slice(0, 1750)}\n\n${wait}Reply here with your answer.`;
    return { sessionId: session.id, content };
  }

  /** Apply a signed owner rating without waking or extending the channel. */
  rateReview(reviewId: string, rating: ReviewRating, runId: string) {
    const due = record_fsrs_review(this.ctx.storage, reviewId, rating);
    console.log({ event: "study.rating", runId, reviewId, applied: due !== null });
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
    const reply = await generateStudyReply(this.env.LLM, prompt, runId, this.ctx.storage.sql, undefined,
      this.env.TAVILY_API_KEY, history, timeoutMs);
    if (session !== this.#session) return "DM session closed. Run /chat again.";
    if (typeof reply === "string") return { sessionId: session.id, content: reply };
    if (session.question) return { sessionId: session.id, content: "Answer your scheduled review before starting practice." };
    expireDelivery(session);
    if (session.practice && session.practice.phase !== "answered") {
      return { sessionId: session.id, content: "Finish the current practice question first." };
    }
    if (session.latestChat !== runId) return { sessionId: session.id, content: "The practice session changed. Ask again." };
    if (Array.isArray(reply)) {
      if (!reply.every(item => this.#allowed(item))) return { sessionId: session.id, content: "A source was removed. Ask again." };
      const items = reply.map(item => ({ ...item, id: crypto.randomUUID() }));
      const id = crypto.randomUUID();
      session.practice = undefined;
      session.set = { id, items, phase: "delivering", selectedAt: Date.now(), index: 0 };
      const content = `${describeSet(items).content}\nNothing saved yet. Preview privately or choose how to study.`;
      return { content, sessionId: session.id, practiceId: id, proposal: true as const };
    }
    session.set = undefined;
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
  canDeliverPractice(id: string, preview = false) {
    const set = this.#session?.set;
    if (set?.id === id) {
      const current = preview ? set.phase === "ready" : set.phase === "delivering" && Date.now() - set.selectedAt < deliveryMs;
      return current && set.items.every(item => this.#allowed(item));
    }
    const item = this.#session?.practice;
    return item?.id === id && item.phase === "delivering" &&
      Date.now() - item.selectedAt < deliveryMs && this.#allowed(item);
  }

  /** Only a successfully delivered question may claim the owner's next message. */
  practiceDelivered(id: string, sent: boolean) {
    const session = this.#session;
    if (session?.set?.id === id && session.set.phase === "delivering") {
      if (sent && this.canDeliverPractice(id)) session.set.phase = "ready";
      else session.set = undefined;
      return;
    }
    const item = session?.practice;
    if (!session || item?.id !== id || item.phase !== "delivering") return;
    if (!sent || !this.canDeliverPractice(id)) session.practice = undefined;
    else {
      item.selectedAt = Date.now();
      item.phase = "waiting";
    }
  }

  /** Resolve signed controls against the live selection; button data never supplies card text. */
  studyAction(channelId: string, id: string, action: StudyAction, runId: string) {
    const session = this.#session;
    const stale = "This question or study set is no longer active.";
    if (!session || session.channelId !== channelId) return stale;
    if (action === "next" || action === "remember") {
      const item = session.practice;
      if (item?.id !== id || item.phase !== "answered" || !this.#allowed(item)) return stale;
      if (action === "next") return traceTurn(this.env, this.ctx, runId, "rpc",
        () => this.#nextPractice(session, item, runId));
      return this.#enroll([item], runId);
    }

    const set = session.set;
    if (set?.id !== id || set.phase === "delivering" || !set.items.every(item => this.#allowed(item))) return stale;
    // After a failed question delivery, Practice only can retry that same candidate.
    if (action === "practice") expireDelivery(session);
    if (set.phase === "practicing" && (action !== "practice" || session.practice)) return stale;
    if (action === "preview") {
      const { urls, content } = describeSet(set.items);
      const embeds = set.items.map((item, index) => ({
        title: `Question ${index + 1} · Source ${urls.indexOf(item.url) + 1}`,
        description: `${item.question}\n\n**Reference answer**\n${item.answer}`,
      }));
      return { content, embeds, previewId: id };
    }
    if (action === "all") {
      const result = this.#enroll(set.items, runId);
      session.set = undefined;
      return result;
    }
    if (action !== "practice") return stale;

    // Choosing practice invalidates the bulk confirmation, not the candidate IDs.
    set.phase = "practicing";
    session.latestChat = runId;
    return this.#offer(session, runId, set.items[set.index]);
  }

  /** Insert only missing IDs. A failed transaction leaves the selection available for retry. */
  #enroll(items: Candidate[], runId: string) {
    const added = enrollCards(this.ctx.storage, items);
    console.log({ event: "study.enrollment", runId, selected: items.length, added });
    if (!added) return "Already enrolled. No schedules changed.";
    return `Added ${added} ${added === 1 ? "card" : "cards"} to /study. No rating recorded.`;
  }

  /** Consume a signed Next click on the original lease, once, without waking a socket. */
  async #nextPractice(session: ChannelSession, item: NonNullable<ChannelSession["practice"]>, runId: string) {
    session.latestChat = runId;
    if (session.set?.phase === "practicing") {
      const next = session.set.items[session.set.index + 1];
      if (!next) {
        session.practice = undefined;
        session.set = undefined;
        return "Set complete. Ask for more practice whenever you're ready.";
      }
      if (!this.#allowed(next)) return "This practice source was removed. Ask for a new question.";
      session.set.index++;
      return this.#offer(session, runId, next);
    }
    item.phase = "next";
    const reply = await generateStudyReply(this.env.LLM, item.request, runId, this.ctx.storage.sql, item);
    if (this.#session !== session || session.practice !== item) return "Practice ended.";
    item.phase = "answered";
    if (!this.#allowed(item)) return "This practice source was removed. Ask for a new question.";
    if (typeof reply === "string") return reply;
    if (Array.isArray(reply)) return "Ask for a new practice question.";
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

  /** An absent row or an empty job means off. Retain the version across opt-out. */
  #reminder(): Reminder | undefined {
    return this.ctx.storage.sql.exec<Reminder>("SELECT * FROM reminder WHERE owner = ?", this.env.DISCORD_OWNER_ID ?? "").toArray()[0];
  }

  /** Moving the check later or opting back in cannot reopen a completed local date. */
  #nextCheck(owner: string, time: string, zone: string, now: number) {
    let next = nextReminder(time, zone, now);
    const sql = this.ctx.storage.sql;
    while (sql.exec("SELECT 1 FROM reminder_days WHERE owner = ? AND day = ?", owner, reminderDay(zone, next)).toArray().length) {
      next = nextReminder(time, zone, next);
    }
    return next;
  }

  /** Count only enrolled cards, without retiring pending ratings as /study does. */
  #due() {
    return this.ctx.storage.sql.exec<{ count: number }>("SELECT count(*) AS count FROM cards WHERE due <= ?", Date.now()).one().count;
  }

  /** Share one readout between /schedule show and /status. */
  #reminderStatus(row = this.#reminder()) {
    if (!row?.job) return "Reminders: off. Use /schedule set to enable.";
    const next = row.next < Date.now() - 300_000 ? "overdue; use /schedule set to reset" : `<t:${row.next / 1000}:F>`;
    return `Reminders: ${row.time} ${row.zone}. Next check: ${next}.`;
  }

  /** Publish a new job before retiring the old one. A newer signed command always wins. */
  async reminders(command: ReminderCommand, version: string, expiresAt: number, runId: string, owner: string) {
    if (!owner || owner !== this.env.DISCORD_OWNER_ID) return "The configured owner changed. Send the command again.";
    if (command.schedule === "show") return this.#reminderStatus();
    const stale = "Schedule command expired or superseded. Check /schedule show.";
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt || BigInt(version) <= BigInt(this.#reminder()?.version ?? 0)) return stale;

    let time = "", zone = "", job = "", next = 0;
    if (command.schedule === "set") {
      if (!this.env.DISCORD_BOT_TOKEN) return "Reminders need a bot token.";
      time = command.time;
      zone = command.timezone;
      try {
        next = this.#nextCheck(owner, time, zone, Date.now());
      } catch {
        return "Use a 24-hour time and an IANA time zone, for example 19:00 and Asia/Kolkata.";
      }
      try {
        job = (await this.schedule(new Date(next), "dailyReminder", { version, at: next })).id;
      } catch {
        console.warn({ event: "reminder.schedule_failed", runId });
        return "Could not schedule reminders. Your previous setting is unchanged.";
      }
    }

    const previous = this.ctx.storage.sql.exec<Reminder>("SELECT * FROM reminder").toArray()[0];
    if (owner !== this.env.DISCORD_OWNER_ID || Date.now() > expiresAt || BigInt(version) <= BigInt(previous?.version ?? 0)) {
      await this.#cancelJob(job, runId);
      return stale;
    }
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO reminder VALUES (1, ?, ?, ?, ?, ?, ?)", owner, version, time, zone, job, next);
    console.log({ event: "reminder.changed", runId, next, enabled: !!job });
    await this.#cancelJob(previous?.job, runId);
    return this.#reminderStatus();
  }

  /** Rearm before Discord I/O, even on empty days and when DMs are blocked. */
  async dailyReminder({ version, at }: { version: string; at: number }) {
    const row = this.#reminder();
    const now = Date.now();
    if (!row?.job || row.version !== version || row.next !== at || now < at) return;

    const runId = crypto.randomUUID();
    const next = this.#nextCheck(row.owner, row.time, row.zone, now);
    const job = await this.schedule(new Date(next), "dailyReminder", { version, at: next });
    const sql = this.ctx.storage.sql;
    const changed = sql.exec("UPDATE reminder SET job = ?, next = ? WHERE owner = ? AND version = ? AND next = ?",
      job.id, next, this.env.DISCORD_OWNER_ID ?? "", version, at);
    if (!changed.rowsWritten) {
      await this.#cancelJob(job.id, runId);
      return;
    }

    // A delayed alarm catches up only for today, and only after today's local check time.
    const day = reminderDay(row.zone, now);
    if (reminderDay(row.zone, next) === day || reminderDay(row.zone, Date.now()) !== day) return;
    if (!sql.exec("INSERT OR IGNORE INTO reminder_days VALUES (?, ?, 'pending')", row.owner, day).rowsWritten) return;
    const count = this.#due();
    console.log({ event: "reminder.check", runId, day, count, next });
    const token = this.env.DISCORD_BOT_TOKEN;
    const outcome = !count ? "empty" : token ? await sendReminder(token, row.owner, day, count, () =>
      this.#reminder()?.version === version && reminderDay(row.zone, Date.now()) === day && this.#due() > 0,
    ) : "failed";
    sql.exec("UPDATE reminder_days SET outcome = ? WHERE owner = ? AND day = ?", outcome, row.owner, day);
    console.log({ event: "reminder.delivery", runId, day, outcome });
  }

  /** Read the schedules after the slash handler's wake attempt. */
  gatewayStatus() {
    const session = this.#session;
    const state = this.#gateway?.state ?? "connecting";
    const channel = session
      ? `DM session: ${state}. Idle cutoff: <t:${Math.ceil(session.deadline / 1000)}:R>.`
      : "DM session: asleep. Any slash command except /sleep wakes chat.";
    const reminder = this.#reminder();
    const job = session && (!reminder?.next || session.deadline <= reminder.next) ? "DM expiry" :
      reminder?.next ? "reminder check" : "none";
    const status = `${channel}\nDue cards: ${this.#due()}. ${this.#reminderStatus(reminder)} Next job: ${job}.`;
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

    // Ordinary text refreshes through chat below. Answers bypass chat.
    if (practicing || feedback) {
      session.history.push({ role: "user", content: prompt });
      if (await this.wakeGateway(session.channelId, runId)) return;
    }
    if (this.#session !== session) return;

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
      // Gateway messages bypass the 28-second deferred interaction deadline.
      reply = feedback?.content ?? await this.#chat(prompt, runId, session.channelId, 36_000);
    }
    if (this.#session !== session) return;

    // Post only in the original channel, and only for its still-current lease.
    const content = typeof reply === "string" ? reply : reply.content;
    const pending = typeof reply !== "string" && "practiceId" in reply ? reply.practiceId : undefined;
    const current = () => this.#session === session && (!pending || this.canDeliverPractice(pending)) &&
      (!nextId || session.practice?.id === nextId);
    if (!current()) return;
    let sent = false;
    try {
      const controls = nextId ? { id: nextId, proposal: false } :
        pending && typeof reply !== "string" && "proposal" in reply ? { id: pending, proposal: true } : undefined;
      const status = await postChannelReply(session.channelId, token, content, current, feedback?.reviewId, controls);
      if (status === null) return;
      sent = status >= 200 && status < 300;
      turn.outcome = sent ? "delivered" : "failed";
      if (sent) {
        this.replyDelivered(session.id, content);
        console.log({ event: "gateway.channel_reply", runId, status });
      } else {
        console.warn({ event: "gateway.channel_reply_failed", runId, status });
      }
    } catch {
      turn.outcome = "failed";
      console.warn({ event: "gateway.channel_reply_failed", runId });
    } finally {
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
