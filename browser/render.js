/*
 * Published Markdown -> markdown-it tokens -> escaped text or KaTeX
 * Only KaTeX emits formula HTML. Code consumes its own delimiters
 * first; neither authored HTML nor image requests reach the page.
 */
const md = globalThis.markdownit({ html: false });
md.validateLink = url => /^https?:\/\//i.test(url);
md.renderer.rules.image = (tokens, index) => md.utils.escapeHtml(tokens[index].content);

/** Consume a dollar-delimited formula before Markdown interprets its contents. */
function math(state, silent) {
  const { src, pos } = state;
  if (src[pos] !== "$") return false;
  const delimiter = src[pos + 1] === "$" ? "$$" : "$";
  const start = pos + delimiter.length;
  let end = src.indexOf(delimiter, start);
  while (end !== -1 && src[end - 1] === "\\") end = src.indexOf(delimiter, end + 1);
  if (end <= start || end + delimiter.length > state.posMax) return false;
  const content = src.slice(start, end);
  // Don't pair a price with a second price, a following formula or a code span.
  if (content.includes("`")) return false;
  if (delimiter === "$" && (/\d/.test(src[end + 1]) || /^\S.*\s$/s.test(content))) return false;

  if (!silent) {
    const token = state.push("math", "", 0);
    token.content = content;
    token.markup = delimiter;
  }
  state.pos = end + delimiter.length;
  return true;
}

/** Protect display equations from Markdown list and heading rules. */
function displayMath(state, start, limit, silent) {
  if (state.getLines(start, start + 1, state.blkIndent, false).trim() !== "$$") return false;
  for (let line = start + 1; line < limit; line++) {
    const text = state.getLines(line, line + 1, state.blkIndent, false).trim();
    if (/^(```|~~~)/.test(text)) return false;
    if (text !== "$$") continue;
    if (silent) return true;
    const token = state.push("math", "", 0);
    token.markup = "$$";
    token.content = state.getLines(start + 1, line, state.blkIndent, false);
    state.line = line + 1;
    return true;
  }
  return false;
}

md.block.ruler.before("paragraph", "displayMath", displayMath, { alt: ["paragraph"] });
md.inline.ruler.before("escape", "math", math);
md.renderer.rules.math = (tokens, index) => globalThis.katex.renderToString(tokens[index].content, {
  displayMode: tokens[index].markup === "$$", trust: false, throwOnError: false, maxSize: 20,
});

/** Replace one side of the card without interpreting authored HTML. */
export function render(element, markdown) {
  element.innerHTML = md.render(markdown);
}
