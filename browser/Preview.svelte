<!-- Local deck -> folder or note -> hints and answer.
     Every selection opens a fresh card. No review requests or ratings. -->
<script>
  import { onMount } from "svelte";
  import Pager from "./Pager.svelte";
  import Tree from "./Tree.svelte";

  let root = $state.raw();
  let position = $state.raw({});
  let { selected, index } = $derived(position);
  let status = $state("Loading cards…");
  let card = $derived(selected?.cards[index]);

  /** Group literal path segments, skipping the common sr/ prefix. */
  function branch(cards, label = "All cards", scope = "", depth = 1) {
    const groups = Map.groupBy(cards, (card) => card.path.split("/")[depth]);
    groups.delete(undefined);
    const children = Array.from(groups, ([part, group]) =>
      branch(group, part, scope + "/" + part, depth + 1),
    );
    if (!children.length) label = label.replace(/\.md$/i, "");
    return { cards, label, scope, due: cards.length, children };
  }

  /** Use a new object each time, so reselecting a row also clears hints and answers. */
  function display(index, row = selected) {
    position = { selected: row, index };
  }

  onMount(async () => {
    try {
      const response = await fetch("/cards", {
        headers: { "X-Preview": "1" },
        mode: "same-origin",
      });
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

<nav aria-label="Local cards">
  <strong>Local preview</strong>
  <Tree {root} selected={selected?.scope} select={(row) => display(0, row)} />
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
        <Pager {card} {index} total={selected.due} {display} />
      {/key}
    {/if}
  </section>
</main>
