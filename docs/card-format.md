# Markdown study cards

For `Options/Bond durations.md`, edit only `sr/Options/Bond durations.md`.
Leave ordinary notes alone. Give each card one repository-wide slug on a
line immediately above its body. Use letters, digits, underscores and hyphens.
Keep the slug when moving or correcting the card so its review history follows.
Keep scheduling data, edit logs and agent commentary out of the mirror.

```markdown
<!-- sr:bond-zcb-duration -->
A zero-coupon bond maturing in $T$ years has duration ==$T$ years==.

At annual effective yield $y$, modified duration is ==$T/(1+y)$ years==.

## Macaulay duration

<!-- sr:bond-zcb-cash-flow -->
<details>
<summary>Why is duration equal to maturity for a zero-coupon bond?</summary>

<details><summary>Hint</summary>Count the cash flows.</details>
<details><summary>Hint</summary>When does the principal arrive?</details>

The only cash flow occurs at maturity, so it carries all the weight.
</details>
```

All `==...==` blanks in a card become `[...]` together and reveal together.
Blank lines stay inside the card. A new marker, heading or end of file ends it.
For Q&A, put the question in the outer summary. Optional nested details with
summary `Hint` appear in order. The remaining body is the answer.

Cards link to the top of the original note until a `#` through `######`
heading selects a section. Copy headings in source order, including repeats:
the second `Macaulay duration` links to `#macaulay-duration-1`.
Use standard `$...$` and `$$...$$` KaTeX without custom macros. Put literal
syntax in inline code or fenced code blocks.

Validate the whole checkout after editing. A missing heading gives a warning.
Errors block the entire deck: check the reported mirror and line for a missing
source, a missing or repeated slug, broken tags, empty questions, hints or
answers, or unpaired or empty blanks. Fix the mirror and validate again.
Validation checks card structure, not whether KaTeX can render a formula.
