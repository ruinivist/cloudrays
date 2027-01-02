/*
 * Keys and clicks -> actual tab handlers -> controlled fetch responses.
 * Keep each tab isolated and hold requests open to expose races and replays.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { ratings } from "../src/core/review.ts";

const note = { scope: "note", label: "Note", due: 1, children: [] };
const repo = { scope: "repo", label: "Repo", due: 1, children: [note] };
const tree = { scope: "", label: "All", due: 1, children: [repo] };
const card = { id: "abc", version: 7, prompt: "Question", answer: "Reference" };
const queue = (cards = [card]) => Response.json({ tree: { ...tree, due: cards.length }, cards });

/** Load a built page with its own DOM and controlled API responses. */
async function tab(t, deck) {
  const page = deck ? "preview/preview" : "study/index";
  const html = new URL(`../dist/${page}.html`, import.meta.url);
  const { window } = new JSDOM(readFileSync(html), {
    url: deck ? "http://127.0.0.1/" : "https://study.example.com/",
  });
  t.after(() => window.close());
  for (const name of [
    "window",
    "document",
    "Node",
    "Element",
    "Text",
    "Comment",
    "customElements",
    "HTMLElement",
    "MutationObserver",
  ]) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() =>
      previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name],
    );
    globalThis[name] = window[name];
  }

  const calls = [];
  const responses = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url, init.body && JSON.parse(init.body)]);
    return responses.shift() ?? (deck ? Response.json(deck) : queue());
  });
  const get = (selector) => window.document.querySelector(selector);
  const key = (key, options = {}) =>
    window.document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }),
    );
  const script = get("script").getAttribute("src");
  await import(new URL(`.${script}?${t.name}`, html));
  await setImmediate();
  return { get, calls, responses, key };
}

test("preview resets hints, answer and focus when navigating local cards", async (t) => {
  const { get, calls, key } = await tab(t, [
    {
      ...card,
      kind: "qa",
      answer: "Reference",
      explanation: "Reason",
      slug: "a",
      path: "sr/A.md",
      hints: ["First", "Second"],
    },
    { ...card, slug: "b", path: "sr/Folder.md/B.MD", hints: [] },
  ]);
  assert.equal(get("aside"), null);
  assert.equal(document.activeElement, get("#prompt"));
  assert.equal(get("details").open, false);
  assert.doesNotMatch(get("article").textContent, /Reason|Reference/);
  get("summary").click();
  assert.equal(get("details").open, true);
  get("#show").click();
  await setImmediate();
  assert.match(get("article").textContent, /Reference[\s\S]*First[\s\S]*Second[\s\S]*Reason/);
  assert.equal(get("details[open]"), null);
  assert.equal(get("#answer").textContent.trim(), "Reference");
  assert.equal(get("details:last-child summary").textContent, "Explanation");
  assert.equal(get("#ratings"), null);
  get("#show").click();
  await setImmediate();
  assert.equal(get("#answer"), null);
  key(" ");
  await setImmediate();
  assert.ok(get("#answer"));
  key("ArrowRight");
  await setImmediate();
  assert.equal(get("details, #answer"), null);
  assert.equal(document.activeElement, get("#prompt"));
  assert.ok(get("#next").disabled);
  assert.deepEqual(
    Array.from(
      document.querySelectorAll("li li .scope"),
      (button) => button.firstChild.textContent,
    ),
    ["A", "Folder.md", "B"],
  );
  get("li li .scope").click();
  await setImmediate();
  assert.match(get("#path").textContent, /A.md/);
  assert.ok(get("#previous").disabled && get("#next").disabled);
  get("li li .scope").focus();
  get("li li .scope").click();
  await setImmediate();
  assert.equal(document.activeElement, get("#prompt"));
  assert.deepEqual(calls, [["/cards", undefined]]);
});

