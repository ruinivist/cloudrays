# Markdown study cards

Write cards anywhere under the root `sr/` directory. Standalone files are fine.
When working from a note such as `Options/Bond durations.md`, prefer
`sr/Options/Bond durations.md` and leave the note alone.
Give each card one repository-wide slug on a
line immediately above its body. Use letters, digits, underscores and hyphens.
Keep the slug when moving or correcting the card so its review history follows.
Keep scheduling data, edit logs and agent commentary out of the mirror.

```markdown
<!-- sr:bond-zcb-duration -->

A zero-coupon bond maturing in $T$ years has duration ⟦$T$ years⟧.

At annual effective yield $y$, modified duration is ⟦$T/(1+y)$ years⟧.

## Macaulay duration

<!-- sr:bond-zcb-cash-flow -->
<details>
<summary>Why is duration equal to maturity for a zero-coupon bond?</summary>

<details><summary>Hint</summary>Count the cash flows.</details>
<details><summary>Hint</summary>When does the principal arrive?</details>

The only cash flow occurs at maturity, so it carries all the weight.
</details>
```

All `⟦...⟧` blanks in a card become `[...]` together and reveal together.
Use these brackets in prose, math, inline code and fenced code. For example,
`$\frac{⟦a⟧}{b}$` hides only the numerator. In code, leave indentation outside
the brackets to keep it visible.

````markdown
<!-- sr:check-value -->

```python
if x == ⟦42⟧:
    ⟦print(x)⟧
```
````

Blanks can span lines but cannot nest. `==` is literal text.
Blank lines stay inside the card. A new marker, heading or end of file ends it.
For Q&A, put the question in the outer summary; the remaining body is the
answer. On either Q&A or cloze cards (after the cloze text), optional `<details>` blocks with summary
`Hint` appear in order, and an optional single `<details>` block with summary
`Explanation` holds extra reasoning. Leave blank lines around Markdown inside
`<details>` so VS Code and GitHub render it natively. Hints are available before
reveal. Revealing shows the solution first, followed by collapsed hints and then
the collapsed explanation, when present.

## Optional emphasis

Use Markdown link syntax with three reserved fragments. Review renders
these as colored text. Use `#target` for the recall target, `#condition`
for assumptions and `#concept` for key ideas. Inside KaTeX, use
`\htmlClass{concept}{...}` with one of the same three names, without `#`.
These are the only allowed classes. Leave colors and theme choices to the UI.

```markdown
<!-- sr:bs-d2 -->
<details>
<summary>Under Black–Scholes [$(q=0)$](#condition), express [$d_2$](#target) as the [standardized distance](#concept) from $\ln K$ to $\mathbb E^{\mathbb Q}[\ln S_T]$ in terms of $S_0,K,r,\sigma,T$.</summary>

$$
\htmlClass{target}{d_2} =
\frac{\overbrace{\ln(S_0/K)+(r-\tfrac12\sigma^2)T}^{\small\textstyle\htmlClass{concept}{\mathbb E^{\mathbb Q}[\ln S_T]-\ln K}}}
{\underbrace{\sigma\sqrt T}_{\small\textstyle\htmlClass{concept}{\operatorname{SD}^{\mathbb Q}(\ln S_T)}}}
$$

<details><summary>Hint</summary>Which term in the terminal log price varies across outcomes?</details>

<details>
<summary>Explanation</summary>

Under the risk-neutral measure, $\ln S_T=\ln S_0+(r-\tfrac12\sigma^2)T+\sigma\sqrt T Z$ with $Z$ standard normal.

The random term averages to zero. Subtracting $\ln K$ from the mean gives the numerator because $\ln S_0-\ln K=\ln(S_0/K)$. Only the random term varies, so the standard deviation is $\sigma\sqrt T$.

</details>
</details>
```

## Notes and validation

Headings organize cards freely. They need no counterpart in a note.
If the published commit contains a regular file at the same path outside
`sr/`, review links to the whole note on GitHub’s `main` branch. The link
may be unavailable until the note is pushed there.

Use standard `$...$` and `$$...$$` KaTeX without custom macros. Code protects
headings, card markers and hint tags from interpretation.

Validate the whole checkout after editing.
Errors block the entire deck: check the reported mirror and line for a missing
or repeated slug, broken tags, empty questions, hints or
answers, or unpaired or empty blanks. Fix the mirror and validate again.
Validation checks card structure, not whether KaTeX can render a formula.
