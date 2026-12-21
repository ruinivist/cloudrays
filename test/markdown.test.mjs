/*
 * Markdown contract
 *
 *   in-memory notes + mirrors -> validateDeck -> authored fields and diagnostics
 *
 * Check complete prompts and answers so literal code or math cannot silently
 * disappear, and verify anchors against the original rather than the mirror.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { validateDeck } from "../src/study/markdown.ts";

const path = "Options/Bond #1.md";
const url = "https://github.com/me/notes/blob/main/Options/Bond%20%231.md";

/** Pair a nested mirror with its unmodified source. */
function deck(mirror, note = "") {
  return validateDeck("me/notes", new Map([[path, note], [`sr/${path}`, mirror]]));
}

test("nested hints preserve math, code and ordering", () => {
  const answer = "$$\n\\frac{T}{1+y}\n$$\n~~~html\n<details>==example==</details>\n~~~";
  assert.deepEqual(deck(`<!-- sr:duration -->
<details>
<summary>Duration at $y$?</summary>
<details><summary>Hint</summary>Use $T$.</details>
<details><summary>Hint</summary>Ignore \`</details>\`.</details>
${answer}
</details>
<!-- sr:short -->
<details><summary>Why?</summary>Because.</details>`), {
    cards: [
      { slug: "duration", source: url, kind: "qa", prompt: "Duration at $y$?", answer,
        hints: ["Use $T$.", "Ignore `</details>`."] },
      { slug: "short", source: url, kind: "qa", prompt: "Why?", answer: "Because.", hints: [] },
    ],
    errors: [], warnings: [],
  });
});

test("one multiline cloze ignores literal syntax and ends at headings or markers", () => {
  const example = "```md\n# Fake\n<!-- sr:fake -->\n==literal==\n```\n`==code==`";
  const heading = "###### Macaulay duration!";
  const { cards, errors, warnings } = deck(`<!-- sr:first -->
$E[X]$ is ==the mean==

Its unit is ==the unit of X==
${example}
${heading}
<!-- sr:second -->
==two==
<!-- sr:third -->
==three==
${heading}
<!-- sr:last -->
==$T$==`, `${heading}\n${example}\n${heading}`);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(cards[0], {
    slug: "first", source: url, kind: "cloze", hints: [],
    prompt: `$E[X]$ is [...]\n\nIts unit is [...]\n${example}`,
    answer: `$E[X]$ is the mean\n\nIts unit is the unit of X\n${example}`,
  });
  assert.deepEqual(cards.slice(1).map(card => [card.source, card.answer]), [
    [`${url}#macaulay-duration`, "two"], [`${url}#macaulay-duration`, "three"],
    [`${url}#macaulay-duration-1`, "$T$"],
  ]);
});
