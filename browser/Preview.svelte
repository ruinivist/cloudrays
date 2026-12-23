<!-- Local deck -> folder or note -> hints and answer.
     Reset the card on navigation. No review requests or ratings. -->
<script>
  import { onMount } from "svelte";
  import Card from "./Card.svelte";
  import Tree from "./Tree.svelte";

  let root = $state.raw();
  let position = $state.raw({});
  let { selected, index } = $derived(position);
  let count = $state(0);
  let revealed = $state(false);
  let status = $state("Loading cards…");
  let card = $derived(selected?.cards[index]);

  /** Group literal path segments, skipping the common sr/ prefix. */
  function branch(cards, label = "All cards", scope = "", depth = 1) {
    const groups = Map.groupBy(cards, card => card.path.split("/")[depth]);
    groups.delete(undefined);
    const children = Array.from(groups, ([part, group]) =>
      branch(group, part, scope + "/" + part, depth + 1));
    return { cards, label, scope, due: cards.length, children };
  }

  /** Clear hints and answers on every selection. */
  function display(index, row = selected) {
    position = { selected: row, index };
    count = 0;
    revealed = false;
  }

  /** Keep arrow navigation within the selected group. */
  function navigate(event) {
    if (!card || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowRight" && index + 1 < selected.due) display(index + 1);
    if (event.key === "ArrowLeft" && index > 0) display(index - 1);
  }

  onMount(async () => {
    try {
      const response = await fetch("/cards", { headers: { "X-Preview": "1" }, mode: "same-origin" });
      if (!response.ok) throw new Error(await response.text());
      const deck = await response.json();
      status = deck.length ? "" : "No local cards found. Check the notes root and sr/ mirrors.";
      if (deck.length) {
        root = branch(deck);
        display(0, root);
      }
    } catch (error) {
      status = error.message || "Preview unavailable. Restart flashcards preview.";
    }
  });
</script>

<svelte:document onkeydown={navigate} />
<nav aria-label="Local cards">
  <strong>Local preview</strong>
  <Tree {root} selected={selected?.scope} select={row => display(0, row)} />
</nav>
<main>
  <section aria-label="Card preview">
    {#if card}
      <header>
        <span id="path">{card.path} · {card.slug}</span>
        <span id="due">{index + 1} / {selected.due}</span>
      </header>
    {/if}
    <p id="status" role="status">{status}</p>
    {#if card}
      {#key position}
        <Card {card} preview bind:revealed hints={card.hints.slice(0, count)} />
      {/key}
      <footer>
        <button id="previous" disabled={!index} onclick={() => display(index - 1)}>Previous</button>
        {#if count < card.hints.length}
          <button id="hint" onclick={() => count++}>Hint</button>
        {/if}
        <button id="show" onclick={() => revealed = !revealed}>{revealed ? "Hide answer" : "Show answer"}</button>
        <button id="next" disabled={index + 1 === selected.due} onclick={() => display(index + 1)}>Next</button>
      </footer>
    {/if}
  </section>
</main>
