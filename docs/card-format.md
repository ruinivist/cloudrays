# Card format

Cards are plain Markdown files with a bit of custom syntax that Cloudrays understands.

## Where cards live

Put card files under `sr/` in your notes repository:

- To pair cards with a note like `Options/Bond durations.md`, create `sr/Options/Bond durations.md` and leave the note alone.
- Standalone files under `sr/` also work.
- If a matching note exists outside `sr/`, the review UI links to it on GitHub's `main` branch.

Start every card with a unique slug comment:

```markdown
<!-- sr:bond-zcb-duration -->
```

Use letters, digits, `_`, and `-`. Keep the same slug when editing or moving a card so its review history stays attached.

Headings organize cards freely. A card ends at the next heading, slug marker, or end of file.

## Cloze cards

Wrap blanks in `⟦...⟧`. All blanks in a card hide as blank lines and reveal together in place.

````markdown
<!-- sr:bond-zcb-duration -->

A zero-coupon bond maturing in $T$ years has duration ⟦$T$ years⟧.

At annual effective yield $y$, modified duration is ⟦$T/(1+y)$ years⟧.

<!-- sr:check-value -->

```python
if x == ⟦42⟧:
    ⟦print(x)⟧
```
````

- Works in prose, math (e.g. `$\frac{⟦a⟧}{b}$`), inline code, and fenced code.
- In code, leave indentation outside the brackets.
- Blanks can span lines but cannot nest.

## Q&A cards

Wrap the card in `<details>`, with the question in `<summary>` and the answer in the body:

```markdown
<!-- sr:bond-zcb-cash-flow -->
<details>
<summary>Why does duration equal maturity for a zero-coupon bond?</summary>

The only cash flow occurs at maturity, so it carries all the weight.

</details>
```

Leave blank lines around inner Markdown inside `<details>` so VS Code and GitHub render it natively.

## Hints and explanation

Both card types support optional `<details>` blocks (on cloze cards, put them after the cloze text):

- `Hint`: any number, shown in order before reveal.
- `Explanation`: at most one, hidden until reveal.

```markdown
<!-- sr:bond-zcb-cash-flow -->
<details>
<summary>Why does duration equal maturity for a zero-coupon bond?</summary>

The only cash flow occurs at maturity, so it carries all the weight.

<details><summary>Hint</summary>Count the cash flows.</details>

<details>
<summary>Explanation</summary>

Duration is a weighted average time to cash flows, and 100% of the weight is at $T$.

</details>
</details>
```

After reveal, the UI shows the answer first, then collapsed hints, then the collapsed explanation.

## Semantic highlights

Highlight short, high-signal phrases with four reserved roles:

| Name    | Color      | Purpose                                                       |
| ------- | ---------- | ------------------------------------------------------------- |
| `focus` | Blue       | Subject, symbol, API, or question focus                       |
| `key`   | Mint green | Key idea, mechanism, behavior, or contrast (bold in prose)    |
| `scope` | Amber      | Trigger, version, mutability, count, edge case, or assumption |
| `warn`  | Coral      | Failure, exception, negation, trap, or undefined behavior     |

- In Markdown (including inline code and whole formulas): `[text](#focus)`, `[text](#key)`, `[text](#scope)`, `[text](#warn)`
- Only for sub-terms inside a KaTeX formula: `\htmlClass{focus}{...}`, `\htmlClass{key}{...}`, `\htmlClass{scope}{...}`, `\htmlClass{warn}{...}`

## Math and validation

- Use standard `$...$` and `$$...$$` KaTeX (no custom macros).
- Code blocks and inline code prevent `#`, `<!-- sr:... -->`, and `<details>` from being treated as card structure.
- Run `flashcards validate` after editing. Any structural error (missing/duplicate slug, malformed `<details>`, empty field, unmatched `⟦...⟧`) blocks the entire deck. Validation does not check whether KaTeX renders.
