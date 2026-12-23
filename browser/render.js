/*
 * Card Markdown -> markdown-it with KaTeX -> HTML for both views.
 * Allow web links, keep authored HTML inert and prevent image requests.
 */
import { katex } from "@mdit/plugin-katex";
import MarkdownIt from "markdown-it";

const md = new MarkdownIt({ html: false }).use(katex, {
  trust: false, throwOnError: false, maxSize: 20,
});
md.validateLink = url => /^https?:\/\//i.test(url);
md.renderer.rules.image = (tokens, index) => md.utils.escapeHtml(tokens[index].content);

/** Render one prompt, hint or answer with the shared card rules. */
export function markdown(text) {
  return md.render(text);
}
