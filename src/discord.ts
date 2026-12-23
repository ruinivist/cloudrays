/*
 * Discord HTTP interactions
 *
 *   POST /interactions
 *           |
 *     route + config checks
 *           |
 *     fresh timestamp + Ed25519 over (timestamp + raw body)
 *           |                                     |
 *           |                              invalid -> 401
 *           v
 *        parse JSON
 *           |
 *           +-- signed PING ----------> PONG, no owner check
 *           |
 *           v
 *        owner + bot DM check --------> private denial on failure
 *           |
 *           +-- slash command or button -> private deferred reply
 *                         |
 *                         +-- waitUntil -> StudyAgent -> PATCH original reply
 *
 * verifiedBody() caps the body at 64 KiB and checks that the timestamp is
 * fresh. It passes the untouched bytes to discord-interactions for Ed25519
 * verification. Rewriting the JSON would change the signed bytes.
 * handleDiscord() parses it only after the check passes.
 *
 * PING just checks that Discord can reach us. For commands, handleDiscord()
 * requires the signed owner identity and a one-to-one bot DM.
 *
 * Commands acknowledge without waiting for the Durable Object. All slash
 * commands except /sleep wake the signed DM. /chat and /study bind their
 * replies to the lease; management commands also work offline. Study controls
 * use the signed channel and opaque ID, never a model-supplied answer.
 * Temporary practice accepts only Next after feedback.
 * Confirm private question delivery before routing any answers. Only the
 * Start studying button wakes chat, through the same route as /study.
 * ctx.waitUntil() keeps the command running while StudyAgent handles it.
 * editReply() puts the result in the same private Discord message.
 * For Gateway replies, StudyAgent passes the channel from that turn's
 * lease to postChannelReply(), which retries only a confirmed rate limit.
 */

import {
  ButtonStyleTypes,
  InteractionResponseFlags,
  InteractionResponseType,
  InteractionType,
  MessageComponentTypes,
  verifyKey,
} from "discord-interactions";
import { ratings, type CardRef, type ReviewRating } from "./study/review.ts";
import { getStudyAgent } from "./study-agent-binding.ts";
import { attempt, localCommand, type Turn } from "./turn.ts";

type DiscordEnv = Pick<Env, "STUDY_AGENT"> & {
  DISCORD_PUBLIC_KEY?: string;
  DISCORD_OWNER_ID?: string;
};

type CommandOption = { type?: number; name?: string; value?: unknown; options?: CommandOption[] };
type RepoCommand = { action: "add" | "list" | "sync" | "remove"; name: string };
export type ReminderCommand = { schedule: "show" | "off" } | { schedule: "set"; time: string; timezone: string };

type Interaction = {
  id?: string;
  type?: number;
  application_id?: string;
  guild_id?: string;
  channel_id?: string;
  channel?: { id?: string; type?: number };
  context?: number;
  token?: string;
  user?: { id?: string };
  member?: unknown;
  data?: {
    name?: string;
    options?: CommandOption[];
    component_type?: number;
    custom_id?: string;
  };
};

// Discord request and reply defaults.
const mentionless = { parse: [] };
const snowflake = /^\d{17,20}$/;
const maxBodyBytes = 64 * 1024;
const signatureWindowMs = 300_000;

type Command =
  | { kind: "chat"; prompt: string }
  | { kind: "study" | "status" | "sleep" }
  | { kind: "schedule"; reminder: ReminderCommand; id: string; expiresAt: number; owner: string }
  | { kind: "repo"; repo: RepoCommand; id: string; expiresAt: number }
  | { kind: "next"; practiceId: string }
  | { kind: "rating"; card: CardRef; label: ReviewRating };

type Reply = string | { content: string; sessionId: string } |
  { content: string; sessionId: string; practiceId: string };
type Webhook = { applicationId: string; token: string; deadline: number };
type AgentStub = ReturnType<typeof getStudyAgent>;
type Rpc = <T>(operation: string, call: (stub: AgentStub) => T) => Promise<Awaited<T>>;

/** Offer another temporary question after feedback. */
function studyButtons(id: string) {
  return [{
    type: MessageComponentTypes.ACTION_ROW,
    components: [{
      type: MessageComponentTypes.BUTTON, style: ButtonStyleTypes.PRIMARY,
      label: "Next question", custom_id: `practice:${id}:next`,
    }],
  }];
}

