/*
 * Keys and clicks -> actual tab handlers -> controlled fetch responses.
 * Keep each tab isolated and hold requests open to expose races and replays.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import markdownit from "markdown-it";
import katex from "katex";
import { ratings } from "../src/study/review.ts";

const note = { scope: "note", label: "Note", due: 1, children: [] };
const repo = { scope: "repo", label: "Repo", due: 1, children: [note] };
const tree = { scope: "", label: "All", due: 1, children: [repo] };
const card = { id: "abc", version: 7, prompt: "Question", answer: "Reference" };
const queue = () => Response.json({ tree, card });

/** Capture controls as the tab builds them. */
function element() {
  const children = [];
  return {
    children,
    append: (...items) => children.push(...items),
    prepend: item => children.unshift(item),
    replaceChildren: (...items) => children.splice(0, children.length, ...items),
    setAttribute: () => {}, querySelector: () => null, focus: () => {},
  };
}

/** Load a fresh module with a scripted network and restore globals after each case. */
async function tab(t) {
  const nodes = {};
  const calls = [];
  const responses = [];
  const document = {
    createElement: element,
    querySelector: selector => nodes[selector] ??= element(),
    addEventListener: (name, handler) => document[name] = handler,
  };
  for (const [name, value] of Object.entries({ markdownit, katex, document })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
    globalThis[name] = value;
  }
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return responses.shift() ?? queue();
  });
  await import(`../browser/study.js?${t.name}`);
  await setImmediate();
  const key = key => document.keydown({ key, target: nodes["#prompt"], preventDefault() {} });
  const branch = () => nodes["#tree"].children[0].children[0].children[1].children[0];
  return { nodes, calls, responses, key, branch, buttons: nodes["#ratings"].children };
}

test("Space reveals and both keys and buttons rate exactly the displayed version", async t => {
  const { nodes, calls, key, buttons, responses } = await tab(t);
  const labels = ["Again", "Hard", "Good", "Easy"];
  assert.deepEqual(ratings, labels);
  assert.deepEqual(buttons.map(button => button.textContent), labels);
  assert.match(nodes["#prompt"].innerHTML, /Question/);
  key("1");
  assert.equal(nodes["#answer"].hidden, true);
  assert.deepEqual(calls, [["/api/queue", { scope: "" }]]);

  for (const [index, rating] of labels.entries()) {
    for (const click of [false, true]) {
      key(" ");
      assert.equal(nodes["#answer"].hidden, false);
      assert.match(nodes["#answer"].innerHTML, /Reference/);
      const start = calls.length;
      responses.push(Response.json({ saved: true }));
      if (click) buttons[index].onclick();
      else key(String(index + 1));
      await setImmediate();
      assert.deepEqual(calls.slice(start), [["/api/rate", { id: "abc", version: 7, rating }], ["/api/queue", { scope: "" }]]);
    }
  }
});

test("pending save consumes one rating and recovery only reads the selected scope", async t => {
  const { nodes, calls, responses, key, buttons, branch } = await tab(t);
  await branch().children[0].children[1].onclick();
  for (const [result, message, reload] of [
    ["saved", /^$/, false], ["conflict", /already rated/, false],
    ["lost", /could not confirm/i, true], ["failed read", /Rating saved.*Could not load/, true],
  ]) {
    nodes["#show"].onclick();
    const held = Promise.withResolvers();
    responses.push(held.promise);
    const start = calls.length;
    const pending = buttons[0].onclick();
    key("2");
    buttons[2].onclick();
    assert.equal(calls.length, start + 1);
    if (result === "failed read") responses.push(new Response(null, { status: 500 }));
    if (result === "lost") held.reject(new Error("offline"));
    else held.resolve(Response.json({ saved: true }, { status: result === "conflict" ? 409 : 200 }));
    await pending;
    assert.match(nodes["#status"].textContent, message);
    assert.equal(nodes["#reload"].hidden, !reload);
    assert.equal(calls.length, start + (result === "lost" ? 1 : 2));
    if (reload) await nodes["#reload"].onclick();
    assert.equal(calls[start][0], "/api/rate");
    for (const read of calls.slice(start + 1)) assert.deepEqual(read, ["/api/queue", { scope: "repo" }]);
    assert.equal(nodes["#show"].hidden, false);
  }
});

test("disclosure preserves reveal, latest scope wins and missing scopes return to All", async t => {
  const { nodes, calls, responses, branch, key } = await tab(t);
  key(" ");
  const [line, list] = branch().children;
  const [toggle, select] = line.children;
  toggle.onclick();
  assert.ok(list.hidden);
  toggle.onclick();
  assert.equal(nodes["#answer"].hidden, false);
  assert.equal(calls.length, 1);

  const slow = Promise.withResolvers();
  responses.push(slow.promise, Response.json({ tree, card: null }));
  const first = select.onclick();
  assert.ok(nodes["#answer"].hidden);
  await list.children[0].children[0].children[0].onclick();
  slow.resolve(queue());
  await first;
  assert.match(nodes["#status"].textContent, /All caught up/);
  assert.ok(nodes["#ratings"].hidden);
  responses.push(Response.json({ missing: true }));
  await branch().children[0].children[1].onclick();
  assert.deepEqual(calls.map(([, body]) => body.scope), ["", "repo", "note", "repo", ""]);
  assert.match(nodes["#status"].textContent, /Showing All cards/);
});

test("Access redirects require navigation without replaying the rating", async t => {
  const { nodes, calls, responses, buttons } = await tab(t);
  const reload = t.mock.fn();
  t.after(() => delete globalThis.location);
  globalThis.location = { reload };

  nodes["#show"].onclick();
  responses.push({ type: "opaqueredirect" });
  await buttons[2].onclick();
  assert.match(nodes["#status"].textContent, /Could not confirm.*Sign in/);
  assert.equal(nodes["#ratings"].hidden, true);
  nodes["#reload"].onclick();
  assert.equal(reload.mock.callCount(), 1);
  assert.deepEqual(calls.map(([url]) => url), ["/api/queue", "/api/rate"]);
});
