/*
 * Deliver a claimed daily reminder without the Gateway.
 *
 *   owner --> open DM --> validate channel --> post with per-date nonce
 *                ^                                  ^
 *                +------ check current each try ----+
 *
 * Retry transient failures once per endpoint. Never expose Discord errors.
 */

/** Send the due count only while the caller's daily claim is current. */
export async function sendReminder(
  token: string, ownerId: string, date: string, count: number, current: () => boolean | Promise<boolean>,
): Promise<"sent" | "cancelled" | "failed"> {
  /** Keep the body identical across attempts, even after an ambiguous timeout. */
  async function post(path: string, payload: object): Promise<Response | "cancelled" | "failed"> {
    const body = JSON.stringify(payload);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!await current()) return "cancelled";

      const response = await fetch(`https://discord.com/api/v10${path}`, {
        method: "POST",
        headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(4_000),
      }).catch(() => null);
      if (!response) continue;
      if (response.ok) return response;

      await response.body?.cancel().catch(() => {});
      if (response.status >= 500) continue;
      if (response.status !== 429 || attempt) return "failed";

      const seconds = response.headers.get("Retry-After")?.trim();
      if (!seconds || !/^\d+(\.\d+)?$/.test(seconds) || Number(seconds) > 1) return "failed";
      await new Promise((resolve) => setTimeout(resolve, Math.ceil(Number(seconds) * 1000)));
    }
    return "failed";
  }

  const dm = await post("/users/@me/channels", { recipient_id: ownerId });
  if (typeof dm === "string") return dm;

  const channel = await dm.json<{ type?: unknown; id?: unknown }>().catch(() => null);
  if (channel?.type !== 1 || typeof channel.id !== "string" || !/^\d{17,20}$/.test(channel.id)) {
    return "failed";
  }

  const message = await post(`/channels/${channel.id}/messages`, {
    content: `You have ${count} ${count === 1 ? "card" : "cards"} due.`,
    components: [{
      type: 1,
      components: [{ type: 2, style: 1, custom_id: "start_studying", label: "Start studying" }],
    }],
    allowed_mentions: { parse: [] },
    nonce: `cloudrays:${date}`,
    enforce_nonce: true,
  });
  if (typeof message === "string") return message;

  await message.body?.cancel().catch(() => {});
  return "sent";
}
