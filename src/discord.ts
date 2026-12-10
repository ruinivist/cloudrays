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
 *        owner check -----------------> non-owner gets a private denial
 *           |
 *           +-- /study or /status ----> immediate private reply
 *           |
 *           +-- /chat ----------------> private deferred reply
 *                  |
 *                  +-- waitUntil -> StudyAgent -> PATCH original reply
 *
 * verifiedBody() caps the body at 64 KiB and checks that the timestamp is
 * fresh. It passes the untouched bytes to discord-interactions for Ed25519
 * verification. Rewriting the JSON would change the signed bytes.
 * handleDiscord() parses it only after the check passes.
 *
 * PING just checks that Discord can reach us. For commands, handleDiscord()
 * checks the user ID so only the owner can run them.
 *
 * For /chat, handleDiscord() replies right away so Discord won't time out.
 * ctx.waitUntil() keeps the task running while StudyAgent.chat() in
 * src/index.ts gets the answer. editReply() puts it in the same message.
 */

import {
  InteractionResponseFlags,
  InteractionResponseType,
  InteractionType,
  verifyKey,
} from "discord-interactions";
import { getStudyAgent } from "./study-agent-binding.ts";

type DiscordEnv = Pick<Env, "STUDY_AGENT"> & {
  DISCORD_PUBLIC_KEY?: string;
  DISCORD_OWNER_ID?: string;
};

type Interaction = {
  type?: number;
  application_id?: string;
  token?: string;
  user?: { id?: string };
  member?: { user?: { id?: string } };
  data?: { name?: string; options?: { name?: string; value?: unknown }[] };
};

// Discord request and reply defaults.
const mentionless = { parse: [] };
const snowflake = /^\d{17,20}$/;
const maxBodyBytes = 64 * 1024;

/** Return the raw body only if Discord signed it and the timestamp is fresh. */
async function verifiedBody(request: Request, publicKey: string) {
  // Signature headers and freshness window.
  const timestamp = request.headers.get("X-Signature-Timestamp") ?? "";
  const signature = request.headers.get("X-Signature-Ed25519") ?? "";

  if (
    !/^\d{10}$/.test(timestamp) ||
    !/^[a-f0-9]{128}$/i.test(signature) ||
    Math.abs(Date.now() - Number(timestamp) * 1000) > 300_000 ||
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
  return await verifyKey(body, signature, timestamp, publicKey) ? body : null;
}

/** Build an immediate private reply that cannot trigger mentions. */
function message(content: string) {
  return Response.json({
    type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
    data: { content, flags: InteractionResponseFlags.EPHEMERAL, allowed_mentions: mentionless },
  });
}

/** Update the original deferred reply, with at most one retry within the deadline. */
async function editReply(applicationId: string, token: string, content: string, deadline: number) {
  const url = `https://discord.com/api/v10/webhooks/${applicationId}/${encodeURIComponent(token)}/messages/@original`;

  /** Patch the message once and return the status and retry delay. */
  const send = async () => {
    const reply = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(Math.min(4_000, Math.max(1, deadline - Date.now()))),
      body: JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: mentionless }),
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

/** Verify Discord requests, authorize owner commands, and acknowledge them without waiting for AI. */
export async function handleDiscord(request: Request, env: DiscordEnv, ctx: ExecutionContext) {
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
  const body = await verifiedBody(request, env.DISCORD_PUBLIC_KEY);
  if (!body) {
    console.warn({ event: "discord.invalid_signature", runId });
    return new Response("Invalid request signature", { status: 401 });
  }

  let interaction: Interaction | null;
  try {
    interaction = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return new Response("Invalid interaction", { status: 400 });
  }

  // Signed PINGs have no owner identity.
  if (interaction?.type === InteractionType.PING) return Response.json({ type: InteractionResponseType.PONG });

  // Owner check before command dispatch.
  const caller = interaction?.member?.user?.id ?? interaction?.user?.id;
  if (caller !== env.DISCORD_OWNER_ID) {
    console.warn({ event: "discord.not_owner", runId });
    return message("This command is only available to the owner.");
  }
  if (interaction?.type !== InteractionType.APPLICATION_COMMAND) return message("This interaction is not supported.");

  // Supported slash commands.
  const command = interaction.data?.name;
  if (command !== "chat" && command !== "study" && command !== "status") {
    return message("This command is not supported.");
  }
  console.log({ event: "discord.owner_command", runId, command });

  // Immediate replies; no model work.
  if (command === "study") return message("No cards are due.");
  if (command === "status") return message("The Discord endpoint is online. DM sessions are not enabled yet.");

  // Bounded input for the model.
  const prompt = Array.isArray(interaction.data?.options)
    ? interaction.data.options.find((option) => option?.name === "prompt")?.value
    : undefined;
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 1000) {
    return message("Send a prompt of 1 to 1,000 characters.");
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

  // Defer the Discord reply without waiting for the model.
  const query = prompt.trim();
  const deadline = Date.now() + 28_000;

  ctx.waitUntil((async () => {
    // Model response or a usable fallback.
    let content: string;
    try {
      content = await getStudyAgent(env).chat(query, runId);
    } catch {
      console.warn({ event: "discord.agent_unavailable", runId });
      content = "The study agent could not complete this request. Try again later.";
    }

    // Deliver the answer within the follow-up budget.
    try {
      const status = await editReply(application_id, token, content, deadline);
      console.log({ event: "discord.followup", runId, status });
    } catch {
      console.warn({ event: "discord.followup_failed", runId });
    }
  })());

  return Response.json({
    type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
    data: { flags: InteractionResponseFlags.EPHEMERAL },
  });
}
