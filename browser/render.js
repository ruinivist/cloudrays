/*
 * Card Markdown -> markdown-it with KaTeX -> HTML for both views.
 * Allow web links, keep authored HTML inert and prevent image requests.
 */
import { katex } from "@mdit/plugin-katex";
import MarkdownIt from "markdown-it";

const roles = ["target", "concept", "condition"];
const clozeClasses = ["cloze-blank", "cloze-fill"];
const BLANK_HTML = '<span class="cloze-blank" aria-label="blank">\u00a0</span>';
const BLANK_MATH = "\\htmlClass{cloze-blank}{\\phantom{xxx}}";
const CLOZE_SPAN = /⟦([^⟦⟧]*)⟧/g;

/** Build a Markdown+KaTeX renderer. Only the cloze renderer trusts cloze classes. */
function createRenderer(cloze) {
  const allowedClasses = cloze ? [...roles, ...clozeClasses] : roles;
  const md = new MarkdownIt({ html: false }).use(katex, {
    trust: (context) => context.command === "\\htmlClass" && allowedClasses.includes(context.class),
    logger: (code) =>
      ["htmlExtension", "newLineInDisplayMode"].includes(code) ? "ignore" : "warn",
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

  if (cloze) {
    // Swap math blanks before KaTeX runs so MathML and HTML stay in sync.
    md.core.ruler.after("card-roles", "cloze-math", (state) => {
      const replace = (content) =>
        content.replace(CLOZE_SPAN, (_, inner) => {
          if (!state.env.revealed) return BLANK_MATH;
          // KaTeX rejects \htmlClass spanning unescaped & alignment tabs (including after \\).
          return /(?:^|[^\\])(?:\\\\)*&/.test(inner) ? inner : `\\htmlClass{cloze-fill}{${inner}}`;
        });
      for (const block of state.tokens) {
        if (block.type === "math_block") block.content = replace(block.content);
        for (const token of block.children ?? []) {
          if (token.type === "math_inline") token.content = replace(token.content);
        }
      }
    });
  }

  return md;
}

const md = createRenderer(false);
const clozeMd = createRenderer(true);

/** Render one prompt, hint or answer with the shared card rules. */
export function markdown(text) {
  return md.render(text);
}

const BLOCK_TAGS = /(<\/?(?:p|ul|ol|li|pre|blockquote|h[1-6]|table|thead|tbody|tr|th|td)\b[^>]*>)/g;

/** Render a cloze body with styled blank pills or in-place highlighted answers. */
export function clozeMarkdown(text, revealed = false) {
  return clozeMd
    .render(text, { revealed })
    .replace(/(<[^>]*>)|⟦([^⟦⟧]*)⟧/g, (match, tag, inner) => {
      // Inside HTML tag attributes (e.g. link titles or fence classes), emit plain text only.
      if (tag) return tag.replace(CLOZE_SPAN, (_, attr) => (revealed ? attr : "___"));
      if (!revealed) return BLANK_HTML;
      return inner
        .split(BLOCK_TAGS)
        .map((part, i) =>
          i % 2 || !part.trim() ? part : `<span class="cloze-fill">${part}</span>`,
        )
        .join("");
    });
}
