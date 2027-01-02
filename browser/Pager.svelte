<!-- One card with Previous, Show answer and Next. Shared by offline preview and hosted Browse.
     Neither rates cards. Callers key this on the position, so each card starts unrevealed. -->
<script>
  import Card from "./Card.svelte";
  import { isShortcut } from "./keys.js";

  let { card, index, total, display } = $props();
  let revealed = $state(false);

  /** Keep arrow navigation within the selected cards. */
  function navigate(event) {
    if (!isShortcut(event)) return;
    if (event.key === "ArrowRight" && index + 1 < total) display(index + 1);
    if (event.key === "ArrowLeft" && index > 0) display(index - 1);
  }
</script>

<svelte:document onkeydown={navigate} />
<Card {card} readOnly bind:revealed />
<footer class="pager">
  <button id="previous" disabled={!index} onclick={() => display(index - 1)}>Previous</button>
  <button id="show" onclick={() => (revealed = !revealed)}>
    {revealed ? "Hide answer" : "Show answer"}
  </button>
  <button id="next" disabled={index + 1 === total} onclick={() => display(index + 1)}>Next</button>
</footer>