test("preview renders cloze blanks as lines and reveals them in place", async (t) => {
  const { get, key } = await tab(t, [
    {
      ...card,
      kind: "cloze",
      prompt: "⟦List⟧ extends ⟦Iterable⟧.",
      answer: "List extends Iterable.",
      slug: "cloze-1",
      path: "sr/A.md",
      hints: ["Check hierarchy"],
      explanation: "List is a subtype.",
    },
  ]);
  assert.equal(get("#prompt").querySelectorAll(".cloze-blank").length, 2);
  assert.equal(get("#answer"), null);
  assert.doesNotMatch(get("article").textContent, /List|Iterable|subtype/);
  key(" ");
  await setImmediate();
  assert.equal(get("#answer"), null);
  assert.equal(get("#prompt").querySelectorAll(".cloze-blank").length, 0);
  assert.deepEqual(
    Array.from(get("#prompt").querySelectorAll(".cloze-fill"), (el) => el.textContent),
    ["List", "Iterable"],
  );
  assert.match(get("article").textContent, /Check hierarchy[\s\S]*Explanation/);
  key(" ");
  await setImmediate();
  assert.equal(get("#prompt").querySelectorAll(".cloze-blank").length, 2);
  assert.equal(get("#prompt").querySelectorAll(".cloze-fill").length, 0);
});

test("hosted study reveals cloze cards in place and keeps focus on the prompt", async (t) => {
  const { get, responses, key } = await tab(t);
  responses.push(
    queue([
      {
        ...card,
        kind: "cloze",
        prompt: "⟦List⟧ extends ⟦Iterable⟧.",
        answer: "List extends Iterable.",
      },
    ]),
  );
  get("nav .scope").click();
  await setImmediate();
  assert.equal(get("#prompt").querySelectorAll(".cloze-blank").length, 2);
  assert.equal(get("#answer"), null);
  key(" ");
  await setImmediate();
  assert.equal(get("#answer"), null);
  assert.equal(document.activeElement, get("#prompt"));
  assert.equal(get("#prompt").querySelectorAll(".cloze-fill").length, 2);
  assert.ok(get("#ratings"));
});

test("tapping a cloze blank toggles it without unlocking ratings and resets on next card", async (t) => {
  const { get, responses, key } = await tab(t);
  responses.push(
    queue([
      {
        ...card,
        kind: "cloze",
        prompt: "⟦List⟧ extends ⟦Iterable⟧.",
        answer: "List extends Iterable.",
      },
    ]),
  );
  get("nav .scope").click();
  await setImmediate();
  assert.equal(get("#ratings"), null);
  get('[data-cloze="p0"]').click();
  await setImmediate();
  assert.equal(get('[data-cloze="p0"]').textContent, "List");
  assert.equal(get('[data-cloze="p1"]').className, "cloze-blank");
  assert.equal(get("#ratings"), null);
  get('[data-cloze="p0"]').click();
  await setImmediate();
  assert.equal(get('[data-cloze="p0"]').className, "cloze-blank");
  get('[data-cloze="p0"]').click();
  await setImmediate();
  assert.equal(get('[data-cloze="p0"]').textContent, "List");
  key(" ");
  await setImmediate();
  assert.equal(get("#prompt").querySelectorAll(".cloze-fill").length, 2);
  assert.ok(get("#ratings"));
  responses.push(
    Response.json({ saved: true }),
    queue([
      {
        ...card,
        id: "next",
        kind: "cloze",
        prompt: "⟦Map⟧ stores pairs.",
        answer: "Map stores pairs.",
      },
    ]),
  );
  key("3");
  await setImmediate();
  assert.equal(get('[data-cloze="p0"]').className, "cloze-blank");
  assert.equal(get("#ratings"), null);
});

test("review links to the whole note before and after reveal only when available", async (t) => {
  const { get, responses, key } = await tab(t);
  assert.equal(get("#source"), null);
  const source = "https://github.com/a/notes/blob/main/Topic.md";
  responses.push(queue([{ ...card, source }]));
  get("nav .scope").click();
  await setImmediate();
  assert.equal(get("#source").href, source);
  assert.equal(get("#source").target, "_blank");
  key(" ");
  await setImmediate();
  assert.ok(get("#ratings"));
  assert.equal(get("#source").href, source);
  responses.push(Response.json({ saved: true }));
  key("3");
  await setImmediate();
  assert.equal(get("#source"), null);
});

