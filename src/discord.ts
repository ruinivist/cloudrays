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
 * Only owner clicks on Remember this or Add all can request enrollment.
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
import { attempt, localCommand } from "./turn.ts";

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
const studyLabels = {
  remember: "Remember this", next: "Next question", all: "Add all", preview: "Preview", practice: "Practice only",
} as const;
export type StudyAction = keyof typeof studyLabels;
type StudyClick = { studyAction: StudyAction; id: string };
type Preview = { content: string; previewId: string; embeds: { title: string; description: string }[] };

/** Both private slash responses and DM messages use identical opaque controls. */
function studyButtons(id: string, proposal: boolean) {
  const actions: StudyAction[] = proposal ? ["all", "preview", "practice"] : ["remember", "next"];
  return [{
    type: MessageComponentTypes.ACTION_ROW,
    components: actions.map(action => ({
      type: MessageComponentTypes.BUTTON, style: ButtonStyleTypes.PRIMARY,
      label: studyLabels[action], custom_id: `practice:${id}:${action}`,
    })),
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
function buttonClick(data: Interaction["data"]) {
  if (data?.component_type !== MessageComponentTypes.BUTTON || typeof data.custom_id !== "string") return;

  if (data.custom_id === "start_studying") return "study" as const;

  const match = /^(review|practice):([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?::([1-9][0-9]*))?:([A-Za-z]+)$/.exec(data.custom_id);
  if (!match) return;
  if (match[1] === "practice") {
    if (match[3] || !Object.hasOwn(studyLabels, match[4])) return;
    return { studyAction: match[4] as StudyAction, id: match[2] };
  }

  const label = ratings.find((rating) => rating === match[4]);
  const version = Number(match[3]);
  if (label && Number.isSafeInteger(version)) return { card: { id: match[2], version }, label };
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

/** Update the original deferred reply, with at most one retry within the deadline. */
async function editReply(
  applicationId: string, token: string, content: string, deadline: number, current?: () => Promise<boolean>,
  extra?: { components: ReturnType<typeof studyButtons> } | { embeds: Preview["embeds"] },
) {
  const url = `https://discord.com/api/v10/webhooks/${applicationId}/${encodeURIComponent(token)}/messages/@original`;

  /** Patch the message once and return the status and retry delay. */
  const send = async () => {
    if (current && !await current()) return { status: null, retryAfter: NaN };
    const reply = await attempt("discord.edit", url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(Math.min(4_000, Math.max(1, deadline - Date.now()))),
      body: JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: mentionless, ...extra }),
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
  controls?: { id: string; proposal: boolean },
) {
  const components = controls ? studyButtons(controls.id, controls.proposal) : card ? [{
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

  // Never interpret component data as a slash command.
  let command: "chat" | "study" | "status" | "sleep" | (RepoCommand & { id: string }) |
    { reminder: ReminderCommand; id: string } | { card: CardRef; label: ReviewRating } | StudyClick;
  if (interaction.type === InteractionType.MESSAGE_COMPONENT) {
    const click = buttonClick(interaction.data);
    if (!click) return message("This interaction is not supported.");
    command = click;
  } else if (interaction.data?.name === "schedule") {
    const reminder = reminderCommand(interaction.data.options);
    if (!reminder) return message("Use /schedule show, off, or set with HH:mm and an IANA time zone.");
    if (typeof interaction.id !== "string" || !snowflake.test(interaction.id)) return message("Invalid interaction ID.");
    command = { reminder, id: interaction.id };
  } else if (interaction.data?.name === "repo") {
    const repo = repoCommand(interaction.data.options);
    if (!repo) return message("Use /repo list or specify owner/repo for add, sync, or remove.");
    if (typeof interaction.id !== "string" || !snowflake.test(interaction.id)) return message("Invalid interaction ID.");
    command = { ...repo, id: interaction.id };
  } else {
    const name = interaction.data?.name;
    if (name !== "chat" && name !== "study" && name !== "status" && name !== "sleep") {
      return message("This command is not supported.");
    }
    command = name;
  }
  const label = typeof command === "string" ? command : "action" in command ? "repo" :
    "reminder" in command ? "schedule" : "studyAction" in command ? command.studyAction : "rating";
  console.log({ event: "discord.owner_command", runId, command: label });

  // Only /chat takes a prompt.
  let query = "";
  if (command === "chat") {
    const prompt = Array.isArray(interaction.data?.options)
      ? interaction.data.options.find((option) => option?.name === "prompt")?.value
      : undefined;
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 1000) {
      return message("Send a prompt of 1 to 1,000 characters.");
    }
    query = prompt.trim();
  }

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
  const deadline = Date.now() + 28_000;

  ctx.waitUntil(commandTurn(runId, started, async turn => {
    // A practice question stays inert until the private follow-up succeeds.
    let reply: string | { content: string; sessionId: string } |
      { content: string; sessionId: string; practiceId: string; proposal?: boolean } | Preview;
    let agent: ReturnType<typeof getStudyAgent>;

    /** Time each call separately, including lease checks and post-delivery acknowledgements. */
    async function rpc<T>(operation: string, call: (stub: typeof agent) => T): Promise<Awaited<T>> {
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

      // Chat and study wake inside their own RPC to capture the exact lease.
      let warning: string | null = null;
      if (interaction.type === InteractionType.APPLICATION_COMMAND &&
          command !== "sleep" && command !== "chat" && command !== "study") {
        try {
          warning = await rpc("wakeGateway", stub => stub.wakeGateway(channelId, runId));
        } catch {
          // A thrown RPC can invalidate the stub for all subsequent calls.
          agent = getStudyAgent(env);
          warning = "Could not start DM chat. Try again later.";
        }
      }

      switch (command) {
        case "chat":
          reply = await rpc("chat", stub => stub.chat(query, runId, channelId));
          break;
        case "study":
          reply = await rpc("study", stub => stub.study(channelId, runId));
          break;
        case "status":
          reply = await rpc("gatewayStatus", stub => stub.gatewayStatus());
          break;
        case "sleep":
          reply = await rpc("sleepGateway", stub => stub.sleepGateway(runId));
          break;
        default:
          if ("reminder" in command) {
            reply = await rpc("reminders", stub => stub.reminders(command.reminder, command.id, verified.expiresAt, runId, caller));
            break;
          }
          if ("studyAction" in command) {
            reply = await rpc("studyAction", stub => stub.studyAction(channelId, command.id, command.studyAction, runId));
            break;
          }
          reply = "action" in command
            ? await rpc("repo", stub => stub.repo(command.action, command.name, runId, command.id, verified.expiresAt))
            : await rpc("rateReview", stub => stub.rateReview(command.card, command.label, runId));
      }
      if (warning && typeof reply === "string") reply = `${warning}\n${reply}`;
    } catch {
      console.warn({ event: "discord.agent_unavailable", runId });
      reply = "The study agent could not complete this request. Try again later.";
    }

    // Deliver the answer within the follow-up budget.
    let sent = false;
    try {
      let status;
      if (typeof reply === "string") {
        status = await editReply(application_id, token, reply, deadline);
      } else if ("sessionId" in reply && !("practiceId" in reply)) {
        const { content, sessionId } = reply;
        status = await editReply(application_id, token, content, deadline,
          () => rpc("canDeliverSession", stub => stub.canDeliverSession(sessionId)));
      } else {
        const result = reply;
        const preview = "previewId" in result;
        const id = preview ? result.previewId : result.practiceId;
        const extra = preview ? { embeds: result.embeds } :
          result.proposal ? { components: studyButtons(id, true) } : undefined;
        status = await editReply(application_id, token, reply.content, deadline,
          () => rpc("canDeliverPractice", stub => stub.canDeliverPractice(id, preview)), extra);
      }
      sent = status !== null && status >= 200 && status < 300;
      turn.outcome = status === null ? "suppressed" : sent ? "delivered" : "failed";
      console.log({ event: "discord.followup", runId, status });
    } catch {
      turn.outcome = "failed";
      console.warn({ event: "discord.followup_failed", runId });
    }
    if (typeof reply !== "string" && "practiceId" in reply) {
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
    if (sent && typeof reply !== "string" && "sessionId" in reply) {
      try {
        const { sessionId, content } = reply;
        await rpc("replyDelivered", stub => stub.replyDelivered(sessionId, content));
      } catch {
        console.warn({ event: "discord.reply_ack_failed", runId });
      }
    }
  }));

  return Response.json({
    type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
    data: { flags: InteractionResponseFlags.EPHEMERAL },
  });
}
