/**
 * Tab-local review: queue -> prompt -> reveal -> rate -> queue.
 * Only the latest read can replace the pane. Lock selection during writes;
 * an unknown outcome stops progression until a fresh read, never a replay.
 */
import { render } from "./render.js";

const tree = document.querySelector("#tree");
const path = document.querySelector("#path");
const due = document.querySelector("#due");
const status = document.querySelector("#status");
const article = document.querySelector("article");
const prompt = document.querySelector("#prompt");
const answer = document.querySelector("#answer");
const show = document.querySelector("#show");
const ratings = document.querySelector("#ratings");
const reload = document.querySelector("#reload");

const grades = ["Again", "Hard", "Good", "Easy"];
const collapsed = new Set();
let scope = "";
let request = 0;
let card = null;

const signInRequired = new Error("Sign in required");

/** Send only same-origin study requests, leaving outcome checks to the caller. */
async function post(route, data) {
  const response = await fetch(`/api/${route}`, {
    method: "POST",
    mode: "same-origin",
    redirect: "manual",
    headers: { "Content-Type": "application/json", "X-Study": "1" },
    body: JSON.stringify(data),
  });
  if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) {
    throw signInRequired;
  }
  return response;
}

/** Access login needs a top-level navigation. Never replay an interrupted write. */
function recover(error, retry) {
  reload.hidden = false;
  if (error === signInRequired) {
    status.textContent += " Sign in again to continue.";
    reload.onclick = () => location.reload();
  } else {
    reload.onclick = retry;
  }
}

/** Build independent disclosure and selection buttons in published order. */
function branch(row, parents = []) {
  const item = document.createElement("li");
  const line = document.createElement("div");
  const select = document.createElement("button");
  const count = document.createElement("span");
  const labels = row.scope ? [...parents, row.label] : [];

  select.className = "scope";
  count.textContent = row.due;
  if (!row.due) count.className = "zero";
  select.append(row.label, count);
  select.onclick = () => load(row.scope);
  if (row.scope === scope) {
    select.setAttribute("aria-current", "true");
    path.textContent = labels.join(" / ") || row.label;
    due.textContent = `${row.due} due`;
  }
  line.append(select);
  item.append(line);

  if (row.children.length) {
    const list = document.createElement("ul");
    for (const child of row.children) list.append(branch(child, labels));
    item.append(list);

    // All cards is always open.
    if (row.scope) {
      const toggle = document.createElement("button");
      /** Keep disclosure state across queue refreshes. */
      function expand(open) {
        if (open) collapsed.delete(row.scope);
        else collapsed.add(row.scope);
        list.hidden = !open;
        toggle.textContent = open ? "▾" : "▸";
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", `${open ? "Collapse" : "Expand"} ${row.label}`);
      }
      toggle.onclick = () => expand(list.hidden);
      expand(!collapsed.has(row.scope));
      line.prepend(toggle);
    }
  }
  return item;
}

/** Discard the previous reveal immediately, including during overlapping reads. */
async function load(next, notice = "", saved = false) {
  const current = ++request;
  scope = next;
  tree.querySelector("[aria-current]")?.removeAttribute("aria-current");
  card = null;
  article.hidden = answer.hidden = show.hidden = ratings.hidden = reload.hidden = true;
  path.textContent = due.textContent = "";
  status.textContent = `${notice}Loading…`;
  document.querySelector("main").scrollTop = 0;

  try {
    const response = await post("queue", { scope });
    if (response.status !== 200) throw new Error("Queue unavailable");
    const result = await response.json();
    if (current !== request) return;
    if (result.missing && scope) {
      return load("", `${notice}Selection no longer available. Showing All cards. `, saved);
    }

    const list = document.createElement("ul");
    list.append(branch(result.tree));
    tree.replaceChildren(list);
    if (result.card === null) {
      status.textContent = `${notice}All caught up.`;
      return;
    }

    render(prompt, result.card.prompt);
    card = result.card;
    path.textContent = card.path;
    status.textContent = notice;
    article.hidden = show.hidden = false;
    prompt.focus({ preventScroll: true });
  } catch (error) {
    if (current !== request) return;
    status.textContent = `${saved ? "Rating saved. " : ""}${notice}Could not load the queue.`;
    recover(error, () => load(scope, notice, saved));
  }
}

/** Reveal locally without selecting a default rating. */
function reveal() {
  if (!card || show.hidden) return;
  render(answer, card.answer);
  show.hidden = true;
  answer.hidden = ratings.hidden = false;
  answer.focus();
}

/** Consume the displayed version once, even if confirmation is lost. */
async function rate(rating) {
  if (!card || ratings.hidden) return;
  const { id, version } = card;
  card = null;
  tree.disabled = ratings.disabled = true;
  status.textContent = "Saving…";

  let notice = "";
  try {
    const response = await post("rate", { id, version, rating });
    if (response.status === 409) {
      notice = "Card changed or already rated. This rating was not saved. ";
    } else if (response.status !== 200 || (await response.json()).saved !== true) {
      throw new Error("Unconfirmed rating");
    }
  } catch (error) {
    status.textContent = "Could not confirm the save. Reload to check the queue.";
    ratings.hidden = true;
    recover(error, () => load(scope));
    reload.focus();
    return;
  } finally {
    tree.disabled = ratings.disabled = false;
  }
  await load(scope, notice, !notice);
}

show.onclick = reveal;
for (const grade of grades) {
  const button = document.createElement("button");
  button.textContent = grade;
  button.onclick = () => rate(grade);
  ratings.append(button);
}

document.addEventListener("keydown", (event) => {
  if (event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === " " && !show.hidden && (event.target === prompt || event.target === document.body)) {
    event.preventDefault();
    reveal();
  } else if (/^[1-4]$/.test(event.key)) {
    rate(grades[Number(event.key) - 1]);
  }
});

load("");
