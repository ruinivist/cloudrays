# Study architecture

## Why the browser is canonical

The owner reviews cards exclusively in the browser. The browser defines how a published card appears, how the answer is revealed and how the owner grades it. Discord required a second presentation, session management and a deployed service for a review path the owner never used.

The local skill already publishes approved Git snapshots to D1. Maintaining a separate GitHub index for the bot meant storing private notes again, managing credentials and refreshing cached text. Browser review only needs the published cards and their source links. We retired the bot and its index together.

## One schedule across devices

    Notes checkout                      Hosted browser
          |                                   |
    Local skill                      Access + hosted Worker
          |                                   |
          +-- approved sync --> D1 <--- queue and ratings

The hosted Worker verifies the signed Access assertion before dispatching any request. It pins the configured origin and requires same-origin JSON requests for the queue and ratings. The website has no sync endpoint. Offline validation and local preview never reach D1. Preview serves parsed working-tree cards on loopback using the same Markdown and KaTeX renderer as review. It has no rating route.

| Owner                     | Responsibilities                                                                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Study library             | Parse mirrors, resolve sources, compare decks, apply approved changes, select cards, order hints, mask and reveal blanks, run FSRS and execute study SQL. |
| Local skill               | Read note conventions, edit mirrors, run bundled scripts, read local commits, present changes and obtain approval.                                        |
| Browser and hosted Worker | Render Markdown and KaTeX, handle keyboard input and maintain the current interaction. Browser requests reach D1 through the Worker.                      |

Keep client dependencies outside the library. Pass the D1 binding into storage operations. Return structured data, including card ID, version, source, Markdown and review outcomes. The browser renders these results. Keep scheduling policy and SQL in the library.

## Which copy wins?

| Data                              | Authority                    | Identity                            |
| --------------------------------- | ---------------------------- | ----------------------------------- |
| Authored cards and source links   | Local Git `HEAD` at sync     | Repository and immutable slug       |
| Published deck                    | Last approved snapshot in D1 | Repository and published commit SHA |
| Due dates, FSRS state and reviews | Shared remote D1             | Stable card ID and version          |
| Selected scope and reveal state   | Browser tab                  | Card ID and version                 |

A Git commit identifies a snapshot. A slug survives edits and file moves. A version protects a particular review or content revision. These identifiers serve different purposes.

## Why sync uses local HEAD

**Accepted decision for a single owner.** The owner chooses what to publish
by selecting a local commit and approving the diff. Once committed, a snapshot
can be published, backed up, or both, in either order.

| Action | Result                                                                      |
| ------ | --------------------------------------------------------------------------- |
| Edit   | Draft. Validate and preview the working tree, including untracked mirrors.  |
| Commit | Save. Git records a named snapshot that can be inspected and restored.      |
| Sync   | Publish. Review the difference between local `HEAD` and D1, then confirm.   |
| Push   | Back up. GitHub receives the selected commits independently of publication. |

The working tree can contain half-written cards. A commit gives the owner
a stable version to review while continuing to edit. Requiring remote
`main` would force a push and sometimes a merge or rebase before studying
a saved deck. Publishing on push would also turn every backup into a release.
Neither suits a single owner who wants to choose when cards enter review.

**Recovery.** To undo a content change, revert it in Git or select an older
commit, then inspect and approve a fresh sync. Missing slugs are suspended.
Restoring the same slug in the same repository brings back the card with its
current schedule and review history. Git cannot rewind ratings or recover an
unpushed commit lost with the machine. Keep backups of commits you care about.

**Accepted trade-off.** An older checkout can replace newer published cards.
The confirmation shows the selected and previously published revisions and
lists changes, including suspensions. The concurrency check catches changes
during confirmation. It cannot decide whether an older snapshot was intended.
Check the diff especially carefully when switching machines or branches.

Keep this decision unless the owner changes the requirements. Shared
publishing by multiple authors or a request to publish unattended would
justify revisiting who selects a release. A stale checkout alone is already
covered by this decision.

## Publishing a deck

1. The skill edits `sr/` and checks the working tree offline. After validation, the agent commits only its mirror changes. Pushing is a separate operation.
2. `flashcards sync` reads the complete local `HEAD` revision and compares authored content with D1. It lists changes by slug and counts excluded uncommitted changes. A push alone changes nothing in D1.
3. The owner reviews the diff. A yes in the same terminal session authorizes the displayed plan. Sync rechecks local HEAD and repository identity before the generation-guarded D1 batch. A changed source revision or superseded preview requires a fresh diff.
4. Apply writes the approved changes and publication revision together. Missing slugs are suspended. Edits and restorations retain scheduling and history. Reviews never flow back into Git.

## Reviewing a card

Each card stores its literal file `path` relative to `sr/`. Sync sets `source`
to the whole GitHub note URL only when a regular file exists at that path
outside `sr/` in the committed tree. Otherwise `source` is null.

The browser starts at All cards (`""`). Scopes use `owner/repo`, followed by
the literal folder or file path. Folder prefixes end in `/` so `db/` excludes
`db-tools/`. Files match exactly. Display labels omit the final `.md` and
include owners for duplicate repository names.

`readQueue` batches active note counts and selection at one cutoff. The queue selects by earliest due time, then card ID. An active note with nothing due stays in the tree. If publication removes a selected path, the browser must request All cards again rather than treating the missing scope as complete.

New cards enter the due queue immediately. Counts, selection and rating exclude suspended cards. Revealing an answer changes only the current tab.

If two tabs show version 7, the first successful rating records one review and advances the card to version 8. The second tab receives a stale result and reloads without adding a second review. The same protection applies after an edit or suspension.

## Where to make a change

Change scheduling, selection and card semantics once in the library and test them against a shared set of cases. Change rendering, and controls in the browser. Rebuild the skill bundle when its imported logic changes. Keep Wrangler credentials outside the browser, notes repository and distributed skill.

See the [publication requirements](../openspec/specs/markdown-cards/spec.md), [review requirements](../openspec/specs/study-review/spec.md) and [browser study requirements](../openspec/specs/browser-study/spec.md). Keep this guide current when ownership or data flow changes.
