/*
 * Fake clock + Gateway frames -> captured posts and scripted provider replies.
 * One isolate per case keeps global replacements local. Wait for pending turns
 * before inspecting posts, including replies deliberately held by the test.
 */
export const sockets = [];
export const posts = [];
export const buttons = [];
export const channel = "study";
export const reconnect = Promise.withResolvers();
export const runtimeNow = Date.now;
export const clock = {};
Date.now = () => clock.now ?? runtimeNow();

// No Discord traffic leaves this isolate.
globalThis.fetch = async (url, request) => {
  const { content, components } = JSON.parse(request.body);
  posts.push([url, content]);
  if (components) buttons.push(components[0].components);
  return new Response(null);
};

globalThis.WebSocket = class extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  sent = [];
  sequence = 0;

  /** Record every connection, including accidental duplicate wakes. */
  constructor() {
    super();
    sockets.push(this);
    if (sockets.length === 2) reconnect.resolve(this);
  }

  /** Capture outgoing protocol operations. */
  send(data) {
    this.sent.push(JSON.parse(data).op);
  }

  /** Keep the socket available for simulating late events. */
  close() {
    this.readyState = 3;
  }

  /** Deliver a serialized Gateway frame. */
  receive(frame) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
  }

  /** Send a sequenced dispatch. */
  dispatch(t, d) {
    this.receive({ op: 0, t, d, s: ++this.sequence });
  }

  /** Deliver fresh owner text or replay it with its original creation time. */
  message(channelId, content, writtenAt = ++clock.now) {
    this.dispatch("MESSAGE_CREATE", {
      type: 0, channel_id: channelId, author: { id: "owner" },
      timestamp: new Date(writtenAt).toISOString(), content,
    });
  }
};

/** Supply notes and scripted model responses without substituting the AI adapter. */
export function practiceProvider(agent, socket) {
  const sql = agent.ctx.storage.sql;
  const sha = "a".repeat(40);
  sql.exec("INSERT INTO repos VALUES ('a/notes', 'reg', ?, 'ok')", sha);
  sql.exec("INSERT INTO notes VALUES ('a/notes', 'raft.md', ?, ?)",
    "Raft uses majority votes. " + "padding ".repeat(60) + "Election timeout.", sha);
  // Script only provider responses. The note lookup and validation are real.
  const requests = [];
  const responses = [];
  const delayed = Promise.withResolvers();
  const started = Promise.withResolvers();
  const request = "Quiz me on Raft with difficult short answers.";
  const search = { name: "search_notes", args: { query: "Raft" } };
  /** Prepare a grounded question, or a deliberately unsupported quote. */
  const ask = (question, quote = "majority votes") => ({
    name: "practice_question", args: { question, answer: "hidden reference", quote, source: 1 },
  });
  agent.env.LLM = {
    /** Simulate tool calls, text feedback, quota exhaustion and delayed replies. */
    async run(_, input) {
      requests.push(input);
      const queued = responses.shift();
      if (queued === delayed.promise) started.resolve();
      const response = await queued;
      if (response === "quota") throw new Error("3036: quota");
      const message = typeof response === "string" ? { role: "assistant", content: response } : {
        role: "assistant", content: null, tool_calls: [{
          type: "function", id: `call${requests.length}`,
          function: { name: response.name, arguments: JSON.stringify(response.args) },
        }],
      };
      return Response.json({ choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }] });
    },
  };
  /** Send an owner message and await the Worker background turn. */
  const send = async (text) => {
    socket.message("study", text);
    await Promise.all(agent.turns);
    return posts.at(-1)[1];
  };
  return { requests, responses, delayed, started, request, search, ask, send };
}
