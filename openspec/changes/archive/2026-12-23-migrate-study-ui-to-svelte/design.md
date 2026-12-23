# Design

## Context

[Preview and review](proposal.md) share a renderer but update their DOM independently. Both Workers serve browser files directly. The preview server allows specific asset paths and the installed skill carries its own copy.

## Goals / Non-Goals

Keep the canonical UI in `browser/`. Preserve [rendering behavior](specs/browser-study/spec.md), keyboard controls, focus and review recovery. Leave card parsing, Worker APIs, authentication and D1 unchanged.

## Decisions

- **Svelte 5** lets the tree and card controls follow selection and reveal state without manually synchronizing DOM nodes. Keep separate entry points so preview owns local navigation and hints while review owns queue requests and ratings.
- **Vite** builds both pages with local scripts, CSS and KaTeX fonts. Manual vendor copying cannot compile Svelte components. The existing Workers already handle routes, so SvelteKit adds no needed routing.
- **One `markdown(text)` function** configures markdown-it with `@mdit/plugin-katex`. The plugin passed all four renderer tests in isolation. The default remark/rehype pipeline treated prices as math and rendered one-line double-dollar equations inline. Remove the handwritten parsing rules.

## Risks / Trade-offs

- Rendering HTML can expose authored markup → Keep raw HTML disabled, allow only HTTP(S) links, render image labels as text and retain KaTeX trust and size limits. Only insert HTML returned by the shared renderer.
- Generated asset names can break offline preview → Package the build output and restrict preview to its generated files. Test without network access.
- Changing UI state during a request can show stale cards or repeat a rating → Preserve latest-read checks, pending write locks and recovery by fresh read.

## Migration Plan

Switch the renderer and both pages together with the asset consumers. Verify the packaged preview and both Worker dry runs before release. To roll back, rebuild the previous revision and its skill bundle. No data migration is needed.
