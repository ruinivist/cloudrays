<!-- Each keyed card owns its draft. Only Study's write ordering survives navigation. -->
<script>
  import { tick, untrack } from "svelte";
  import { noteMarkdown } from "./render.js";

  let { id, note, saveNote } = $props();
  let saved = $state(untrack(() => note ?? ""));
  let draft = $state(untrack(() => saved));
  let editing = $state(false);
  let pending = $state.raw();
  let failure = $state.raw();
  let dirty = $derived(draft !== saved || (pending && draft !== pending.text));
  let editor = $state();
  let preview = $state();

  /** An earlier panel's save can finish after this one opens. Adopt it without
      losing a draft, including one this panel is already saving. */
  $effect(() => {
    const confirmed = note ?? "";
    untrack(() => {
      if (!pending && !dirty) draft = confirmed;
      saved = confirmed;
    });
  });

  /** Share one result across blur, rating and navigation. Leaving the editor again retries a failed draft. */
  export function flush(keepalive = false) {
    if (pending?.text === draft) return pending.result;
    if (!dirty) return Promise.resolve();
    if (failure?.text === draft) return Promise.resolve(failure.error);
    failure = null;
    const text = draft;
    const result = saveNote(id, text, keepalive).then((response) => {
      if (!response.error) {
        saved = response.note ?? "";
        if (draft === text && pending.result === result) draft = saved;
      } else if (response.error === "save") {
        // D1 may have committed before the reply was lost. Undoing to the old text
        // must still allow a retry, so mark the saved value as unknown.
        saved = null;
      }
      if (pending.result === result) {
        pending = null;
        if (response.error && draft !== saved) failure = { text, error: response.error };
      }
      return response.error;
    });
    pending = { text, result };
    return result;
  }

  async function edit(event) {
    if (
      event.type === "click" &&
      (event.target.closest("a[href]") || !window.getSelection()?.isCollapsed)
    )
      return;
    editing = true;
    await tick();
    editor?.focus();
    editor?.setSelectionRange(draft.length, draft.length);
  }

  function exit(restoreFocus) {
    if (!editing) return;
    editing = false;
    failure = null;
    flush();
    if (restoreFocus) tick().then(() => preview?.focus());
  }
</script>

<aside aria-label="Note">
  <header>
    <span>
      Note{#if dirty}<span aria-hidden="true">*</span><span class="sr-only">
          (unsaved changes)
        </span>{/if}
    </span>
  </header>
  {#if failure}
    <p role="alert">
      {failure.error === "auth" ? "Sign in again to save." : "Couldn't save the note."}
    </p>
  {/if}
  {#if editing}
    <textarea
      aria-label="Card note"
      maxlength="10000"
      bind:this={editor}
      bind:value={draft}
      oninput={() => (failure = null)}
      onfocusout={() => exit(false)}
      onkeydown={(event) => {
        if (event.key === "Escape" && !event.isComposing && !event.repeat) exit(true);
      }}></textarea>
  {:else}
    <!-- The rendered article retains native link and text-selection semantics. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <article
      tabindex="0"
      bind:this={preview}
      onclick={edit}
      onkeydown={(event) => {
        if (event.target === preview && event.key === "Enter") edit(event);
      }}
    >
      {#if draft}{@html noteMarkdown(draft)}{:else}<span class="zero">
          Click to add a note…
        </span>{/if}
    </article>
  {/if}
</aside>
