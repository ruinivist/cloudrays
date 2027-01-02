<!-- Review rates buffered due cards. Browse shows every card in scope and never rates.
     Both share the tree, scope and note panel. Switching discards the other mode's cards,
     and only the latest read may update the page. -->
<script>
  import { onMount } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import Browse from "./Browse.svelte";
  import Card from "./Card.svelte";
  import Note from "./Note.svelte";
  import Tree from "./Tree.svelte";
  import { isShortcut } from "./keys.js";

  const grades = ["Again", "Hard", "Good", "Easy"];
  const signInRequired = new Error("Sign in required");
  let request = 0;
  let scope = $state("");
  let tree = $state();
  let cards = $state.raw([]);
  let card = $derived(cards[0]);
  let browsing = $state(false);
  let deck = $state.raw([]);
  let opened = $state();
  let shown = $derived(card ?? deck[opened]);
  const pending = new Map();
  let ratingNotice = $state("");
  let expired = $state(false);
  let stats = $derived(card?.stats);
  let revealed = $state(false);
  let status = $state("");
  let notePanel = $state();
  let noteNotice = $state("");
  const writes = new Map();
  // Notes confirmed since the last read. Browse can return to a card loaded before its edit.
  const confirmedNotes = new SvelteMap();
  let readFailed = $state(false);
  let selection = $state.raw();

  /** Find the active breadcrumb and count even when no card is due. */
  function find(row, path = "") {
    if (row.scope === scope) return { path: path || row.label, row, ancestors: [] };
    for (const child of row.children) {
      const found = find(child, path ? path + " / " + child.label : child.label);
      if (found) {
        found.ancestors.push(row);
        return found;
      }
    }
  }

  /** Access redirects need top-level navigation, never an automatic replay. */
  async function post(route, data, keepalive = false) {
    const response = await fetch(`/api/${route}`, {
      method: "POST",
      keepalive,
      mode: "same-origin",
      redirect: "manual",
      headers: { "Content-Type": "application/json", "X-Study": "1" },
      body: JSON.stringify(data),
    });
    if (response.type === "opaqueredirect" || [401, 403].includes(response.status))
      throw signInRequired;
    return response;
  }

  /** Order writes even when a card is reopened before its previous panel finishes saving. */
  function saveNote(id, note, keepalive) {
    async function write() {
      const data = { id, note };
      try {
        const response = await post(
          "note",
          data,
          keepalive && new TextEncoder().encode(JSON.stringify(data)).length < 65_536,
        );
        if (response.status === 200) {
          const result = await response.json();
          if (result.saved === true && (result.note === null || typeof result.note === "string")) {
            confirmedNotes.set(id, result.note);
            return result;
          }
        }
      } catch (error) {
        if (error === signInRequired) return { error: "auth" };
      }
      return { error: "save" };
    }
    const previous = writes.get(id);
    const result = previous ? previous.then(write) : write();
    writes.set(id, result);
    result.then(() => {
      if (writes.get(id) === result) writes.delete(id);
    });
    return result;
  }

  /** Keep note failures visible even after the panel has been replaced. */
  function flushNote() {
    notePanel?.flush().then((error) => {
      if (error)
        noteNotice =
          "Couldn't save the previous note." +
          (error === "auth" ? " Sign in again to continue." : "");
    });
  }

  /** Navigation discards the current cards. A drained queue needs a snapshot after all writes settle. */
  function load(next, notice = "", drained = false) {
    if (!drained) {
      noteNotice = "";
      flushNote();
      ratingNotice = "";
    }
    scope = next;
    cards = [];
    deck = [];
    opened = undefined;
    confirmedNotes.clear();
    selection = null;
    readFailed = false;
    revealed = false;
    status = notice + "Loading…";
    return browsing ? readDeck(notice) : readCards(notice, drained);
  }

  /** Keep the scope, so the owner can look through a note and then review it. */
  function switchMode(next) {
    if (browsing === next) return;
    browsing = next;
    load(scope);
  }

  /** Open a tile by position, or return to the grid with `undefined`. Keep a failed note's warning,
      because the owner can go straight back to that card and find the old text. */
  function open(index) {
    flushNote();
    opened = index;
  }

  /**
   * Read one scope for either mode, apply its tree and return its cards.
   * Return nothing when a newer read replaced it, the scope is gone or the read failed.
   */
  async function readScope(route, data, current) {
    try {
      const response = await post(route, data);
      if (response.status !== 200) throw new Error("Cards unavailable");
      const result = await response.json();
      if (current !== request) return;
      if (result.missing && scope) {
        load("", "Selection no longer available. Showing All cards. ");
        return;
      }
      tree = result.tree;
      selection = find(tree);
      return result.cards;
    } catch (error) {
      if (current !== request) return;
      status = browsing ? "Could not load the cards." : "Could not load the queue.";
      expired ||= error === signInRequired;
      readFailed = true;
    }
  }

  /** Show every card in scope. Ratings still saving from Review need no wait here. */
  async function readDeck(notice) {
    const all = await readScope("browse", { scope }, ++request);
    if (!all) return;
    deck = all;
    status = notice + (all.length ? "" : "No published cards.");
  }

  /** Append to the live buffer so a slow prefetch never restores cards already consumed. */
  async function readCards(notice = "", drained = false) {
    const current = ++request;
    // Wait instead of sending a partial exclusion list above the API limit.
    if (drained || pending.size + cards.length > 80) {
      await Promise.all(pending.values());
      if (current !== request) return;
    }
    // Skip the unrated cards still buffered (so prefetch does not return them again)
    // and in-flight ratings (whose writes may not have committed in D1 yet).
    const exclude = new Set([...cards.map(({ id }) => id), ...pending.keys()]);
    const due = await readScope(
      "queue",
      { scope, exclude: exclude.size ? [...exclude] : undefined },
      current,
    );
    if (!due) return;
    cards = [...cards, ...due.filter(({ id }) => !exclude.has(id) && !pending.has(id))];
    if (!card && exclude.size) return load(scope, notice, true);
    status = notice + (card ? "" : "All caught up.");
  }

  /** Never replay an uncertain rating. A later queue read reconciles the schedule. */
  async function saveRating(id, version, rating) {
    try {
      const response = await post("rate", { id, version, rating }, true);
      if (response.status === 409) {
        ratingNotice = "Card changed or already rated. This rating was not saved.";
      } else if (response.status !== 200 || (await response.json()).saved !== true) {
        throw new Error("Unconfirmed rating");
      }
    } catch (error) {
      ratingNotice = "Could not confirm the save. Reload to check the queue.";
      expired ||= error === signInRequired;
    } finally {
      pending.delete(id);
    }
  }

  /** Consume the displayed version once and refill with two cards behind the current one. */
  function rate(rating) {
    if (!card || !revealed) return;
    noteNotice = "";
    flushNote();
    const { id, version } = card;
    pending.set(id, saveRating(id, version, rating));
    revealed = false;
    cards = cards.slice(1);
    for (const row of [selection.row, ...selection.ancestors]) row.due = Math.max(0, row.due - 1);
    if (!cards.length) load(scope, "", true);
    else if (cards.length === 3) readCards();
  }

  /** Rate with number keys. Browse has no current review card, so they do nothing there. */
  function grade(event) {
    if (isShortcut(event) && /^[1-4]$/.test(event.key)) rate(grades[Number(event.key) - 1]);
  }

  /** Repeat the read that failed. A rating can also fail after switching to Browse, and only
      Review's queue can show whether it was saved. */
  function reload() {
    if (expired) location.reload();
    else if (browsing && !readFailed) switchMode(false);
    else load(scope);
  }

  /** Send keyboard users to the available recovery action. */
  function focus(node) {
    if (!card && !deck.length) node.focus();
  }

  onMount(() => {
    load("");
  });
