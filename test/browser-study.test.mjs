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
const queue = () => Response.json({ tree, card });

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
    Response.json({
      tree,
      card: {
        ...card,
        kind: "cloze",
        prompt: "⟦List⟧ extends ⟦Iterable⟧.",
        answer: "List extends Iterable.",
      },
    }),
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
    Response.json({
      tree,
      card: {
        ...card,
        kind: "cloze",
        prompt: "⟦List⟧ extends ⟦Iterable⟧.",
        answer: "List extends Iterable.",
      },
    }),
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
    Response.json({
      tree,
      card: {
        ...card,
        id: "next",
        kind: "cloze",
        prompt: "⟦Map⟧ stores pairs.",
        answer: "Map stores pairs.",
      },
    }),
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
  responses.push(Response.json({ tree, card: { ...card, source } }));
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

test("pending save consumes one rating and recovery only reads the selected scope", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  get("li li .scope").click();
  await setImmediate();
  for (const [result, message, reload] of [
    ["saved", /^$/, false],
    ["conflict", /already rated/, false],
    ["lost", /could not confirm/i, true],
    ["failed read", /Rating saved.*Could not load/, true],
  ]) {
    get("#show").click();
    await setImmediate();
    const held = Promise.withResolvers();
    responses.push(held.promise);
    const start = calls.length;
    get("#ratings button").click();
    key("2");
    get("#ratings button").click();
    await setImmediate();
    assert.ok(get("#tree").disabled);
    assert.equal(calls.length, start + 1);
    if (result === "failed read") responses.push(new Response(null, { status: 500 }));
    if (result === "lost") held.reject(new Error("offline"));
    else
      held.resolve(Response.json({ saved: true }, { status: result === "conflict" ? 409 : 200 }));
    await setImmediate();
    assert.match(get("#status").textContent, message);
    assert.equal(Boolean(get("#reload")), reload);
    assert.equal(calls.length, start + (result === "lost" ? 1 : 2));
    if (reload) {
      key("3");
      get("#reload").click();
      await setImmediate();
    }
    assert.equal(calls[start][0], "/api/rate");
    for (const read of calls.slice(start + 1))
      assert.deepEqual(read, ["/api/queue", { scope: "repo" }]);
    assert.ok(get("#show"));
  }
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
  responses.push(slow.promise, Response.json({ tree, card: null }));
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

test("Access redirects require navigation without replaying the rating", async (t) => {
  const { get, calls, responses } = await tab(t);
  const reload = t.mock.fn();
  t.after(() => delete globalThis.location);
  globalThis.location = { reload };

  get("#show").click();
  await setImmediate();
  responses.push({ type: "opaqueredirect" });
  get("#ratings button").click();
  await setImmediate();
  assert.match(get("#status").textContent, /Could not confirm.*Sign in/);
  assert.equal(get("#ratings"), null);
  get("#reload").click();
  assert.equal(reload.mock.callCount(), 1);
  assert.deepEqual(
    calls.map(([url]) => url),
    ["/api/queue", "/api/rate"],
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
    Response.json({
      tree,
      card: {
        ...card,
        id: "next",
        source: "https://example.org",
        stats,
      },
    }),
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

test("note preview preserves links and selection, keyboard saves leave grading alone", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  assert.match(get("aside article").textContent, /Click to add/);
  const text = "**hint** [link](https://example.org) $x$";
  responses.push(Response.json({ tree, card: { ...card, note: text } }));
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
  const editor = get("textarea"),
    save = get("aside button");
  assert.equal(document.activeElement, editor);
  assert.equal(editor.selectionStart, text.length);
  assert.ok(save.disabled);
  assert.match(save.title, /Ctrl\+S|⌘S/);
  typeNote("1234");
  for (const digit of "1234") key(digit);
  key("s", { ctrlKey: true, repeat: true });
  key("s", { ctrlKey: true, isComposing: true });
  await setImmediate();
  assert.equal(calls.length, 2);
  assert.equal(save.disabled, false);
  assert.match(get("aside header").textContent, /Note\*/);
  const first = Promise.withResolvers();
  responses.push(first.promise);
  assert.equal(key("s", { ctrlKey: true }), false);
  await setImmediate();
  assert.ok(save.disabled);
  assert.equal(save.textContent, "Save");
  typeNote("newer");
  first.resolve(Response.json({ saved: true, note: "1234" }));
  await setImmediate();
  assert.equal(editor.value, "newer");
  assert.equal(document.activeElement, editor);
  assert.equal(save.disabled, false);
  responses.push(Response.json({ saved: true, note: "newer" }));
  save.click();
  await setImmediate();
  assert.equal(document.activeElement, editor);
  assert.ok(save.disabled);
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
    key("s", { ctrlKey: true });
    if (timing === "before") typeNote("");
    save.resolve(new Response(null, { status: 503 }));
    await setImmediate();
    if (timing === "after") typeNote("");
    await setImmediate();
    assert.match(get("aside header").textContent, /Note\*/);
    assert.equal(get("aside button").disabled, false);

    responses.push(Response.json({ saved: true, note: null }));
    get("aside button").click();
    await setImmediate();
    assert.deepEqual(calls.at(-1), ["/api/note", { id: card.id, note: "" }]);
    assert.doesNotMatch(get("aside header").textContent, /Note\*/);
    assert.ok(get("aside button").disabled);
  });
}

test("failed blur preserves Markdown and requires an explicit retry after Access expires", async (t) => {
  const { get, calls, responses, key } = await tab(t);
  get("aside article").click();
  await setImmediate();
  typeNote("**draft**");
  responses.push(new Response(null, { status: 503 }));
  get("#show").focus();
  await setImmediate();
  assert.equal(get("aside strong").textContent, "draft");
  assert.ok(get("aside [role=alert]"));
  get("aside article").click();
  await setImmediate();
  for (const response of [{ status: 401 }, { status: 403 }, { type: "opaqueredirect" }]) {
    responses.push(response);
    key("s", { metaKey: true });
    await setImmediate();
    assert.match(get("aside [role=alert]").textContent, /Sign in/);
    assert.equal(get("textarea").value, "**draft**");
    assert.equal(get("aside button").disabled, false);
  }
  key("Escape");
  await setImmediate();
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
  responses.push(save.promise, Response.json({ saved: true }), Response.json({ tree, card: null }));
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
  responses.push(
    save.promise,
    Response.json({ tree, card: { ...card, id: "b", note: "other" } }),
    queue(),
  );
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
  key("s", { ctrlKey: true });
  await setImmediate();
  assert.equal(calls.length, 4);
  responses.push(Response.json({ saved: true, note: "second" }));
  save.resolve(Response.json({ saved: true, note: "first" }));
  await setImmediate();
  assert.deepEqual(calls[4], ["/api/note", { id: card.id, note: "second" }]);
  assert.equal(get("textarea").value, "second");
  assert.ok(get("aside button").disabled);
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
