/*
 * Published text -> browser renderer -> HTML
 * Exercise the npm versions served locally, with no browser or network.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { clozeMarkdown, markdown, noteMarkdown } from "../browser/render.js";

test("math and Markdown render outside literal code only", () => {
  const html = markdown("**Q** $a_b$ `$_$`\n\n$$x^2$$\n\n```\n$x$ <b>\n```");
  assert.match(html, /<strong>Q<\/strong>/);
  assert.match(html, /class="katex-display"/);
  assert.equal(html.match(/class="katex"/g).length, 2);
  assert.match(html, /<code>\$_\$<\/code>/);
  assert.match(html, /<pre><code>\$x\$ &lt;b&gt;/);
});

test("markup, unsafe links, image embeds and trusted commands stay inert", () => {
  const html =
    markdown(String.raw`<script>alert(1)</script> [x](javascript:alert) ![x](https://example.com/x)
  $\href{https://example.com}{x}$ $\includegraphics{https://example.com/x}$`);
  assert.doesNotMatch(html, /<(script|img|a)\b/i);
  assert.match(
    markdown("[source](https://example.com)"),
    /<a href="https:\/\/example.com">source<\/a>/,
  );
  assert.equal(markdown("![description](https://example.com/x)").trim(), "<p>description</p>");
});

test("prices cannot consume another price, a formula or literal code", () => {
  const html = markdown(
    "Costs $5. Run `echo $HOME`.\n\nPrice $5 and `$var`\n\nPrice $5 or $10 with $x$.",
  );
  assert.match(html, /Costs \$5\. Run <code>echo \$HOME<\/code>/);
  assert.match(html, /Price \$5 and <code>\$var<\/code>/);
  assert.match(html, /Price \$5 or \$10 with <span class="katex">/);
});

test("display equations can continue on a line starting with a plus sign", () => {
  const html = markdown("Sum:\n$$\na\n+ b\n$$");
  assert.match(html, /class="katex-display"/);
  assert.doesNotMatch(html, /<ul>/);
});

test("only card roles become spans in Markdown and math", () => {
  const html = markdown(
    String.raw`[$x$](#focus) [mean](#key) $\htmlClass{scope}{q=0}$ [undefined](#warn)`,
  );
  assert.match(html, /<span class="focus"><span class="katex">/);
  assert.match(html, /<span class="key">mean<\/span>/);
  assert.match(html, /class="enclosing scope"/);
  assert.match(html, /<span class="warn">undefined<\/span>/);
  assert.doesNotMatch(html, /<a /);
  const unsafe = markdown(
    String.raw`[x](#other) [x](#target) $\htmlClass{focus other}{x}$ $\htmlStyle{display:none}{x}$`,
  );
  assert.doesNotMatch(unsafe, /<a |class="enclosing|style="display:none/);
  assert.match(markdown("`[x](#focus)`"), /<code>\[x\]\(#focus\)<\/code>/);
});

test("fenced code highlights registered languages and keeps inline code plain", () => {
  const java = markdown("```java\n// note\nDeque<Integer> d = new ArrayDeque<>();\n```");
  assert.match(java, /class="hljs-comment">\/\/ note<\/span>/);
  assert.match(java, /class="hljs-keyword">new<\/span>/);
  assert.match(
    markdown('`new ArrayDeque<>("a")`'),
    /<code>new ArrayDeque&lt;&gt;\(&quot;a&quot;\)<\/code>/,
  );

  const clozed = clozeMarkdown("```java\nd.⟦offerLast⟧(1);\n```", false);
  assert.doesNotMatch(clozed, /offerLast/);
  assert.match(clozed, /class="cloze-blank" data-cloze="p0"/);
  assert.match(clozed, /class="hljs-number">1<\/span>/);

  const revealed = clozeMarkdown("```java\nd.⟦offerLast⟧(1);\n```", true);
  assert.match(revealed, /<span class="cloze-fill" data-cloze="p0">offerLast<\/span>/);

  const mdHidden = clozeMarkdown("```markdown\n**⟦bold⟧**\n```", false);
  assert.doesNotMatch(mdHidden, /bold|crcloze/);
  assert.match(mdHidden, /class="cloze-blank" data-cloze="p0"/);
  const mdRevealed = clozeMarkdown("```markdown\n**⟦bold⟧**\n```", true);
  assert.match(mdRevealed, /<span class="cloze-fill" data-cloze="p0">bold<\/span>/);

  const escaped = clozeMarkdown("```java\nList⟦<T>⟧ x;\n```", true);
  assert.match(escaped, /<span class="cloze-fill" data-cloze="p0">&lt;T&gt;<\/span>/);

  const hexHidden = clozeMarkdown("```c\nint x = 0x⟦ff⟧;\n```", false);
  assert.doesNotMatch(hexHidden, /ff|crcloze/);
  assert.match(hexHidden, /class="cloze-blank" data-cloze="p0"/);
  const hexRevealed = clozeMarkdown("```c\nint x = 0x⟦ff⟧;\n```", true);
  assert.match(hexRevealed, /0x<span class="cloze-fill" data-cloze="p0">ff<\/span>;/);
});

test("clozeMarkdown styles blanks and reveals them in place across prose, code and math", () => {
  const source =
    "⟦Collection<E>⟧ extends ⟦**Iterable**⟧.\n\n`$x = ⟦42⟧$` and $\\frac{⟦a⟧}{b}$\n\n```py\nif x == ⟦42⟧:\n    ⟦save(x)\n    return x⟧\n```";
  const hidden = clozeMarkdown(source, false);
  assert.doesNotMatch(hidden, /Collection|Iterable|42|save\(x\)/);
  assert.equal((hidden.match(/class="[^"]*\bcloze-blank\b[^"]*"/g) ?? []).length, 6);
  assert.match(
    hidden,
    /<code>\$x = <span class="cloze-blank" data-cloze="p2" aria-label="blank">\u00a0<\/span>\$<\/code>/,
  );
  assert.match(hidden, /class="enclosing cloze-blank\b/);
  assert.match(hidden, /class="language-py"/);

  const revealed = clozeMarkdown(source, true);
  assert.equal((revealed.match(/class="[^"]*\bcloze-fill\b[^"]*"/g) ?? []).length, 6);
  assert.match(revealed, /<span class="cloze-fill" data-cloze="p0">Collection&lt;E&gt;<\/span>/);
  assert.match(
    revealed,
    /<span class="cloze-fill" data-cloze="p1"><strong>Iterable<\/strong><\/span>/,
  );
  assert.match(
    revealed,
    /<code>\$x = <span class="cloze-fill" data-cloze="p2">42<\/span>\$<\/code>/,
  );
  assert.match(revealed, /class="enclosing cloze-fill\b/);
  assert.match(
    revealed,
    /<span class="cloze-fill" data-cloze="p4">save\(x\)\n    return x<\/span>/,
  );
  assert.doesNotMatch(revealed, /cloze-blank/);
});

test("clozeMarkdown handles multi-paragraph blanks without orphaned tags", () => {
  const source = "Start ⟦first\n\nmiddle\n\nlast⟧ end.";
  const hidden = clozeMarkdown(source, false);
  assert.doesNotMatch(hidden, /first|middle|last|<\/p>\s*<\/p>/);
  assert.equal(
    hidden,
    '<p>Start <span class="cloze-blank" data-cloze="p0" aria-label="blank">\u00a0</span></p>\n<p><span class="cloze-blank" data-cloze="p0" aria-label="blank">\u00a0</span></p>\n<p><span class="cloze-blank" data-cloze="p0" aria-label="blank">\u00a0</span> end.</p>\n',
  );

  const revealed = clozeMarkdown(source, true);
  assert.equal(
    revealed,
    '<p>Start <span class="cloze-fill" data-cloze="p0">first</span></p>\n<p><span class="cloze-fill" data-cloze="p0">middle</span></p>\n<p><span class="cloze-fill" data-cloze="p0">last</span> end.</p>\n',
  );
});

test("clozeMarkdown preserves escaped HTML inside code blanks and role spans inside prose blanks", () => {
  const source = "Keep ⟦[term](#focus)⟧ and `⟦<E>⟧` plus <script>alert(1)</script>.";
  const hidden = clozeMarkdown(source, false);
  assert.doesNotMatch(hidden, /term|&lt;E&gt;|<script>/i);

  const revealed = clozeMarkdown(source, true);
  assert.match(
    revealed,
    /<span class="cloze-fill" data-cloze="p0"><span class="focus">term<\/span><\/span>/,
  );
  assert.match(
    revealed,
    /<code><span class="cloze-fill" data-cloze="p1">&lt;E&gt;<\/span><\/code>/,
  );
  assert.doesNotMatch(revealed, /<script>/i);
});

test("clozeMarkdown avoids HTML attribute breakout, unbalanced list fills and KaTeX & errors", () => {
  const attr = '[click](https://example.com "⟦secret title⟧")';
  assert.equal(
    clozeMarkdown(attr, false),
    '<p><a href="https://example.com" title="___">click</a></p>\n',
  );
  assert.equal(
    clozeMarkdown(attr, true),
    '<p><a href="https://example.com" title="secret title">click</a></p>\n',
  );

  const list = "Start ⟦a\n\n- item 1\n\nb⟧ end.";
  const revealedList = clozeMarkdown(list, true);
  assert.equal(
    revealedList,
    '<p>Start <span class="cloze-fill" data-cloze="p0">a</span></p>\n<ul>\n<li><span class="cloze-fill" data-cloze="p0">item 1</span></li>\n</ul>\n<p><span class="cloze-fill" data-cloze="p0">b</span> end.</p>\n',
  );

  const aligned = String.raw`$$\begin{aligned}
⟦a &= b⟧ \\
c &= d
\end{aligned}$$`;
  assert.doesNotMatch(clozeMarkdown(aligned, true), /katex-error/);
  assert.doesNotMatch(
    clozeMarkdown(String.raw`$$\begin{aligned}⟦a = 1 \\&= 2⟧\end{aligned}$$`, true),
    /katex-error/,
  );
  assert.match(clozeMarkdown(String.raw`$⟦A \& B⟧$`, true), /class="enclosing cloze-fill\b/);
  assert.doesNotMatch(clozeMarkdown("$x^⟦2⟧$", false), /katex-error/);
  assert.doesNotMatch(clozeMarkdown("$x^⟦2⟧$", true), /katex-error/);
  assert.doesNotMatch(clozeMarkdown("$x_⟦i⟧$", false), /katex-error/);
  assert.doesNotMatch(clozeMarkdown("$x_⟦i⟧$", true), /katex-error/);
  assert.equal(
    clozeMarkdown("⟦first\n- second⟧\n- third", false),
    '<p><span class="cloze-blank" data-cloze="p0" aria-label="blank">\u00a0</span></p>\n<ul>\n<li><span class="cloze-blank" data-cloze="p0" aria-label="blank">\u00a0</span></li>\n<li>third</li>\n</ul>\n',
  );
});

test("clozeMarkdown reveals only selected blank IDs when given a Set", () => {
  const source = "⟦one⟧ and `⟦two⟧` plus $\\frac{⟦three⟧}{b}$.";
  const partial = clozeMarkdown(source, new Set(["p1", "m0"]));
  assert.match(partial, /<span class="cloze-blank" data-cloze="p0"/);
  assert.match(partial, /<span class="cloze-fill" data-cloze="p1">two<\/span>/);
  assert.match(partial, /data-cloze="m0"><span class="enclosing cloze-fill\b/);
  assert.doesNotMatch(partial, /\bone\b/);
});

test("only noteMarkdown highlights standalone @agent and @agents tags", () => {
  const source =
    "@agent: add a cloze. Ask @agents, foo@agent, @agentic, @agentship, @agent_1, `@agent`, [@agent: fix](#warn) and [site](https://example.com/@agent).\n\n```\n@agent\n```\n\n$\\text{@agents}$";
  const noteHtml = noteMarkdown(source);
  assert.match(noteHtml, /<span class="focus">@agent<\/span>: add a cloze\./);
  assert.match(noteHtml, /Ask <span class="focus">@agents<\/span>,/);
  assert.match(noteHtml, /foo@agent, @agentic, @agentship, @agent_1,/);
  assert.match(noteHtml, /<code>@agent<\/code>/);
  assert.match(noteHtml, /<span class="warn">@agent: fix<\/span>/);
  assert.match(noteHtml, /<a href="https:\/\/example.com\/@agent">site<\/a>/);
  assert.match(noteHtml, /<pre><code>@agent\n<\/code><\/pre>/);
  assert.equal((noteHtml.match(/class="focus"/g) ?? []).length, 2);

  assert.doesNotMatch(markdown("@agent @agents"), /class="focus"/);
  assert.doesNotMatch(clozeMarkdown("@agent @agents", true), /class="focus"/);
});
