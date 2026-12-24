/*
 * Published text -> browser renderer -> HTML
 * Exercise the npm versions served locally, with no browser or network.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { markdown } from "../browser/render.js";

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
  const html = markdown(String.raw`[$x$](#target) [mean](#concept) $\htmlClass{condition}{q=0}$`);
  assert.match(html, /<span class="target"><span class="katex">/);
  assert.match(html, /<span class="concept">mean<\/span>/);
  assert.match(html, /class="enclosing condition"/);
  assert.doesNotMatch(html, /<a /);
  const unsafe = markdown(
    String.raw`[x](#other) $\htmlClass{target other}{x}$ $\htmlStyle{display:none}{x}$`,
  );
  assert.doesNotMatch(unsafe, /<a |class="enclosing|style="display:none/);
  assert.match(markdown("`[x](#target)`"), /<code>\[x\]\(#target\)<\/code>/);
});
