# Design

## Context

The publisher stores the full repository name and original GitHub note URL on each card. The shared study library already selects the earliest active due card globally and commits versioned ratings. See [study architecture](../../../docs/study-architecture.md) and the [proposal](proposal.md).

## Goals / Non-Goals

Keep the current scope and reveal state in the tab. Keep all study queries and scheduling in the shared library. Avoid a second copy of the deck, browser persistence and changes to the deployed Discord Worker.

## Decisions

### One screen, two states

Use JetBrains Mono when installed, falling back to the system monospace font. Keep the sidebar narrow, with a thin divider and generous whitespace. Follow the system light or dark preference. Highlight the selected row subtly and mute zero counts. Center a readable column in the remaining space. Allow long content to scroll.

```text
 All cards           8  |  systems / consensus / raft       2 due
                        |
 v finance           5  |
     bonds           5  |  What starts a Raft election?
 v systems           3  |
   v consensus       3  |          [ Show answer ]
       paxos         1  |
     * raft          2  |
```

On reveal keep the tree in place and change only the review pane.

```text
                        |  systems / consensus / raft       2 due
                        |
                        |  What starts a Raft election?
                        |  --------------------------------------
                        |  A follower's election timeout expires.
                        |
                        |  [ Again ] [ Hard ] [ Good ] [ Easy ]
```

After the last due card in this note, keep the selection and update its ancestors.

```text
 All cards           6  |  systems / consensus / raft       0 due
                        |
 v finance           5  |           All caught up.
     bonds           5  |
 v systems           1  |
   v consensus       1  |
       paxos         1  |
     * raft          0  |
```

Use native buttons with visible focus and separate expansion and selection controls. Preserve normal keyboard activation on focused controls. Ignore held shortcuts and move focus to the new prompt after selection or rating. Announce save errors and completion. Render the published prompt and answer locally with Markdown and KaTeX, disabling raw HTML, unsafe URLs, external embeds and trusted math commands. Treat fenced code literally.

### Derive navigation from published sources

Group active cards by repository and source without its fragment, summing due cards at one cutoff. Split the original note path after the GitHub main branch prefix, then decode each segment once for display. Hide the final .md extension. Show the repository name alone unless owners are needed to disambiguate. Preserve the full owner/repository and encoded path for identity. A root note sits directly below its repository.

Use the same source boundaries for navigation and selection. Bind the exact repository and compare the fragment-free source exactly for notes or by a literal slash-terminated prefix for folders. Wildcards in filenames must stay literal. Keep unfiltered calls unchanged. Deriving the tree avoids a hierarchy table and a second sync process.

### Local service, shared schedule

```text
 Browser tab --> loopback Worker --> src/study/ --> remote D1
 Discord     --> deployed Worker --> src/study/ ------^
```

Serve assets and study requests from one local origin using a separate local entry point. Use the authenticated remote D1 binding only in the Worker. Restrict the host to the configured loopback address, require same-origin API requests with a custom header, reject foreign origins and disable cross-origin access. Accept ratings only via validated JSON POST. Keep the local API out of deployment. The owner's local OS account is the trust boundary.

Load the tree and scoped prompt on entry and after a save. Ignore late responses for a previous selection. Reveal locally. While saving, lock rating and scope controls. Reuse the atomic version check so concurrent clients cannot double-rate. A stale result triggers a notice and fresh read. On an uncertain result, offer Reload. If a confirmed save is followed by a failed read, retry only the read.

## Risks / Trade-offs

- Remote D1 requires connectivity. Show a retryable error and avoid offline writes.
- Counts are snapshots. Refresh on selection and after ratings without background polling. If publication removed the selected path, explain the change and return to All cards.
- Ratings affect the owner's real schedule. Use isolated fixtures for automated tests and document the live connection at startup.

## Migration Plan

No migration or deployment is needed. Start the local service on demand and stop it to remove access. Accepted reviews persist in D1 after shutdown.
