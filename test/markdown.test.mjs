/*
 * Markdown contract
 *
 *   in-memory notes + mirrors -> validateDeck -> authored fields and diagnostics
 *
 * Check complete prompts and answers so literal code or math cannot silently
 * disappear, and keep headings independent of optional notes.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { validateDeck } from "../src/study/markdown.ts";

const path = "Options/Bond #1.md";
const url = "https://github.com/me/notes/blob/main/Options/Bond%20%231.md";

/** Pair a nested mirror with its unmodified source. */
function deck(mirror, note = "") {
  return validateDeck(
    "me/notes",
    new Map([
      [path, note],
      [`sr/${path}`, mirror],
    ]),
  );
}

test("nested hints preserve math, code and ordering", () => {
  const answer = "$$\n\\frac{T}{1+y}\n$$\n~~~html\n<details>==example==</details>\n~~~";
  assert.deepEqual(
    deck(`<!-- sr:duration -->
<details>
<summary>Duration at $y$?</summary>
<details><summary>Hint</summary>Use $T$.</details>
<details><summary>Hint</summary>Ignore \`</details>\`.</details>
${answer}
</details>
<!-- sr:short -->
<details><summary>Why?</summary>Because.</details>`),
    {
      cards: [
        {
          slug: "duration",
          path,
          source: url,
          kind: "qa",
          prompt: "Duration at $y$?",
          answer,
          explanation: null,
          hints: ["Use $T$.", "Ignore `</details>`."],
        },
        {
          slug: "short",
          path,
          source: url,
          kind: "qa",
          prompt: "Why?",
          answer: "Because.",
          explanation: null,
          hints: [],
        },
      ],
      errors: [],
    },
  );
});

