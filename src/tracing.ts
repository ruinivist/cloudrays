/*
 * Workers-only Agents SDK integration
 *
 *   runId -> invoke_agent -> AI SDK model/tool spans -> allowlist -> OTLP
 *
 * RPC crosses isolates. Both sides know the UUID, so its 128 bits identify
 * the trace and its low 64 bits identify the command span in that trace.
 * Model and tool content goes only to OTLP, with credentials filtered on
 * the exported copy. HTTP attempts remain metadata, never request bodies.
 * Never await export on the delivery path or rerun work after a trace error.
 */

import { otlpTracing, type OTLPSink, type OTLPTraceRequest } from "agents/observability";
import { cloudflareTelemetry } from "agents/observability/ai";
import { turns, type Turn } from "./turn.ts";

const tools = new Set(["list_repos", "list_notes", "search_notes", "read_note", "web_search", "fetch_url", "practice_question", "study_set"]);
const metadata = new Set(["gen_ai.operation.name", "gen_ai.agent.name", "gen_ai.conversation.id",
  "gen_ai.request.model", "gen_ai.provider.name", "gen_ai.usage.input_tokens", "gen_ai.usage.output_tokens",
  "gen_ai.usage.reasoning.output_tokens", "cloudrays.path"]);

const content = new Set(["gen_ai.input.messages", "gen_ai.output.messages", "gen_ai.system_instructions",
  "gen_ai.tool.definitions", "gen_ai.tool.call.arguments", "gen_ai.tool.call.result"]);

type TraceEnv = {
  OTLP?: OTLPSink;
  DISCORD_BOT_TOKEN?: string;
  GITHUB_TOKEN?: string;
  TAVILY_API_KEY?: string;
};

/** Scrub configured credentials and credential-bearing links inside SDK JSON strings. */
function redact(text: string, env: TraceEnv) {
  for (const secret of [env.DISCORD_BOT_TOKEN, env.GITHUB_TOKEN, env.TAVILY_API_KEY]) {
    if (secret) text = text.replaceAll(secret, "[redacted]");
  }
  return text.replace(/(?:https?:)?\/\/[^\s"<>\\]+/gi, url =>
    /[?@]|\/webhooks\//i.test(url) ? "[redacted URL]" : url);
}

/** Keep selected content and metadata, but not raw errors or unrecognized attributes. */
function safePayload(payload: OTLPTraceRequest, turn: Turn, path: string, env: TraceEnv) {
  const traceId = turn.runId.replaceAll("-", "");
  const commandId = traceId.slice(-16);
  return { resourceSpans: payload.resourceSpans.map(resource => ({
    ...resource,
    scopeSpans: resource.scopeSpans.map(scope => ({
      ...scope,
      spans: scope.spans.map(span => {
        const tool = span.attributes.find(attribute => attribute.key === "gen_ai.tool.name")?.value;
        const known = tool && "stringValue" in tool && tools.has(tool.stringValue);
        const attributes = span.attributes.filter(({ key }) => metadata.has(key) || (known && key === "gen_ai.tool.name"));
        if (turn.thinking !== undefined && span.name.startsWith("chat ")) {
          attributes.push({ key: "cloudrays.thinking", value: { boolValue: turn.thinking } });
        }
        for (const { key, value } of span.attributes) {
          if (content.has(key) && "stringValue" in value) {
            attributes.push({ key, value: { stringValue: redact(value.stringValue, env) } });
          }
        }
        // Failed spans end inside the SDK, so attach the summary at export for both outcomes.
        if (!span.parentSpanId) {
          attributes.push({ key: "cloudrays.outcome", value: { stringValue: turn.outcome } });
          for (const [key, entries] of [["cloudrays.attempts", turn.attempts], ["cloudrays.rpcs", turn.rpcs],
            ["cloudrays.rejected_tools", turn.rejectedTools]] as const) {
            if (entries?.length) attributes.push({ key, value: { arrayValue: {
              values: entries.map(stringValue => ({ stringValue })),
            } } });
          }
        }
        return {
          ...span,
          traceId,
          startTimeUnixNano: span.parentSpanId ? span.startTimeUnixNano : `${turn.started}000000`,
          spanId: path === "command" && !span.parentSpanId ? commandId : span.spanId,
          parentSpanId: span.parentSpanId ?? (path === "rpc" ? commandId : undefined),
          name: span.name.startsWith("execute_tool") && !known ? "execute_tool unknown" : span.name,
          status: { code: span.status.code },
          attributes,
        };
      }),
    })),
  })) };
}

/** Start a fresh scope even if a socket callback inherited a previous command's context. */
export async function traceTurn<T>(
  env: TraceEnv, ctx: Pick<ExecutionContext, "waitUntil">, runId: string,
  path: "command" | "gateway" | "rpc", work: (turn: Turn) => Promise<T>, started = Date.now(),
) {
  const turn: Turn = { runId, started, outcome: path === "rpc" ? "completed" : "suppressed" };
  let tracing;
  try {
    const exporter = env.OTLP;
    if (exporter) {
      tracing = otlpTracing({
        exporter: { ingest: payload => exporter.ingest(safePayload(payload, turn, path, env)) },
        content: true, errors: false, runtime: null, agentName: "StudyAgent", conversationId: runId,
        /** Keep only SDK categories and numeric HTTP status, never the warning payload. */
        onError({ name, fields }) {
          const { error_type, status } = fields;
          const errorType = typeof error_type === "string" &&
            ["http_error", "timeout", "type_error", "too_large", "unexpected"].includes(error_type)
            ? error_type : undefined;
          console.warn({ event: "trace.failed", runId, path, stage: name, errorType,
            status: typeof status === "number" ? status : undefined });
        },
      });
      turn.integration = cloudflareTelemetry({ tracing });
      turn.attempts = [];
      turn.rpcs = [];
    }
  } catch {
    console.warn({ event: "trace.failed", runId, path, stage: "setup" });
  }

  /** Keep the original result or exception independent of telemetry. */
  async function run() {
    try {
      return await turns.run(turn, work, turn);
    } catch (error) {
      turn.outcome = "failed";
      throw error;
    } finally {
      console.log({ event: "turn.end", runId, path, outcome: turn.outcome, ms: Date.now() - started });
    }
  }

  if (!tracing) return run();
  try {
    return await tracing.tracer.withSpan("invoke_agent StudyAgent", {
      "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": "StudyAgent",
      "gen_ai.conversation.id": runId, "cloudrays.path": path,
    }, run);
  } finally {
    try {
      ctx.waitUntil(tracing.flush().catch(() => console.warn({ event: "trace.failed", runId, path, stage: "flush" })));
    } catch {
      console.warn({ event: "trace.failed", runId, path, stage: "schedule_flush" });
    }
  }
}