/** Check Discord's nested options; StudyAgent validates the exact GitHub name. */
function repoCommand(options?: CommandOption[]): RepoCommand | undefined {
  if (!Array.isArray(options) || options.length !== 1) return;
  const sub = options[0];
  if (sub?.type !== 1 || sub.value !== undefined) return;

  const { name: action, options: args } = sub;
  if (action === "list") {
    if (args === undefined || (Array.isArray(args) && !args.length)) return { action, name: "" };
    return;
  }
  if (action !== "add" && action !== "sync" && action !== "remove") return;
  if (!Array.isArray(args) || args.length !== 1) return;

  const arg = args[0];
  if (arg?.type !== 3 || arg.name !== "repo" || arg.options !== undefined) return;
  if (typeof arg.value !== "string" || !arg.value.trim() || arg.value.length > 140) return;
  return { action, name: arg.value };
}

/** Check local time and zone syntax; StudyAgent checks IANA membership. */
function reminderCommand(options?: CommandOption[]): ReminderCommand | undefined {
  if (!Array.isArray(options) || options.length !== 1) return;
  const sub = options[0];
  if (sub?.type !== 1 || sub.value !== undefined) return;

  const { name: schedule, options: args } = sub;
  if (schedule === "show" || schedule === "off") {
    if (args === undefined || (Array.isArray(args) && !args.length)) return { schedule };
    return;
  }
  if (schedule !== "set" || !Array.isArray(args) || args.length !== 2) return;
  if (!args.every((arg) => arg?.type === 3 && arg.options === undefined)) return;

  const time = args.find((arg) => arg.name === "time")?.value;
  const timezone = args.find((arg) => arg.name === "timezone")?.value;
  if (typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return;
  if (typeof timezone !== "string" || timezone.length > 64 ||
      !/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z][A-Za-z0-9_+-]*)*$/.test(timezone)) return;
  return { schedule, time, timezone };
}

/** Accept the exact wake button or an opaque practice or rating control. */
function buttonClick(data: Interaction["data"]): Command | undefined {
  if (data?.component_type !== MessageComponentTypes.BUTTON || typeof data.custom_id !== "string") return;

  if (data.custom_id === "start_studying") return { kind: "study" };

  const match = /^(review|practice):([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?::([1-9][0-9]*))?:([A-Za-z]+)$/.exec(data.custom_id);
  if (!match) return;
  if (match[1] === "practice") {
    if (match[3] || match[4] !== "next") return;
    return { kind: "next", practiceId: match[2] };
  }

  const label = ratings.find((rating) => rating === match[4]);
  const version = Number(match[3]);
  if (label && Number.isSafeInteger(version)) return { kind: "rating", card: { id: match[2], version }, label };
}

/** Return the raw body only if Discord signed it and the timestamp is fresh. */
async function verifiedBody(request: Request, publicKey: string) {
  // Signature headers and freshness window.
  const timestamp = request.headers.get("X-Signature-Timestamp") ?? "";
  const signature = request.headers.get("X-Signature-Ed25519") ?? "";

  if (
    !/^\d{10}$/.test(timestamp) ||
    !/^[a-f0-9]{128}$/i.test(signature) ||
    Math.abs(Date.now() - Number(timestamp) * 1000) > signatureWindowMs ||
    !request.body
  ) {
    return null;
  }

  // Read the raw body into a bounded buffer.
  const reader = request.body.getReader();
  const raw = new Uint8Array(maxBodyBytes);
  let length = 0;

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;

    if (length + value.length > raw.length) {
      await reader.cancel();
      return null;
    }

    raw.set(value, length);
    length += value.length;
  }

  // Verify the timestamp and untouched body together.
  const body = raw.subarray(0, length);
  if (!await verifyKey(body, signature, timestamp, publicKey)) return null;
  return { body, expiresAt: Number(timestamp) * 1000 + signatureWindowMs };
}

/** Build an immediate private reply that cannot trigger mentions. */
function message(content: string) {
  return Response.json({
    type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
    data: { content, flags: InteractionResponseFlags.EPHEMERAL, allowed_mentions: mentionless },
  });
}

