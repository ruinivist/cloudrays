---
name: flashcards
description: Author, refine, validate or publish Markdown study cards beside GitHub notes. Use for flashcards, spaced repetition, clozes and review decks.
---

For a global installation request, follow the [setup guide](../../../docs/study-setup.md)
and run `npm run install:skill`. If running noninteractively, recommend the
optional terminal shortcut and ask the user before creating it. Share the
direct Wrangler login command and the executable path printed by the installer.

Use the version of the flashcards skill in this Cloudrays checkout.
From the Cloudrays root, run `npm run build:skill` to assemble the current
scripts, format guide and D1 configuration. If dependencies are missing,
follow the [setup guide](../../../docs/study-setup.md) first.

Set `skill` to the absolute path of `dist/flashcards` in this checkout.
Read and follow [the authoring and publishing instructions](../../../skills/flashcards/SKILL.md)
using that directory for all bundled resources. Run the skill commands
from the target notes repository root, not the build directory.
