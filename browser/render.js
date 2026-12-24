/*
 * Card Markdown -> markdown-it with KaTeX -> HTML for both views.
 * Allow web links, keep authored HTML inert and prevent image requests.
 */
import { katex } from "@mdit/plugin-katex";
import MarkdownIt from "markdown-it";

const roles = ["target", "concept", "condition"];
const md = new MarkdownIt({ html: false }).use(katex, {
  trust: (context) => context.command === "\\htmlClass" && roles.includes(context.class),
  logger: (code) => (["htmlExtension", "newLineInDisplayMode"].includes(code) ? "ignore" : "warn"),
  throwOnError: false,
  maxSize: 20,
});
// Role fragments are spans, never navigation or arbitrary authored attributes.
md.validateLink = (url) =>
  (url.startsWith("#") && roles.includes(url.slice(1))) || /^https?:\/\//i.test(url);
md.renderer.rules.image = (tokens, index) => md.utils.escapeHtml(tokens[index].content);

md.core.ruler.after("inline", "card-roles", (state) => {
  for (const block of state.tokens) {
    let role;
    for (const token of block.children ?? []) {
      if (token.type === "link_open") {
        const href = token.attrGet("href");
        if (href.startsWith("#")) role = href.slice(1);
      }
      if (role && (token.type === "link_open" || token.type === "link_close")) {
        token.tag = "span";
        if (token.type === "link_open") token.attrs = [["class", role]];
        else role = undefined;
      }
    }
  }
});

/** Render one prompt, hint or answer with the shared card rules. */
export function markdown(text) {
  return md.render(text);
}
