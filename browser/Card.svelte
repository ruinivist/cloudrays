<!-- Prompt -> solution -> optional hints and explanation. Only the shared renderer supplies HTML.
     A new card resets scroll and focus. Space on a button keeps its native action. -->
<script>
  import { clozeMarkdown, markdown } from "./render.js";

  let { card, revealed = $bindable(false), preview = false } = $props();
  let inlineCloze = $derived(card.kind === "cloze");
  let prompt;

  /** Start each prompt at the top of its pane. */
  function start(node) {
    node.closest("main").scrollTop = 0;
    node.focus({ preventScroll: true });
  }

  /** Move review focus off the disappearing reveal button. */
  function focusAnswer(node) {
    if (!preview) node.focus();
  }

  $effect(() => {
    if (revealed && inlineCloze && !preview) prompt?.focus();
  });

  /** Keep keyboard reveal local to the current question. */
  function space(event) {
    if (
      event.key !== " " ||
      event.repeat ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    if (event.target === prompt || (!preview && event.target === document.body)) {
      event.preventDefault();
      if (preview || !revealed) revealed = !revealed;
    }
  }
</script>

<svelte:document onkeydown={space} />
<article>
  <div id="prompt" tabindex="-1" bind:this={prompt} {@attach start}>
    {@html inlineCloze ? clozeMarkdown(card.prompt, revealed) : markdown(card.prompt)}
  </div>
  {#if revealed && !inlineCloze}
    <div id="answer" tabindex="-1" {@attach focusAnswer}>{@html markdown(card.answer)}</div>
  {/if}
  {#key revealed}
    {#each card.hints ?? [] as hint, index}
      <details>
        <summary>Hint{card.hints.length > 1 ? " " + (index + 1) : ""}</summary>
        {@html markdown(hint)}
      </details>
    {/each}
  {/key}
  {#if revealed && card.explanation}
    <details>
      <summary>Explanation</summary>
      {@html markdown(card.explanation)}
    </details>
  {/if}
</article>