test("Space reveals and both keys and buttons rate exactly the displayed version", async (t) => {
  const { get, calls, key, responses } = await tab(t);
  assert.match(get("#prompt").innerHTML, /Question/);
  key("1");
  assert.equal(get("#answer"), null);
  assert.deepEqual(calls, [["/api/queue", { scope: "" }]]);

  for (const [index, rating] of ratings.entries()) {
    const click = index % 2 === 1;
    key(" ");
    await setImmediate();
    assert.equal(document.activeElement, get("#answer"));
    assert.match(get("#answer").innerHTML, /Reference/);
    const buttons = [...document.querySelectorAll("#ratings button")];
    assert.deepEqual(
      buttons.map((button) => button.textContent),
      ["Again", "Hard", "Good", "Easy"],
    );
    const start = calls.length;
    responses.push(Response.json({ saved: true }));
    if (click) buttons[index].click();
    else key(String(index + 1));
    await setImmediate();
    assert.deepEqual(calls.slice(start), [
      ["/api/rate", { id: "abc", version: 7, rating }],
      ["/api/queue", { scope: "" }],
    ]);
  }
});

const batch = Array.from({ length: 10 }, (_, i) => ({
  ...card,
  id: String(i + 1),
  prompt: "Card " + (i + 1),
}));

async function answer(get) {
  get("#show").click();
  await setImmediate();
  get("#ratings button").click();
  await setImmediate();
}

test("ratings advance immediately and refill on card eight without repeating pending or buffered cards", async (t) => {
  const { get, calls, responses } = await tab(t);
  const first = Promise.withResolvers();
  const refill = Promise.withResolvers();
  responses.push(queue(batch), first.promise);
  get("nav .scope").click();
  await setImmediate();
  await answer(get);
  assert.equal(fetch.mock.calls[2].arguments[1].keepalive, true);
  assert.match(get("#prompt").textContent, /Card 2/);
  assert.equal(document.activeElement, get("#prompt"));
  assert.equal(get("#ratings"), null);
  assert.equal(get("#due").textContent.trim(), "9 due");
  assert.equal(get("nav .scope span").textContent, "9");
  assert.equal(get("#tree").disabled, false);
  for (let i = 2; i <= 7; i++) {
    assert.equal(calls.at(-1)[0], "/api/rate");
    responses.push(Response.json({ saved: true }));
    if (i === 7) responses.push(refill.promise);
    await answer(get);
  }
  assert.match(get("#prompt").textContent, /Card 8/);
  assert.deepEqual(calls.at(-1), [
    "/api/queue",
    { scope: "", exclude: ["8", "9", "10", "1", "7"] },
  ]);
  responses.push(Response.json({ saved: true }));
  await answer(get);
  refill.resolve(queue([batch[0], batch[7], batch[8], card]));
  await setImmediate();
  first.resolve(Response.json({ saved: true }));
  for (const id of ["9", "10"]) {
    assert.match(get("#prompt").textContent, new RegExp("Card " + id));
    responses.push(Response.json({ saved: true }));
    await answer(get);
  }
  assert.match(get("#prompt").textContent, /Question/);
  assert.equal(calls.filter(([url]) => url === "/api/queue").length, 3);
});

test("a drained buffer waits for every rating before checking for newly due cards", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  const held = Promise.withResolvers();
  responses.push(
    queue(batch.slice(0, 2)),
    held.promise,
    Response.json({ saved: true }),
    queue([card]),
  );
  get("li li .scope").click();
  await setImmediate();
  await answer(get);
  await answer(get);
  key("2");
  assert.equal(calls.length, 4);
  assert.equal(get("#status").textContent, "Loading…");
  held.resolve(Response.json({ saved: true }));
  await setImmediate();
  assert.deepEqual(calls.slice(4), [["/api/queue", { scope: "repo" }]]);
  assert.match(get("#prompt").textContent, /Question/);
  responses.push(Response.json({ saved: true }), queue([]));
  await answer(get);
  assert.match(get("#status").textContent, /All caught up/);
});