</script>

<svelte:window onpagehide={() => notePanel?.flush(true)} />
<svelte:document
  onkeydown={grade}
  onvisibilitychange={() => {
    if (document.hidden) notePanel?.flush(true);
  }}
/>
<nav aria-label="Study scopes">
  <fieldset id="modes" aria-label="Mode">
    <button aria-pressed={!browsing} onclick={() => switchMode(false)}>Review</button>
    <button aria-pressed={browsing} onclick={() => switchMode(true)}>Browse</button>
  </fieldset>
  <Tree
    root={tree}
    selected={selection && scope}
    select={(row) => load(row.scope)}
    count={browsing ? "total" : "due"}
    collapsible
  />
</nav>
<main>
  <section
    aria-label={browsing ? "Browse" : "Review"}
    class={{ wide: browsing && opened === undefined }}
  >
    {#if selection}
      <header>
        {#if opened !== undefined}
          <button id="back" onclick={() => open(undefined)}>← Grid</button>
        {/if}
        <span id="path">{shown?.path ?? selection.path}</span><span id="due">
          {#if !browsing}
            {selection.row.due} due
          {:else if opened === undefined}
            {deck.length} {deck.length === 1 ? "card" : "cards"}
          {:else}
            {opened + 1} / {deck.length}
          {/if}
        </span>
      </header>
    {/if}
    <p id="status" role="status">
      {[status, ratingNotice, expired && "Sign in again to continue.", noteNotice]
        .filter(Boolean)
        .join(" ")}
    </p>
    {#if card}
      {#key card.id}<Card {card} bind:revealed />{/key}
    {:else if browsing}
      <Browse cards={deck} {opened} {open} />
    {/if}
    <footer>
      {#if expired || readFailed || ratingNotice}
        <button id="reload" onclick={reload} {@attach focus}> Reload </button>
      {/if}
      {#if card && revealed}
        <fieldset id="ratings" aria-label="Rate recall">
          {#each grades as name}
            <button onclick={() => rate(name)}>{name}</button>
          {/each}
        </fieldset>
      {:else if card}
        <button id="show" onclick={() => (revealed = true)}>Show answer</button>
      {/if}
    </footer>
    {#if shown?.source}
      <a id="source" href={shown.source} target="_blank" rel="noopener noreferrer">↗ Source note</a>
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
{#if shown}
  {#key shown.id}
    <Note
      id={shown.id}
      note={confirmedNotes.has(shown.id) ? confirmedNotes.get(shown.id) : shown.note}
      {saveNote}
      bind:this={notePanel}
    />
  {/key}
{/if}
