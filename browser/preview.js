/*
 * Local cards -> folder selection -> prompt -> hints and answer
 * Navigation stays in memory. Reload to validate the working tree again.
 */
import { render } from "./render.js";

const elements = Object.fromEntries([...document.querySelectorAll("[id]")].map(el => [el.id, el]));
const { tree, path, due, status, prompt, hints, answer, previous, next, hint, show } = elements;
let cards = [];
let index = 0;

/** Reset the reveal and hint sequence on every navigation. */
function display(position) {
  index = position;
  const card = cards[index];
  path.textContent = `${card.path} · ${card.slug}`;
  due.textContent = `${index + 1} / ${cards.length}`;
  previous.disabled = index === 0;
  next.disabled = index === cards.length - 1;
  render(prompt, card.prompt);
  hints.replaceChildren();
  answer.hidden = true;
  show.textContent = "Show answer";

  let count = 0;
  hint.hidden = !card.hints.length;
  hint.onclick = () => {
    const block = document.createElement("blockquote");
    render(block, card.hints[count++]);
    hints.append(block);
    hint.hidden = count === card.hints.length;
  };
  show.onclick = () => {
    if (answer.hidden) render(answer, card.answer);
    answer.hidden = !answer.hidden;
    show.textContent = answer.hidden ? "Show answer" : "Hide answer";
  };
  document.querySelector("main").scrollTop = 0;
  prompt.focus({ preventScroll: true });
}

/** Group by literal path components so identically named notes stay distinct. */
function branch(label, group, depth) {
  const item = document.createElement("li");
  const button = document.createElement("button");
  const count = document.createElement("span");
  button.className = "scope";
  count.textContent = group.length;
  button.append(label, count);
  button.onclick = () => {
    tree.querySelector("[aria-current]")?.removeAttribute("aria-current");
    button.setAttribute("aria-current", "true");
    cards = group;
    display(0);
  };
  item.append(button);

  const children = new Map();
  for (const card of group) {
    const part = card.path.split("/")[depth];
    if (!part) continue;
    if (!children.has(part)) children.set(part, []);
    children.get(part).push(card);
  }
  if (children.size) {
    const list = document.createElement("ul");
    for (const [part, subset] of children) list.append(branch(part, subset, depth + 1));
    item.append(list);
  }
  return item;
}

previous.onclick = () => display(index - 1);
next.onclick = () => display(index + 1);
document.addEventListener("keydown", event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !cards.length) return;
  if (event.key === "ArrowRight") next.click();
  if (event.key === "ArrowLeft") previous.click();
  if (event.key === " " && event.target === prompt) {
    event.preventDefault();
    show.click();
  }
});

try {
  const response = await fetch("/cards", { headers: { "X-Preview": "1" }, mode: "same-origin" });
  if (!response.ok) throw new Error(await response.text());
  const deck = await response.json();
  if (!deck.length) {
    status.textContent = "No local cards found. Check the notes root and sr/ mirrors.";
  } else {
    const list = document.createElement("ul");
    list.append(branch("All cards", deck, 1));
    tree.append(list);
    status.textContent = "";
    document.querySelector("article").hidden = false;
    tree.querySelector("button").click();
  }
} catch (error) {
  status.textContent = error.message || "Preview unavailable. Restart flashcards preview.";
}