test("background rating failures leave the next card usable and recovery never replays a rating", async (t) => {
  const { get, calls, responses } = await tab(t);
  for (const [status, message] of [
    [409, /already rated/],
    [503, /Could not confirm/],
    [0, /Could not confirm/],
  ]) {
    const held = Promise.withResolvers();
    responses.push(queue(batch.slice(0, 2)), held.promise);
    get("li li .scope").click();
    await setImmediate();
    await answer(get);
    get("#show").click();
    await setImmediate();
    if (status) held.resolve(new Response(null, { status }));
    else held.reject(new Error("offline"));
    await setImmediate();
    assert.match(get("#status").textContent, message);
    assert.ok(get("#ratings button"));
    assert.equal(document.activeElement, get("#answer"));
    get("#reload").click();
    await setImmediate();
    assert.deepEqual(calls.at(-1), ["/api/queue", { scope: "repo" }]);
  }
  assert.equal(calls.filter(([url]) => url === "/api/rate").length, 3);
});

test("scope changes discard a stale prefetch even when it reports a missing scope", async (t) => {
  const { get, responses, calls } = await tab(t);
  const slow = Promise.withResolvers();
  responses.push(queue(batch.slice(0, 4)), Response.json({ saved: true }), slow.promise, queue());
  get("li li .scope").click();
  await setImmediate();
  await answer(get);
  get("li li li .scope").click();
  await setImmediate();
  slow.resolve(Response.json({ missing: true }));
  await setImmediate();
  assert.deepEqual(calls.at(-1), ["/api/queue", { scope: "note" }]);
  assert.match(get("#prompt").textContent, /Question/);
});

test("disclosure preserves reveal, latest scope wins and missing scopes return to All", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  key(" ");
  const toggle = get("[aria-expanded]");
  toggle.click();
  await setImmediate();
  assert.ok(get("li li ul").hidden);
  toggle.click();
  await setImmediate();
  assert.ok(get("#answer"));
  assert.equal(calls.length, 1);

  const slow = Promise.withResolvers();
  responses.push(slow.promise, queue([]));
  get("li li .scope").click();
  await setImmediate();
  assert.equal(get("#answer"), null);
  get("li li li .scope").click();
  await setImmediate();
  slow.resolve(queue());
  await setImmediate();
  assert.equal(get("aside"), null);
  assert.match(get("#status").textContent, /All caught up/);
  assert.equal(get("#ratings, #prompt"), null);
  responses.push(Response.json({ missing: true }));
  get("li li .scope").click();
  await setImmediate();
  assert.deepEqual(
    calls.map(([, body]) => body.scope),
    ["", "repo", "note", "repo", ""],
  );
  assert.match(get("#status").textContent, /Showing All cards/);
});

test("expired Access offers sign-in without blocking buffered cards or replaying ratings", async (t) => {
  const { get, calls, responses } = await tab(t);
  const reload = t.mock.fn();
  t.after(() => delete globalThis.location);
  globalThis.location = { reload };
  responses.push(queue(batch), { type: "opaqueredirect" }, { status: 401 }, { status: 403 });
  get("nav .scope").click();
  await setImmediate();
  for (let i = 0; i < 3; i++) {
    await answer(get);
    assert.match(get("#status").textContent, /Could not confirm.*Sign in/);
    assert.ok(get("#show"));
    get("#reload").click();
  }
  assert.equal(reload.mock.callCount(), 3);
  assert.deepEqual(
    calls.slice(2).map(([url]) => url),
    Array(3).fill("/api/rate"),
  );
});

