<!-- Prompt -> solution -> optional hints and explanation. Only the shared renderer supplies HTML.
     A new card resets scroll and focus. Space on a button keeps its native action. -->
<script>
  import { isShortcut } from "./keys.js";
  import { clozeMarkdown, markdown } from "./render.js";

  // Read-only views can hide the answer again. Review reveals once, then moves focus to it.
  let { card, revealed = $bindable(false), readOnly = false } = $props();
  let inlineCloze = $derived(card.kind === "cloze");
  let peeked = $derived.by(() => {
    void card;
    void revealed;
    return new Set();
  });
  let prompt;

  /** Start each prompt at the top of its pane. */
  function start(node) {
    node.closest("main").scrollTop = 0;
    node.focus({ preventScroll: true });
  }

  /** Move review focus off the disappearing reveal button. */
  function focusAnswer(node) {
    if (!readOnly) node.focus();
  }

  $effect(() => {
    if (revealed && inlineCloze && !readOnly) prompt?.focus();
  });

  /** Delegate taps/clicks on cloze blanks without changing prompt semantics. */
  function attachPeek(node) {
    node.addEventListener("click", peek);
    return () => node.removeEventListener("click", peek);
  }

  /** Toggle a single cloze blank by tap/click without revealing the whole card. */
  function peek(event) {
    if (!inlineCloze || revealed) return;
    const id = event.target.closest("[data-cloze]")?.dataset.cloze;
    if (!id) return;
    if (peeked.has(id) && (event.target.closest("a[href]") || !window.getSelection()?.isCollapsed))
      return;
    event.preventDefault();
    const next = new Set(peeked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    peeked = next;
  }

  /** Keep keyboard reveal local to the current question. */
  function space(event) {
    if (event.key !== " " || !isShortcut(event)) return;
    if (event.target === prompt || (!readOnly && event.target === document.body)) {
      event.preventDefault();
      if (readOnly || !revealed) revealed = !revealed;
    }
  }
</script>

<svelte:document onkeydown={space} />
<article>
  <div
    id="prompt"
    class={{ peeking: inlineCloze && !revealed }}
    tabindex="-1"
    bind:this={prompt}
    {@attach start}
    {@attach attachPeek}
  >
    {@html inlineCloze
      ? clozeMarkdown(card.prompt, revealed ? true : peeked)
      : markdown(card.prompt)}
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
