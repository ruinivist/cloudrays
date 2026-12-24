<!-- Queue -> reveal -> rate -> fresh queue. Latest read wins.
     Lock selection during writes. Recover uncertain saves with a read only. -->
<script>
  import { onMount } from "svelte";
  import Card from "./Card.svelte";
  import Tree from "./Tree.svelte";

  const grades = ["Again", "Hard", "Good", "Easy"];
  const signInRequired = new Error("Sign in required");
  let request = 0;
  let scope = $state("");
  let tree = $state.raw();
  let card = $state.raw();
  let stats = $derived(card?.stats);
  let revealed = $state(false);
  let saving = $state(false);
  let status = $state("");
  let retry = $state();
  let selection = $state.raw();

  /** Find the active breadcrumb and count even when no card is due. */
  function find(row, path = "") {
    if (row.scope === scope) return { path: path || row.label, due: row.due };
    for (const child of row.children) {
      const found = find(child, path ? path + " / " + child.label : child.label);
      if (found) return found;
    }
  }

  /** Access redirects need top-level navigation, never an automatic replay. */
  async function post(route, data) {
    const response = await fetch(`/api/${route}`, {
      method: "POST",
      mode: "same-origin",
      redirect: "manual",
      headers: { "Content-Type": "application/json", "X-Study": "1" },
      body: JSON.stringify(data),
    });
    if (response.type === "opaqueredirect" || [401, 403].includes(response.status))
      throw signInRequired;
    return response;
  }

  /** Offer a fresh read or sign-in after a failed request. */
  function recover(error, read) {
    if (error === signInRequired) {
      status += " Sign in again to continue.";
      retry = () => location.reload();
    } else {
      retry = read;
    }
  }

  /** Discard the previous reveal before starting a new read. */
  async function load(next, notice = "", saved = false) {
    const current = ++request;
    scope = next;
    card = selection = retry = null;
    revealed = false;
    status = notice + "Loading…";

    try {
      const response = await post("queue", { scope });
      if (response.status !== 200) throw new Error("Queue unavailable");
      const result = await response.json();
      if (current !== request) return;
      if (result.missing && scope) {
        return load("", notice + "Selection no longer available. Showing All cards. ", saved);
      }
      tree = result.tree;
      selection = find(tree);
      card = result.card;
      status = notice + (card ? "" : "All caught up.");
    } catch (error) {
      if (current !== request) return;
      status = (saved ? "Rating saved. " : "") + notice + "Could not load the queue.";
      recover(error, () => load(scope, notice, saved));
    }
  }

  /** Consume the displayed version once, even if confirmation is lost. */
  async function rate(rating) {
    if (!card || !revealed || saving || retry) return;
    const { id, version } = card;
    saving = true;
    status = "Saving…";

    let notice = "";
    try {
      const response = await post("rate", { id, version, rating });
      if (response.status === 409) {
        notice = "Card changed or already rated. This rating was not saved. ";
      } else if (response.status !== 200 || (await response.json()).saved !== true) {
        throw new Error("Unconfirmed rating");
      }
    } catch (error) {
      status = "Could not confirm the save. Reload to check the queue.";
      recover(error, () => load(scope));
      return;
    } finally {
      saving = false;
    }
    await load(scope, notice, !notice);
  }

  /** Ignore auto-repeat and modified number keys. */
  function grade(event) {
    if (
      event.repeat ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    if (/^[1-4]$/.test(event.key)) rate(grades[Number(event.key) - 1]);
  }

  /** Send keyboard users to the available recovery action. */
  function focus(node) {
    node.focus();
  }

  onMount(() => {
    load("");
  });
</script>

<svelte:document onkeydown={grade} />
<nav aria-label="Study scopes">
  <Tree
    root={tree}
    selected={selection && scope}
    select={(row) => load(row.scope)}
    collapsible
    disabled={saving}
  />
</nav>
<main>
  <section aria-label="Review">
    {#if selection}
      <header>
        <span id="path">{card?.path ?? selection.path}</span><span id="due">
          {selection.due} due
        </span>
      </header>
    {/if}
    <p id="status" role="status">{status}</p>
    {#if card}
      <Card {card} bind:revealed />
    {/if}
    <footer>
      {#if retry}
        <button id="reload" onclick={retry} {@attach focus}>Reload</button>
      {:else if card && revealed}
        <fieldset id="ratings" aria-label="Rate recall" disabled={saving}>
          {#each grades as name}
            <button onclick={() => rate(name)}>{name}</button>
          {/each}
        </fieldset>
      {:else if card}
        <button id="show" onclick={() => (revealed = true)}>Show answer</button>
      {/if}
    </footer>
    {#if card?.source}
      <a id="source" href={card.source} target="_blank" rel="noopener noreferrer">↗ Source note</a>
    {/if}
    {#if card && revealed}
      <details id="stats">
        <summary><span>Show stats</span><span>Hide stats</span></summary>
        <dl>
          <div>
            <dt>State</dt>
            <dd>{stats?.state ?? "New"}</dd>
          </div>
          <div>
            <dt>Reviews</dt>
            <dd>{stats?.reviews ?? 0}</dd>
          </div>
          <div>
            <dt>Lapses</dt>
            <dd>{stats?.lapses ?? 0}</dd>
          </div>
        </dl>
        <dl>
          <div>
            <dt>Stability</dt>
            <dd>
              {stats
                ? stats.stability.toLocaleString("en-US", {
                    style: "unit",
                    unit: "day",
                    unitDisplay: "long",
                  })
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Difficulty</dt>
            <dd>{stats ? stats.difficulty.toFixed(1) + " / 10" : "—"}</dd>
          </div>
          <div>
            <dt>Retrievability</dt>
            <dd>{stats ? Math.round(stats.retrievability * 100) + "%" : "—"}</dd>
          </div>
        </dl>
        {#if !stats}Memory estimates appear after your first rating.{/if}
      </details>
    {/if}
  </section>
</main>
