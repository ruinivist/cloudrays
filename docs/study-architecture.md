# Study architecture

Discord, the local browser Worker and the [portable authoring skill](study-setup.md) use `src/study/`.

## One library, three entry points

    Notes checkout                    Browser (primary)       Discord
          |                                  |                    |
    Local skill                       Local Worker         Deployed Worker
    Git + Wrangler                     Wrangler              D1 binding
          |                                  |                    |
          v                                  v                    v
    +----------------------------------------------------------------+
    | Shared study library                                           |
    | parse and validate | diff and apply | select, reveal and rate  |
    |                       D1 queries and writes                    |
    +----------------------------------------------------------------+
                                   |
                          cloudrays-study (D1)

Each process imports the parts of the library it uses. The box represents shared source code. There is no shared application server to deploy or public sync endpoint to secure. Offline validation and local preview never reach D1. Preview serves parsed working-tree cards on loopback using the same Markdown and KaTeX renderer as review. It has no rating route.

| Owner | Responsibilities |
| --- | --- |
| Study library | Parse mirrors, resolve sources, compare decks, apply approved changes, select cards, order hints, mask and reveal blanks, run FSRS and execute study SQL. |
| Local skill | Read note conventions, edit mirrors, run bundled scripts, fetch Git revisions, present changes and obtain approval. |
| Local browser and its Worker | Start on loopback, render Markdown and KaTeX, handle keyboard input and maintain the current interaction. The Worker alone accesses D1. |
| Discord | Authorize the owner, manage DM sessions, present questions, provide AI feedback and deliver reminders. |

Keep client dependencies outside the library. Pass the D1 binding into storage operations. Return structured data, including card ID, version, source, Markdown and review outcomes. Each client chooses how to display it. No client implements its own scheduling policy or writes study SQL.

## Which copy wins?

| Data | Authority | Identity |
| --- | --- | --- |
| Authored cards and source links | Pushed Git `main` | Repository and immutable slug |
| Published deck | Last approved snapshot in D1 | Repository and published commit SHA |
| Due dates, FSRS state and reviews | Shared remote D1 | Stable card ID and version |
| Unanswered question and hint position | Current client session | Card ID and version |

A Git commit identifies a snapshot. A slug survives edits and file moves. A version protects a particular review or content revision. These identifiers serve different purposes.

## Publishing a deck

1. The skill edits `sr/` and checks the working tree offline. After validation, the agent commits only its mirror changes. Pushing is a separate operation.
2. After a push, `flashcards sync` reads the complete pushed revision and compares authored content with D1. It lists changes by slug and flags local work outside the published source. A push alone changes nothing in D1.
3. The owner reviews the diff. Only explicit approval authorizes `flashcards sync --apply <receipt>` for that preview. A changed source revision or superseded preview requires a fresh diff.
4. Apply writes the approved changes and publication revision together. Missing slugs are suspended. Edits and restorations retain scheduling and history. Reviews never flow back into Git.

Discord's `/repo` commands maintain a separate search index in Durable Object SQLite. A note refresh cannot publish or retire a card. Publishing works even when the notes repository has never been registered in Discord.

## Reviewing a card

Discord selects globally. The browser starts at All cards (`""`) and can narrow selection to `owner/repo`, a folder or a note. Folder scopes are encoded GitHub `blob/main` URL prefixes ending in `/`, matched literally so `db/` excludes `db-tools/`. Note scopes match the exact URL without a heading fragment. Both require the exact repository. Display labels decode each segment once, omit the final `.md` and include owners for duplicate repository names.

`readQueue` batches active note counts and selection at one cutoff. Both clients select by earliest due time, then card ID. An active note with nothing due stays in the tree. If publication removes a selected path, the browser must request All cards again rather than treating the missing scope as complete.

Both clients request the next card from the same library. New cards enter the due queue immediately. Counts, selection and rating exclude suspended cards. Revealing hints or answers changes only the client session.

If the browser and Discord show version 7, a successful browser rating records one review and advances the card to version 8. A later Discord click for version 7 returns a stale result. Discord fetches a current prompt without adding a second review. The same protection applies after an edit or suspension.

## Where to make a change

Change scheduling, selection and card semantics once in the library and test them against a shared set of cases. Change rendering, controls and notifications in the relevant client. Rebuild the skill bundle when its imported logic changes. Keep Wrangler credentials outside the browser, notes repository and distributed skill.

The OpenSpec change `add-markdown-study-cards` tracks the library, local publishing and Discord migration. Browser implementation belongs to a separate change. Keep this guide current when ownership or data flow changes.