test("failed final queue reads offer a read-only retry", async (t) => {
  const { get, calls, responses } = await tab(t);
  responses.push(Response.json({ saved: true }), { status: 503 }, queue([]));
  await answer(get);
  assert.match(get("#status").textContent, /Could not load/);
  get("#reload").click();
  await setImmediate();
  assert.match(get("#status").textContent, /All caught up/);
  assert.deepEqual(
    calls.map(([url]) => url),
    ["/api/queue", "/api/rate", "/api/queue", "/api/queue"],
  );
});

test("stats appear collapsed only after reveal and reset with the next card", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  assert.equal(get("#stats"), null);
  key(" ");
  await setImmediate();
  assert.equal(get("#stats").open, false);
  get("#stats summary").click();
  assert.equal(get("#stats").open, true);
  assert.deepEqual(
    [...get("#stats").querySelectorAll("dd")].map((el) => el.textContent),
    ["New", "0", "0", "—", "—", "—"],
  );
  assert.equal(calls.length, 1);

  const stats = {
    state: "Review",
    reviews: 8,
    lapses: 1,
    stability: 14.2,
    difficulty: 6.3,
    retrievability: 0.92,
  };
  responses.push(
    Response.json({ saved: true }),
    queue([
      {
        ...card,
        id: "next",
        source: "https://example.org",
        stats,
      },
    ]),
  );
  key("3");
  await setImmediate();
  assert.equal(get("#stats"), null);
  key(" ");
  await setImmediate();
  assert.equal(get("#source + #stats").open, false);
  assert.deepEqual(
    [...get("#stats").querySelectorAll("dd")].map((el) => el.textContent),
    ["Review", "8", "1", "14.2 days", "6.3 / 10", "92%"],
  );
  assert.doesNotMatch(get("#stats").textContent, /first rating/);
});

function typeNote(text) {
  const editor = document.querySelector("aside textarea");
  editor.value = text;
  editor.dispatchEvent(new window.Event("input", { bubbles: true }));
}

test("note preview preserves links and selection, editing leaves browser shortcuts and grading alone", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  assert.match(get("aside article").textContent, /Click to add/);
  const text = "**hint** [link](https://example.org) $x$";
  responses.push(queue([{ ...card, note: text }]));
  get("nav .scope").click();
  await setImmediate();
  assert.equal(get("aside strong").textContent, "hint");
  assert.ok(get("aside .katex"));
  get("aside a").onclick = (event) => event.preventDefault();
  get("aside a").click();
  window.getSelection().selectAllChildren(get("aside strong"));
  get("aside strong").click();
  await setImmediate();
  assert.equal(get("textarea"), null);
  window.getSelection().removeAllRanges();
  get("#show").click();
  await setImmediate();
  get("aside article").focus();
  key("Enter");
  await setImmediate();
  const editor = get("textarea");
  assert.equal(document.activeElement, editor);
  assert.equal(editor.selectionStart, text.length);
  assert.equal(get("aside button"), null);
  typeNote("1234");
  for (const digit of "1234") key(digit);
  assert.equal(key("s", { ctrlKey: true }), true);
  assert.equal(key("s", { metaKey: true }), true);
  await setImmediate();
  assert.equal(calls.length, 2);
  assert.equal(get("aside button"), null);
  assert.match(get("aside header").textContent, /Note\*/);
  const first = Promise.withResolvers();
  responses.push(first.promise);
  key("Escape");
  await setImmediate();
  assert.match(get("aside header").textContent, /Note\*/);
  get("aside article").click();
  await setImmediate();
  typeNote("newer");
  first.resolve(Response.json({ saved: true, note: "1234" }));
  await setImmediate();
  assert.equal(get("textarea").value, "newer");
  assert.match(get("aside header").textContent, /Note\*/);
  responses.push(Response.json({ saved: true, note: "newer" }));
  get("#prompt").focus();
  await setImmediate();
  assert.doesNotMatch(get("aside header").textContent, /Note\*/);
  get("aside article").click();
  await setImmediate();
  typeNote("  ");
  responses.push(Response.json({ saved: true, note: null }));
  key("Escape");
  await setImmediate();
  assert.equal(document.activeElement, get("aside article"));
  assert.match(get("aside article").textContent, /Click to add/);
  assert.deepEqual(
    calls.slice(2),
    ["1234", "newer", "  "].map((note) => ["/api/note", { id: card.id, note }]),
  );
});

