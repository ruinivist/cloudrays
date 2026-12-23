<!-- Prompt -> optional hints -> answer. Only the shared renderer supplies HTML.
     A new card resets scroll and focus. Space on a button keeps its native action. -->
<script>
  import { markdown } from "./render.js";

  let { card, revealed = $bindable(false), hints = [], preview = false } = $props();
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

  /** Keep keyboard reveal local to the current question. */
  function space(event) {
    if (event.key !== " " || event.repeat || event.isComposing || event.altKey ||
        event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target === prompt || (!preview && event.target === document.body)) {
      event.preventDefault();
      if (preview || !revealed) revealed = !revealed;
    }
  }
</script>

<svelte:document onkeydown={space} />
<article>
  <div id="prompt" tabindex="-1" bind:this={prompt} {@attach start}>{@html markdown(card.prompt)}</div>
  {#each hints as hint}
    <blockquote>{@html markdown(hint)}</blockquote>
  {/each}
  {#if revealed}
    <div id="answer" tabindex="-1" {@attach focusAnswer}>{@html markdown(card.answer)}</div>
  {/if}
</article>