/** Split authored Markdown at Discord's limit without separating a surrogate pair. */
export function studyMessages(content: string) {
  const parts: string[] = [];
  while (content.length > 2000) {
    const end = /[\uD800-\uDBFF]/.test(content[1999]) ? 1999 : 2000;
    parts.push(content.slice(0, end));
    content = content.slice(end);
  }
  return [...parts, content];
}

/** Update the original deferred reply, with at most one retry within the deadline. */
async function editReply(
  applicationId: string, token: string, content: string, deadline: number, current?: () => Promise<boolean>, followup = false,
) {
  const webhook = `https://discord.com/api/v10/webhooks/${applicationId}/${encodeURIComponent(token)}`;
  const url = followup ? webhook : `${webhook}/messages/@original`;

  /** Patch the message once and return the status and retry delay. */
  const send = async () => {
    if (current && !await current()) return { status: null, retryAfter: NaN };
    const reply = await attempt("discord.edit", url, {
      method: followup ? "POST" : "PATCH",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(Math.min(4_000, Math.max(1, deadline - Date.now()))),
      body: JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: mentionless,
        flags: followup ? InteractionResponseFlags.EPHEMERAL : undefined }),
    });

    await reply.body?.cancel();

    return {
      status: reply.status,
      retryAfter: Number(reply.headers.get("Retry-After") ?? NaN),
    };
  };

  const { status, retryAfter } = await send();

  // Retry once for an early missing message or a short Discord rate limit.
  const delay = status === 404 ? 250 : status === 429 ? Math.ceil(retryAfter * 1000) : NaN;
  if (!Number.isFinite(delay) || delay < 0 || Date.now() + delay + 4_000 > deadline) return status;

  await new Promise((resolve) => setTimeout(resolve, delay));
  return (await send()).status;
}

