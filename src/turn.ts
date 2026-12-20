/*
 * Turn-local metadata
 *
 *   deferred command / Gateway / RPC -> async context -> model + HTTP attempts
 *
 * Concurrent messages never share a mutable current run. Keep URLs, headers,
 * bodies and thrown values out of the events, including on network failure.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import type { Telemetry } from "ai";

export type Turn = {
  runId: string;
  started: number;
  outcome: "completed" | "delivered" | "failed" | "suppressed";
  integration?: Telemetry;
  thinking?: boolean;
  rejectedTools?: string[];
  attempts?: string[];
  rpcs?: string[];
};

export const turns = new AsyncLocalStorage<Turn>();

/** Record rejected tool names without copying model arguments into trace metadata. */
export function rejectTool(name: string, correction: string) {
  const turn = turns.getStore();
  if (turn) (turn.rejectedTools ??= []).push(name);
  return correction;
}

/** Keep command handling usable without a remote exporter. */
export async function localCommand(runId: string, started: number, work: (turn: Turn) => Promise<void>) {
  const turn: Turn = { runId, started, outcome: "suppressed" };
  await turns.run(turn, work, turn);
}

/** Record one attempt through response headers, leaving retries to the caller. */
export async function attempt(operation: "discord.edit" | "discord.post" | "github" | "github.download" |
  "web.search" | "web.fetch", url: string, init: RequestInit) {
  const turn = turns.getStore();
  if (!turn) return fetch(url, init);

  const started = Date.now();
  let status;
  try {
    const response = await fetch(url, init);
    status = response.status;
    return response;
  } finally {
    const offsetMs = started - turn.started;
    const ms = Date.now() - started;
    turn.attempts?.push(`${operation} +${offsetMs}ms ${ms}ms ${status ?? "failed"}`);
    console.log({ event: "http.attempt", runId: turn.runId, operation, offsetMs, ms, status: status ?? "failed" });
  }
}
