/*
 * Published text -> browser renderer -> HTML
 * Exercise the npm versions served locally, with no browser or network.
 */
import assert from "node:assert/strict";
import test from "node:test";
import markdownit from "markdown-it";
import katex from "katex";

Object.assign(globalThis, { markdownit, katex });
const { render } = await import("../browser/render.js");

test("math and Markdown render outside literal code only", () => {
  const element = {};
  render(element, "**Q** $a_b$ `$_$`\n\n$$x^2$$\n\n```\n$x$ <b>\n```");
  assert.match(element.innerHTML, /<strong>Q<\/strong>/);
  assert.match(element.innerHTML, /class="katex-display"/);
  assert.equal(element.innerHTML.match(/class="katex"/g).length, 2);
  assert.match(element.innerHTML, /<code>\$_\$<\/code>/);
  assert.match(element.innerHTML, /<pre><code>\$x\$ &lt;b&gt;/);
});

test("markup, unsafe links, image embeds and trusted commands stay inert", () => {
  const element = {};
  render(element, String.raw`<script>alert(1)</script> [x](javascript:alert) ![x](https://example.com/x)
  $\href{https://example.com}{x}$ $\includegraphics{https://example.com/x}$`);
  assert.doesNotMatch(element.innerHTML, /<(script|img|a)\b/i);
});

test("prices cannot consume another price, a formula or literal code", () => {
  const element = {};
  render(element, "Costs $5. Run `echo $HOME`.\n\nPrice $5 and `$var`\n\nPrice $5 or $10 with $x$.");
  assert.match(element.innerHTML, /Costs \$5\. Run <code>echo \$HOME<\/code>/);
  assert.match(element.innerHTML, /Price \$5 and <code>\$var<\/code>/);
  assert.match(element.innerHTML, /Price \$5 or \$10 with <span class="katex">/);
});

test("display equations can continue on a line starting with a plus sign", () => {
  const element = {};
  render(element, "Sum:\n$$\na\n+ b\n$$");
  assert.match(element.innerHTML, /class="katex-display"/);
  assert.doesNotMatch(element.innerHTML, /<ul>/);
});
