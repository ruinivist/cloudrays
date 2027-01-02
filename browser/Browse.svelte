<!-- Every card in scope -> prompt grid -> one open card. Never rates or changes a schedule.
     Study owns the cards and the open position because the header and note panel need them.
     The grid stays mounted while a card is open, so closing returns to its tile without
     rendering every prompt again. -->
<script>
  import Pager from "./Pager.svelte";
  import { isShortcut } from "./keys.js";
  import { clozeMarkdown, markdown, promptLabel } from "./render.js";

  let { cards, opened, open } = $props();
  const tiles = [];
  let previous;

  /** Return focus to the last opened tile, which also scrolls it into view. */
  $effect(() => {
    if (opened === undefined) tiles[previous]?.focus();
    previous = opened;
  });

  function close(event) {
    if (opened !== undefined && event.key === "Escape" && isShortcut(event)) open(undefined);
  }
</script>

<svelte:document onkeydown={close} />
<ul id="grid" hidden={opened !== undefined}>
  {#each cards as card, index (card.id)}
    {const note = $derived(card.path.split(" / ").at(-1))}
    <li>
      <!-- Prompts may contain links and code blocks, which are invalid inside a button.
           Keep the excerpt inert and let the button cover the whole tile.
           Browsers leave inert text out of names, so label the button itself. -->
      <article inert>
        {@html card.kind === "cloze" ? clozeMarkdown(card.prompt) : markdown(card.prompt)}
      </article>
      <span>{note}</span>
      <button
        aria-label={`${promptLabel(card.prompt)} ${note}`}
        bind:this={tiles[index]}
        onclick={() => open(index)}
      ></button>
    </li>
  {/each}
</ul>
{#if opened !== undefined}
  {#key opened}
    <Pager card={cards[opened]} index={opened} total={cards.length} display={open} />
  {/key}
{/if}
