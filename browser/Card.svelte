<!-- Prompt -> solution -> optional hints and explanation. Only the shared renderer supplies HTML.
     A new card resets scroll and focus. Space on a button keeps its native action. -->
<script>
  import { answerParts } from "../src/study/markdown.ts";
  import { markdown } from "./render.js";

  let { card, revealed = $bindable(false), preview = false } = $props();
  let [solution, explanation] = $derived(
    card.kind === "qa" ? answerParts(card.answer) : [card.answer],
  );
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
    {@html markdown(card.prompt)}
  </div>
  {#if revealed}
    <div id="answer" tabindex="-1" {@attach focusAnswer}>{@html markdown(solution)}</div>
  {/if}
  {#key revealed}
    {#each card.hints ?? [] as hint, index}
      <details>
        <summary>Hint{card.hints.length > 1 ? " " + (index + 1) : ""}</summary>
        {@html markdown(hint)}
      </details>
    {/each}
  {/key}
  {#if revealed && explanation}
    <details>
      <summary>Explanation</summary>
      {@html markdown(explanation)}
    </details>
  {/if}
</article>