for (const timing of ["before", "after"]) {
  test(`undo ${timing} a save failure keeps the note dirty until confirmed`, async (t) => {
    const { get, calls, responses, key } = await tab(t);
    get("aside article").click();
    await setImmediate();
    const save = Promise.withResolvers();
    responses.push(save.promise);
    typeNote("new text");
    window.dispatchEvent(new window.Event("pagehide"));
    if (timing === "before") typeNote("");
    save.resolve(new Response(null, { status: 503 }));
    await setImmediate();
    if (timing === "after") typeNote("");
    await setImmediate();
    assert.match(get("aside header").textContent, /Note\*/);

    responses.push(Response.json({ saved: true, note: null }));
    key("Escape");
    await setImmediate();
    assert.deepEqual(calls.at(-1), ["/api/note", { id: card.id, note: "" }]);
    assert.doesNotMatch(get("aside header").textContent, /Note\*/);
  });
}

test("undoing an edit during a slow save never brings the old text back", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  responses.push(first.promise, second.promise);
  for (const text of ["oops", ""]) {
    get("aside article").click();
    await setImmediate();
    typeNote(text);
    key("Escape");
    await setImmediate();
  }
  first.resolve(Response.json({ saved: true, note: "oops" }));
  await setImmediate();
  assert.match(get("aside article").textContent, /Click to add/);
  assert.match(get("aside header").textContent, /Note\*/);
  second.resolve(Response.json({ saved: true, note: null }));
  await setImmediate();
  assert.match(get("aside article").textContent, /Click to add/);
  assert.doesNotMatch(get("aside header").textContent, /Note\*/);
  get("nav .scope").click();
  await setImmediate();
  assert.deepEqual(
    calls.filter(([url]) => url === "/api/note").map(([, { note }]) => note),
    ["oops", ""],
  );
});

test("failed blur preserves Markdown and reopening retries on exit without replaying expired requests", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  get("aside article").click();
  await setImmediate();
  typeNote("**draft**");
  responses.push(new Response(null, { status: 503 }));
  get("#show").focus();
  await setImmediate();
  assert.equal(get("aside strong").textContent, "draft");
  assert.ok(get("aside [role=alert]"));
  for (const response of [{ status: 401 }, { status: 403 }, { type: "opaqueredirect" }]) {
    get("aside article").click();
    await setImmediate();
    assert.equal(get("textarea").value, "**draft**");
    responses.push(response);
    key("Escape");
    await setImmediate();
    assert.match(get("aside [role=alert]").textContent, /Sign in/);
    window.dispatchEvent(new window.Event("pagehide"));
  }
  assert.equal(calls.length, 5);
  assert.match(get("aside header").textContent, /Note\*/);
});

test("rating advances before a failed note write and reports it alongside queue status", async (t) => {
  const { get, calls, responses } = await tab(t);
  get("#show").click();
  get("aside article").click();
  await setImmediate();
  typeNote("remember");
  const save = Promise.withResolvers();
  responses.push(save.promise, Response.json({ saved: true }), queue([]));
  get("#ratings button").click();
  await setImmediate();
  assert.deepEqual(
    calls.map(([url]) => url),
    ["/api/queue", "/api/note", "/api/rate", "/api/queue"],
  );
  assert.equal(get("aside"), null);
  save.resolve({ status: 409 });
  await setImmediate();
  assert.match(get("#status").textContent, /All caught up.*previous note/);
});