/** Post in the session channel; retry one short 429 only while that lease is current. */
export async function postChannelReply(
  channelId: string, token: string, content: string, isCurrent: () => boolean, card?: CardRef,
  nextId?: string,
) {
  const components = nextId ? studyButtons(nextId) : card ? [{
    type: MessageComponentTypes.ACTION_ROW,
    components: ratings.map((label) => ({
      type: MessageComponentTypes.BUTTON,
      style: ButtonStyleTypes.PRIMARY,
      label,
      custom_id: `review:${card.id}:${card.version}:${label}`,
    })),
  }] : undefined;

  /** Send one message request and discard the response body. */
  const send = async () => {
    const reply = await attempt("discord.post", `https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: mentionless, components }),
      signal: AbortSignal.timeout(4_000),
    });
    await reply.body?.cancel();
    return { status: reply.status, retryAfter: Number(reply.headers.get("Retry-After") ?? NaN) };
  };

  // A confirmed 429 did not create a message; don't retry ambiguous failures.
  const first = await send();
  const delay = Math.ceil(first.retryAfter * 1000);
  if (first.status !== 429 || !Number.isFinite(delay) || delay < 0 || delay > 2_000) return first.status;

  await new Promise((resolve) => setTimeout(resolve, delay));
  return isCurrent() ? (await send()).status : null;
}

/** Parse only verified owner input. Components cannot impersonate slash commands. */
function parseCommand(interaction: Interaction, owner: string, expiresAt: number, runId: string): Command | Response {
  const { data, id } = interaction;
  if (interaction.type === InteractionType.MESSAGE_COMPONENT) {
    return buttonClick(data) ?? message("This interaction is not supported.");
  }

  switch (data?.name) {
    case "schedule": {
      const reminder = reminderCommand(data.options);
      if (!reminder) return message("Use /schedule show, off, or set with HH:mm and an IANA time zone.");
      if (typeof id !== "string" || !snowflake.test(id)) return message("Invalid interaction ID.");
      return { kind: "schedule", reminder, id, expiresAt, owner };
    }
    case "repo": {
      const repo = repoCommand(data.options);
      if (!repo) return message("Use /repo list or specify owner/repo for add, sync, or remove.");
      if (typeof id !== "string" || !snowflake.test(id)) return message("Invalid interaction ID.");
      return { kind: "repo", repo, id, expiresAt };
    }
    case "chat": {
      const prompt = Array.isArray(data.options) ? data.options.find(option => option?.name === "prompt")?.value : undefined;
      if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 1000) {
        console.log({ event: "discord.owner_command", runId, command: "chat" });
        return message("Send a prompt of 1 to 1,000 characters.");
      }
      return { kind: "chat", prompt: prompt.trim() };
    }
    case "study":
    case "sleep":
    case "status":
      return { kind: data.name };
    default:
      return message("This command is not supported.");
  }
}

/** Dispatch one validated action. Chat and study capture the lease inside their RPC. */
function dispatch(command: Command, channelId: string, runId: string, rpc: Rpc): Promise<Reply> {
  switch (command.kind) {
    case "chat":
      return rpc("chat", stub => stub.chat(command.prompt, runId, channelId));
    case "study":
      return rpc("study", stub => stub.study(channelId, runId));
    case "status":
      return rpc("gatewayStatus", stub => stub.gatewayStatus());
    case "sleep":
      return rpc("sleepGateway", stub => stub.sleepGateway(runId));
    case "schedule":
      return rpc("reminders", stub => stub.reminders(command.reminder, command.id, command.expiresAt, runId, command.owner));
    case "next":
      return rpc("studyAction", stub => stub.nextPractice(channelId, command.practiceId, runId));
    case "repo":
      return rpc("repo", stub => stub.repo(command.repo.action, command.repo.name, runId, command.id, command.expiresAt));
    case "rating":
      return rpc("rateReview", stub => stub.rateReview(command.card, command.label, runId));
  }
}

/** Record only delivered content and activate temporary questions after confirmation. */
async function deliver(reply: Reply, study: boolean, rpc: Rpc, turn: Turn, webhook: Webhook) {
  const { runId } = turn;
  const { applicationId, token, deadline } = webhook;
  let sent = false;
  let recordedParts = false;

  // Check the lease before each attempt, including private follow-ups.
  try {
    let status;
    if (typeof reply === "string") {
      status = await editReply(applicationId, token, reply, deadline);
    } else if (!("practiceId" in reply)) {
      const { content, sessionId } = reply;
      const parts = study ? studyMessages(content) : [content];
      recordedParts = parts.length > 1;
      for (const [index, part] of parts.entries()) {
        status = await editReply(applicationId, token, part, deadline,
          () => rpc("canDeliverSession", stub => stub.canDeliverSession(sessionId)), index > 0);
        if (status === null || status < 200 || status >= 300) break;
        if (recordedParts) await rpc("replyDelivered", stub => stub.replyDelivered(sessionId, part));
      }
    } else {
      const id = reply.practiceId;
      status = await editReply(applicationId, token, reply.content, deadline,
        () => rpc("canDeliverPractice", stub => stub.canDeliverPractice(id)));
    }
    sent = status != null && status >= 200 && status < 300;
    turn.outcome = status === null ? "suppressed" : sent ? "delivered" : "failed";
    console.log({ event: "discord.followup", runId, status });
  } catch {
    turn.outcome = "failed";
    console.warn({ event: "discord.followup_failed", runId });
  }

  if (typeof reply === "string") return;
  if ("practiceId" in reply) {
    // The ID and delivering phase make a lost acknowledgement safe to retry.
    for (let attempt = 0; attempt < 2 && Date.now() < deadline; attempt++) {
      try {
        const { practiceId } = reply;
        await rpc("practiceDelivered", stub => stub.practiceDelivered(practiceId, sent));
        break;
      } catch {
        console.warn({ event: "discord.practice_activation_failed", runId, attempt });
      }
    }
  }

  // A delivered question remains visible even if /study replaced it during the PATCH.
  if (sent && !recordedParts) {
    try {
      const { sessionId, content } = reply;
      await rpc("replyDelivered", stub => stub.replyDelivered(sessionId, content));
    } catch {
      console.warn({ event: "discord.reply_ack_failed", runId });
    }
  }
}

/** Resolve the agent only inside the deferred turn and time every RPC. */
async function runCommand(command: Command, channelId: string, env: DiscordEnv, turn: Turn, webhook: Webhook) {
  const { runId, started } = turn;
  let agent: AgentStub;
  let reply: Reply;

  /** Time each call separately, including lease checks and post-delivery acknowledgements. */
  async function rpc<T>(operation: string, call: (stub: AgentStub) => T): Promise<Awaited<T>> {
    const before = Date.now();
    let completed = false;
    try {
      const result = await call(agent);
      completed = true;
      return result;
    } finally {
      const offsetMs = before - started;
      const ms = Date.now() - before;
      turn.rpcs?.push(`${operation} +${offsetMs}ms ${ms}ms ${completed ? "completed" : "failed"}`);
      console.log({ event: "discord.rpc", runId, operation, offsetMs, ms, completed });
    }
  }

  try {
    agent = getStudyAgent(env);

    // Management commands still run if waking chat fails.
    let warning: string | null = null;
    if (command.kind === "status" || command.kind === "repo" || command.kind === "schedule") {
      try {
        warning = await rpc("wakeGateway", stub => stub.wakeGateway(channelId, runId));
      } catch {
        // A thrown RPC can invalidate the stub for all subsequent calls.
        agent = getStudyAgent(env);
        warning = "Could not start DM chat. Try again later.";
      }
    }

    reply = await dispatch(command, channelId, runId, rpc);
    if (warning && typeof reply === "string") reply = `${warning}\n${reply}`;
  } catch {
    console.warn({ event: "discord.agent_unavailable", runId });
    reply = "The study agent could not complete this request. Try again later.";
  }

  await deliver(reply, command.kind === "study", rpc, turn, webhook);
}

/** Verify Discord requests, authorize owner commands, and acknowledge them without waiting for AI. */
export async function handleDiscord(request: Request, env: DiscordEnv, ctx: ExecutionContext, commandTurn = localCommand) {
  const started = Date.now();
  const runId = crypto.randomUUID();

  // Public entry point: Discord POSTs only.
  if (new URL(request.url).pathname !== "/interactions") return new Response("Not found", { status: 404 });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });

  // Required key and owner identity.
  if (
    !env.DISCORD_PUBLIC_KEY ||
    !/^[a-f0-9]{64}$/i.test(env.DISCORD_PUBLIC_KEY) ||
    !env.DISCORD_OWNER_ID ||
    !snowflake.test(env.DISCORD_OWNER_ID)
  ) {
    console.warn({ event: "discord.not_configured", runId });
    return new Response("Discord is not configured", { status: 503 });
  }

  // Verify raw bytes before reading any interaction fields.
  const verified = await verifiedBody(request, env.DISCORD_PUBLIC_KEY);
  if (!verified) {
    console.warn({ event: "discord.invalid_signature", runId });
    return new Response("Invalid request signature", { status: 401 });
  }

  let interaction: Interaction | null;
  try {
    interaction = JSON.parse(new TextDecoder().decode(verified.body));
  } catch {
    return new Response("Invalid interaction", { status: 400 });
  }

  // Signed PINGs have no owner identity.
  if (interaction?.type === InteractionType.PING) return Response.json({ type: InteractionResponseType.PONG });

  // Owner check before command dispatch.
  const caller = interaction?.user?.id;
  if (!interaction || caller !== env.DISCORD_OWNER_ID) {
    console.warn({ event: "discord.not_owner", runId });
    return message("This command is only available to the owner.");
  }

  // Require both BOT_DM context and a one-to-one DM channel.
  const channelId = interaction.channel?.id;
  if (
    interaction.context !== 1 || interaction.channel?.type !== 1 ||
    typeof channelId !== "string" || !snowflake.test(channelId) ||
    interaction.guild_id !== undefined || interaction.member !== undefined ||
    (interaction.channel_id !== undefined && interaction.channel_id !== channelId)
  ) {
    return message("Use this interaction in a direct message with the bot.");
  }
  if (interaction.type !== InteractionType.APPLICATION_COMMAND && interaction.type !== InteractionType.MESSAGE_COMPONENT) {
    return message("This interaction is not supported.");
  }

  const command = parseCommand(interaction, caller, verified.expiresAt, runId);
  if (command instanceof Response) return command;
  console.log({ event: "discord.owner_command", runId, command: command.kind });

  // Discord identifiers for editing the original reply.
  const { application_id, token } = interaction;
  if (
    typeof application_id !== "string" ||
    !snowflake.test(application_id) ||
    typeof token !== "string" ||
    !token ||
    token.length > 512
  ) {
    return new Response("Invalid interaction", { status: 400 });
  }

  // Defer the reply without waiting for the agent.
  const webhook = { applicationId: application_id, token, deadline: Date.now() + 28_000 };
  ctx.waitUntil(commandTurn(runId, started, turn => runCommand(command, channelId, env, turn, webhook)));

  return Response.json({
    type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
    data: { flags: InteractionResponseFlags.EPHEMERAL },
  });
}