test("one multiline cloze ignores literal syntax and ends at headings or markers", () => {
  const example = "```md\n# Fake\n<!-- sr:fake -->\n==literal==\n```\n`==code==`";
  const heading = "###### Macaulay duration!";
  const { cards, errors } = deck(
    `<!-- sr:first -->
$E[X]$ is ⟦the mean⟧

Its unit is ⟦the unit of X⟧
${example}
${heading}
<!-- sr:second -->
⟦two⟧
<!-- sr:third -->
⟦three⟧
${heading}
<!-- sr:last -->
⟦$T$⟧`,
    `${heading}\n${example}\n${heading}`,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(cards[0], {
    slug: "first",
    path,
    source: url,
    kind: "cloze",
    explanation: null,
    hints: [],
    prompt: `$E[X]$ is [...]\n\nIts unit is [...]\n${example}`,
    answer: `$E[X]$ is the mean\n\nIts unit is the unit of X\n${example}`,
  });
  assert.deepEqual(
    cards.slice(1).map((card) => [card.source, card.answer]),
    [
      [url, "two"],
      [url, "three"],
      [url, "$T$"],
    ],
  );
});

test("clozes mask a numerator and inline code without changing surrounding syntax", () => {
  const { cards, errors } = deck("<!-- sr:ratio -->\n$\\frac{⟦a⟧}{b}$ and `⟦a⟧ / b`");
  assert.deepEqual(errors, []);
  assert.equal(cards[0].prompt, "$\\frac{[...]}{b}$ and `[...] / b`");
  assert.equal(cards[0].answer, "$\\frac{a}{b}$ and `a / b`");
});

test("fenced code masks tokens, lines and multiline blanks while preserving indentation", () => {
  const { cards, errors } = deck(`<!-- sr:code -->
~~~python
if x == ⟦42⟧:
    ⟦print(x)⟧
    ⟦save(x)
    return x⟧
~~~`);
  assert.deepEqual(errors, []);
  assert.equal(cards[0].prompt, "~~~python\nif x == [...]:\n    [...]\n    [...]\n~~~");
  assert.equal(
    cards[0].answer,
    "~~~python\nif x == 42:\n    print(x)\n    save(x)\n    return x\n~~~",
  );
});

test("unmatched headings and standalone files need no source validation", () => {
  const text = "# Unrelated heading\n<!-- sr:top -->\n⟦ok⟧";
  const linked = deck(text);
  assert.deepEqual(linked.errors, []);
  assert.equal(linked.cards[0].source, url);
  const standalone = validateDeck("me/notes", new Map([[`sr/${path}`, text]]));
  assert.deepEqual(standalone, { cards: [{ ...linked.cards[0], source: null }], errors: [] });
});

test("only root mirrors count and any error withholds the entire deck", () => {
  const files = new Map([
    ["other/sr/note.md", "⟦ordinary⟧"],
    ["a.md", ""],
  ]);
  assert.deepEqual(validateDeck("me/notes", files), { cards: [], errors: [] });

  files.set("sr/a.md", "\n<!-- sr:same -->\n⟦secret⟧");
  files.set("sr/b.md", "<!-- sr:same -->\n⟦secret⟧");
  const result = validateDeck("me/notes", files);
  assert.deepEqual(result.cards, []);
  assert.deepEqual(result.errors, ["sr/b.md:1: duplicate slug; first declared at sr/a.md:2"]);
});

test("missing identifiers and bodies cannot silently remove a card", () => {
  for (const text of [
    "⟦secret⟧",
    "<!-- sr: -->",
    "<details><summary>secret</summary>A</details>",
  ]) {
    assert.deepEqual(deck(text).errors, [`sr/${path}:1: missing or invalid slug marker`]);
  }
  assert.deepEqual(deck("<!-- sr:empty -->").errors, [`sr/${path}:1: missing card body`]);
});

test("structural diagnostics locate the failure without including private content", () => {
  const start = "<details><summary>secret</summary>";
  for (const [body, line, reason] of [
    ["secret", 2, "missing cloze blank"],
    ["==secret==", 2, "missing cloze blank"],
    ["~~~\nsecret⟧\n~~~", 3, "unmatched cloze delimiter"],
    ["⟦outer ⟦secret⟧⟧", 2, "unmatched cloze delimiter"],
    ["⟦secret⟧\n⟦  ⟧", 3, "empty cloze blank"],
    ["⟦secret⟧\n⟦oops", 3, "unmatched cloze delimiter"],
    ["⟦secret⟧\n~~~\n<!-- sr:hidden -->", 3, "unclosed code fence"],
    [start, 2, "unclosed details or summary"],
    ["<details><summary> </summary>secret</details>", 2, "empty question"],
    [`${start}\n</details>`, 3, "empty answer"],
    [`${start}\n<details><summary>Hint</summary></details>A</details>`, 3, "empty hint"],
    [
      `${start}\n<details><summary>secret</summary>H</details>A</details>`,
      3,
      "expected Hint or Explanation summary",
    ],
    [`${start}\n<summary>secret</summary>A</details>`, 3, "malformed details or summary"],
    [`${start}A</details>\n</details>`, 3, "malformed details or summary"],
    [`${start}A</details>\nsecret`, 3, "unexpected text after details"],
  ]) {
    const result = deck(`<!-- sr:test -->\n${body}`);
    assert.deepEqual(result.errors, [`sr/${path}:${line}: ${reason}`]);
    assert.deepEqual(result.cards, []);
  }
});

test("broken adjacent markers cannot merge previously independent cards", () => {
  for (const marker of ["<!-- sr -->", "<!-- sr :two -->", "<!-- SR:two -->"]) {
    const result = deck(`<!-- sr:one -->\n⟦one⟧\n${marker}\n⟦two⟧`);
    assert.deepEqual(result.cards, []);
    assert.match(result.errors[0], /:3: missing or invalid slug marker/);
  }
});

test("multiline code spans preserve literal equality and marker syntax", () => {
  const literal = "``example `\n==literal==\n<!-- sr:fake -->\n# Fake\n``";
  const result = deck(`<!-- sr:one -->\n${literal}\n⟦real⟧`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.cards[0].answer, `${literal}\nreal`);
  assert.equal(result.cards[0].prompt, `${literal}\n[...]`);
});

test("escaped backticks cannot swallow the next card's identity", () => {
  const result = deck("<!-- sr:one -->\n⟦one⟧ \\`\n<!-- sr:two -->\n\\` ⟦two⟧");
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.cards.map((card) => card.slug),
    ["one", "two"],
  );
});

test("nested explanation is extracted separately and ignores tags in code", () => {
  const example = "```html\n<details><summary>Explanation</summary>Ignored</details>\n```";
  const result = deck(`<!-- sr:q -->
<details>
<summary>Q</summary>
${example}
A
<details>
<summary>Explanation</summary>

Reason with $x^2$.

</details>
</details>`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.cards[0].answer, `${example}\nA`);
  assert.equal(result.cards[0].explanation, "Reason with $x^2$.");
});

test("cloze cards share Hint and Explanation extraction without masking them", () => {
  const result = deck(`<!-- sr:cloze-aids -->
The drift is ⟦r - 0.5σ²⟧.
<details><summary>Hint</summary>Check Itô term ⟦literal⟧.</details>
<details>
<summary>Explanation</summary>

Log-normal convexity shift.

</details>`);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.cards[0], {
    slug: "cloze-aids",
    path,
    source: url,
    kind: "cloze",
    prompt: "The drift is [...].",
    answer: "The drift is r - 0.5σ².",
    hints: ["Check Itô term ⟦literal⟧."],
    explanation: "Log-normal convexity shift.",
  });
});