test("scope changes isolate returning drafts and serialize saves across panels", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  const save = Promise.withResolvers();
  responses.push(save.promise, queue([{ ...card, id: "b", note: "other" }]), queue());
  get("aside article").click();
  await setImmediate();
  typeNote("first");
  get("li li .scope").click();
  await setImmediate();
  assert.match(get("aside article").textContent, /other/);
  get("nav .scope").click();
  await setImmediate();
  get("aside article").click();
  await setImmediate();
  typeNote("second");
  key("Escape");
  await setImmediate();
  assert.equal(calls.length, 4);
  responses.push(Response.json({ saved: true, note: "second" }));
  save.resolve(Response.json({ saved: true, note: "first" }));
  await setImmediate();
  assert.deepEqual(calls[4], ["/api/note", { id: card.id, note: "second" }]);
  assert.equal(get("aside article").textContent.trim(), "second");
  assert.doesNotMatch(get("aside header").textContent, /Note\*/);
});

test("hidden and pagehide share one keepalive request and queue the latest edit", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  get("aside article").click();
  await setImmediate();
  typeNote("first");
  const save = Promise.withResolvers();
  responses.push(save.promise, Response.json({ saved: true, note: "second" }));
  document.dispatchEvent(new window.Event("visibilitychange"));
  window.dispatchEvent(new window.Event("pagehide"));
  const init = fetch.mock.calls[1].arguments[1];
  assert.equal(init.keepalive, true);
  assert.equal(init.headers["X-Study"], "1");
  typeNote("second");
  key("Escape");
  await setImmediate();
  assert.equal(calls.length, 2);
  save.resolve(Response.json({ saved: true, note: "first" }));
  await setImmediate();
  assert.deepEqual(calls[2], ["/api/note", { id: card.id, note: "second" }]);
  assert.equal(get("aside article").textContent.trim(), "second");
});

test("note pane highlights @agent and @agents tags while card prompts leave them plain", async (t) => {
  const { get, responses } = await tab(t);
  responses.push(
    queue([
      {
        ...card,
        prompt: "Check @agent and @agents",
        note: "@agent: check this and tell @agents.",
      },
    ]),
  );
  get("nav .scope").click();
  await setImmediate();
  assert.equal(get("#prompt .focus"), null);
  assert.deepEqual(
    [...get("aside article").querySelectorAll("span.focus")].map((el) => el.textContent),
    ["@agent", "@agents"],
  );
  assert.match(get("aside article").innerHTML, /<span class="focus">@agent<\/span>: check this/);
});

const deck = (cards) => Response.json({ tree: { ...tree, due: 0, total: cards.length }, cards });
const published = [
  { ...card, id: "one", path: "Repo / Note", source: "https://example.org", hints: ["Clue"] },
  {
    ...card,
    id: "two",
    path: "Repo / Other",
    kind: "cloze",
    prompt: "⟦List⟧ extends [docs](https://example.org).",
    answer: "List extends docs.",
  },
];
const modes = () => [...document.querySelectorAll("#modes button")];

/** Switch to Browse with a controlled deck. */
async function browse(responses, cards = published) {
  responses.push(deck(cards));
  modes()[1].click();
  await setImmediate();
}

test("Browse shows undue prompts without answers and opens cards that cannot be rated", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  await browse(responses);
  assert.deepEqual(calls.at(-1), ["/api/browse", { scope: "" }]);
  assert.equal(get("nav .scope span").textContent, "2");
  assert.equal(get("#due").textContent.trim(), "2 cards");
  assert.match(get("#grid").textContent, /Question[\s\S]*Note[\s\S]*extends[\s\S]*Other/);
  assert.doesNotMatch(get("#grid").textContent, /Reference|Clue|List/);
  assert.equal(get("aside, #prompt"), null);
  assert.deepEqual(
    [...document.querySelectorAll("#grid button")].map((el) => el.getAttribute("aria-label")),
    ["Question Note", "blank extends [docs](https://example.org). Other"],
  );

  get("#grid button").click();
  await setImmediate();
  assert.ok(get("#grid").hidden);
  assert.match(get("#due").textContent, /1 \/ 2/);
  assert.equal(get("#source").href, "https://example.org/");
  assert.ok(get("aside"));
  key(" ");
  await setImmediate();
  assert.match(get("#answer").textContent, /Reference/);
  key("3");
  assert.equal(get("#ratings, #stats"), null);

  key("ArrowRight");
  await setImmediate();
  assert.match(get("#path").textContent, /Other/);
  assert.ok(get("#prompt .cloze-blank"));
  assert.ok(get("#next").disabled);
  key("Escape");
  await setImmediate();
  assert.equal(get("#grid").hidden, false);
  assert.equal(get("aside, #prompt"), null);
  assert.equal(document.activeElement, document.querySelectorAll("#grid button")[1]);
  assert.equal(calls.length, 2);
});

