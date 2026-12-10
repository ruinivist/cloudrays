/*
 * Worker entry point
 *
 * This file is where Wrangler connects the outside HTTP handler to the
 * Durable Object class. It does not check signatures or call the model
 * directly in the HTTP handler. Those decisions live in the modules below.
 *
 *   public HTTP request --> default.fetch --> handleDiscord
 *                                                 |
 *                                       verified owner chat
 *                                                 |
 *   env.LLM <-- generateStudyReply <-- StudyAgent.chat(prompt, runId)
 *
 * The default export is the public entry point; the named StudyAgent export
 * is the class named by the STUDY_AGENT binding and the SQLite migration in
 * wrangler.jsonc. Calling chat is an internal RPC. The run ID connects the
 * Worker and model logs without including the prompt in those logs.
 *
 * Review the two exports first. Then read discord.ts for the request and
 * reply lifetimes, study-agent-binding.ts for instance selection, and
 * model.ts for the model call and its failure messages. This slice does not
 * use SQLite for a chat transcript or implement a Discord Gateway session.
 */

import { Agent } from "agents";
import { handleDiscord } from "./discord";
import { generateStudyReply } from "./model";

/** Durable object for the owner's study state and model work. */
export class StudyAgent extends Agent<Env> {
  /** Run a single chat turn with this agent's Workers AI binding. */
  chat(prompt: string, runId: string) {
    return generateStudyReply(this.env.LLM, prompt, runId);
  }
}

// Public requests enter through the Discord handler.
export default {
  fetch: handleDiscord,
} satisfies ExportedHandler<Env>;
