<!-- Scope tree -> selection. Only review has collapsible branches.
     Keep disclosure state across queue refreshes, independent of selection. -->
<script>
  import { SvelteSet } from "svelte/reactivity";

  let { root, selected, select, collapsible = false, disabled = false } = $props();
  const collapsed = new SvelteSet();
</script>

{#snippet branch(row)}
  {const open = $derived(!collapsed.has(row.scope))}
  <li>
    <div>
      {#if collapsible && row.scope && row.children.length}
        <button
          aria-expanded={open}
          aria-label={`${open ? "Collapse" : "Expand"} ${row.label}`}
          onclick={() => (open ? collapsed.add(row.scope) : collapsed.delete(row.scope))}
        >
          {open ? "▾" : "▸"}
        </button>
      {/if}
      <button
        class="scope"
        aria-current={row.scope === selected ? "true" : undefined}
        onclick={() => select(row)}
      >
        {row.label}<span class={{ zero: !row.due }}>{row.due}</span>
      </button>
    </div>
    {#if row.children.length}
      <ul hidden={!open}>
        {#each row.children as child (child.scope)}
          {@render branch(child)}
        {/each}
      </ul>
    {/if}
  </li>
{/snippet}

<fieldset id="tree" {disabled} aria-label={collapsible ? "Published notes" : "Local notes"}>
  {#if root}
    <ul>{@render branch(root)}</ul>
  {/if}
</fieldset>