test("Browse keeps a saved note when returning to its card and leaves typing alone", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  await browse(responses);
  get("#grid button").click();
  await setImmediate();
  get("aside article").click();
  await setImmediate();
  typeNote("remember");
  key("ArrowRight");
  await setImmediate();
  assert.match(get("#due").textContent, /1 \/ 2/);
  const save = Promise.withResolvers();
  responses.push(save.promise);
  key("Escape");
  await setImmediate();
  assert.ok(get("#grid").hidden);

  key("ArrowRight");
  await setImmediate();
  assert.match(get("aside article").textContent, /Click to add/);
  key("ArrowLeft");
  await setImmediate();
  save.resolve(Response.json({ saved: true, note: "remember" }));
  await setImmediate();
  assert.equal(get("aside article").textContent.trim(), "remember");
  assert.doesNotMatch(get("aside header").textContent, /Note\*/);
  assert.deepEqual(calls.at(-1), ["/api/note", { id: "one", note: "remember" }]);
  assert.equal(calls.length, 3);
});

test("Browse keeps warning about an unsaved note after returning to its card", async (t) => {
  const { get, responses, key } = await tab(t);
  await browse(responses);
  get("#grid button").click();
  await setImmediate();
  get("aside article").click();
  await setImmediate();
  typeNote("remember");
  responses.push(new Response(null, { status: 503 }));
  key("Escape");
  await setImmediate();
  for (const arrow of ["ArrowRight", "ArrowLeft"]) {
    key(arrow);
    await setImmediate();
    assert.match(get("#status").textContent, /Couldn't save the previous note/);
  }
  modes()[0].click();
  await setImmediate();
  assert.doesNotMatch(get("#status").textContent, /previous note/);
});

test("a rating that fails after switching to Browse reloads the review queue", async (t) => {
  const { get, calls, responses } = await tab(t);
  const held = Promise.withResolvers();
  responses.push(queue(batch.slice(0, 2)), held.promise);
  get("li li .scope").click();
  await setImmediate();
  await answer(get);
  await browse(responses);
  held.resolve(new Response(null, { status: 503 }));
  await setImmediate();
  assert.match(get("#status").textContent, /Could not confirm/);
  assert.equal(document.querySelectorAll("#grid li").length, 2);
  get("#reload").click();
  await setImmediate();
  assert.deepEqual(calls.at(-1), ["/api/queue", { scope: "repo" }]);
  assert.ok(get("#prompt"));
});

test("switching modes keeps the scope, drops late reads and retries the mode that failed", async (t) => {
  const { get, calls, responses } = await tab(t);
  const slow = Promise.withResolvers();
  get("li li .scope").click();
  await setImmediate();
  responses.push(slow.promise, queue());
  modes()[1].click();
  await setImmediate();
  modes()[0].click();
  await setImmediate();
  slow.resolve(deck(published));
  await setImmediate();
  assert.equal(get("#grid"), null);
  assert.match(get("#prompt").textContent, /Question/);

  responses.push(new Response(null, { status: 503 }));
  modes()[1].click();
  await setImmediate();
  assert.match(get("#status").textContent, /Could not load the cards/);
  responses.push(deck(published));
  get("#reload").click();
  await setImmediate();
  assert.equal(document.querySelectorAll("#grid li").length, 2);
  assert.deepEqual(calls.slice(2), [
    ["/api/browse", { scope: "repo" }],
    ["/api/queue", { scope: "repo" }],
    ["/api/browse", { scope: "repo" }],
    ["/api/browse", { scope: "repo" }],
  ]);
});
