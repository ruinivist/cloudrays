/*
 * Card Markdown -> markdown-it with KaTeX -> HTML for both views.
 * Allow web links, keep authored HTML inert and prevent image requests.
 */
import { katex } from "@mdit/plugin-katex";
import hljs from "highlight.js/lib/common";
import MarkdownIt from "markdown-it";

const roles = ["focus", "key", "scope", "warn"];
const AGENT_MENTION = /(?<![\p{L}\p{N}_])@agents?(?![\p{L}\p{N}_])/gu;
const clozeClasses = ["cloze-blank", "cloze-fill"];
const BLANK_MATH = "\\htmlClass{cloze-blank}{\\phantom{xxx}}";
const CLOZE_SPAN = /⟦([^⟦⟧]*)⟧/g;
const isShown = (revealed, id) =>
  revealed === true || (revealed instanceof Set && revealed.has(id));

/**
 * Highlight a fenced block with highlight.js (`lib/common`, 36 languages).
 * Inline code stays plain. For cloze cards, swap `⟦...⟧` with valid identifier
 * placeholders before highlighting so hidden text never leaks and surrounding
 * syntax still parses cleanly.
 */
function highlightBlock(code, lang, escapeHtml, maskCloze) {
  const language = lang?.trim().split(/\s+/)[0];
  if (!language || !hljs.getLanguage(language)) return "";
  if (!maskCloze) return hljs.highlight(code, { language }).value;

  // Lowercase without underscores so Markdown fences never split it as emphasis
  // and JS/TS never classify it as a PascalCase type name.
  let prefix = "crcloze";
  while (code.includes(prefix)) prefix += "x";
  const blanks = [];
  const masked = code.replace(CLOZE_SPAN, (_, inner) => {
    const id = `${prefix}${blanks.length}x`;
    blanks.push(inner);
    return id;
  });
  const highlighted = hljs.highlight(masked, { language }).value;
  let restored = 0;
  const output = highlighted.replace(new RegExp(`${prefix}(\\d+)x`, "g"), (_, i) => {
    restored++;
    return `⟦${escapeHtml(blanks[Number(i)])}⟧`;
  });
  // If a grammar splits a placeholder token (e.g. `0x⟦ff⟧` in C), fall back to
  // plain escaped code so no cloze blank can disappear or leak its placeholder.
  return restored === blanks.length ? output : "";
}

/**
 * Wrap standalone `@agent` and `@agents` tags in `.focus` spans inside plain
 * text tokens so notes can call out agent prompts using the existing blue role
 * color. Called only by the note renderer after `card-roles`; literal code,
 * math, URLs, word-adjacent strings (`foo@agent`, `@agentic`), and explicit
 * role spans are left untouched.
 */
function highlightAgentMentions(state) {
  for (const block of state.tokens) {
    if (!block.children) continue;
    let inRole = false;
    const nextChildren = [];
    for (const token of block.children) {
      if (token.type === "link_open" && token.tag === "span") inRole = true;
      if (!inRole && token.type === "text" && token.content.includes("@agent")) {
        let lastIndex = 0;
        for (const match of token.content.matchAll(AGENT_MENTION)) {
          if (match.index > lastIndex) {
            const before = new state.Token("text", "", 0);
            before.content = token.content.slice(lastIndex, match.index);
            nextChildren.push(before);
          }
          const open = new state.Token("agent_mention_open", "span", 1);
          open.attrs = [["class", "focus"]];
          const label = new state.Token("text", "", 0);
          label.content = match[0];
          const close = new state.Token("agent_mention_close", "span", -1);
          nextChildren.push(open, label, close);
          lastIndex = match.index + match[0].length;
        }
        if (lastIndex === 0) {
          nextChildren.push(token);
        } else if (lastIndex < token.content.length) {
          const after = new state.Token("text", "", 0);
          after.content = token.content.slice(lastIndex);
          nextChildren.push(after);
        }
      } else {
        nextChildren.push(token);
      }
      if (token.type === "link_close" && token.tag === "span") inRole = false;
    }
    block.children = nextChildren;
  }
}

/**
 * Build a Markdown+KaTeX renderer.
 * Only the cloze renderer trusts cloze classes and ids.
 * Only the note renderer highlights `@agent` and `@agents` tags.
 */
function createRenderer({ cloze = false, highlightAgents = false } = {}) {
  const allowedClasses = cloze ? [...roles, ...clozeClasses] : roles;
  const md = new MarkdownIt({
    html: false,
    highlight: (code, lang) => highlightBlock(code, lang, md.utils.escapeHtml, cloze),
  }).use(katex, {
    trust: (context) => {
      if (context.command === "\\htmlClass") return allowedClasses.includes(context.class);
      return (
        cloze &&
        context.command === "\\htmlData" &&
        Object.keys(context.attributes).length === 1 &&
        /^m\d+$/.test(context.attributes["data-cloze"] ?? "")
      );
    },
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

  if (highlightAgents) {
    md.core.ruler.after("card-roles", "agent-mentions", highlightAgentMentions);
  }

  if (cloze) {
    // Swap math blanks before KaTeX runs so MathML and HTML stay in sync.
    md.core.ruler.after("card-roles", "cloze-math", (state) => {
      let mathIndex = 0;
      const replace = (content) =>
        content.replace(CLOZE_SPAN, (_, inner) => {
          const id = `m${mathIndex++}`;
          // Wrap in braces so unbraced scripts ($x^⟦2⟧$, $x_⟦i⟧$) parse as a single atom.
          if (!isShown(state.env.revealed, id)) return `{\\htmlData{cloze=${id}}{${BLANK_MATH}}}`;
          // KaTeX rejects \htmlClass and \htmlData spanning unescaped & (including after \\).
          if (/(?:^|[^\\])(?:\\\\)*&/.test(inner)) return inner;
          return `{\\htmlData{cloze=${id}}{\\htmlClass{cloze-fill}{${inner}}}}`;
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

const md = createRenderer();
const clozeMd = createRenderer({ cloze: true });
const noteMd = createRenderer({ highlightAgents: true });

/** Render one prompt, hint or answer with the shared card rules. */
export function markdown(text) {
  return md.render(text);
}

/** Render a card note with shared card rules plus `.focus` `@agent`/`@agents` tags. */
export function noteMarkdown(text) {
  return noteMd.render(text);
}

/** Name a prompt in plain text for assistive technology, without giving away cloze answers. */
export function promptLabel(text) {
  return text.replace(CLOZE_SPAN, "blank");
}

const BLOCK_TAGS = /(<\/?(?:p|ul|ol|li|pre|blockquote|h[1-6]|table|thead|tbody|tr|th|td)\b[^>]*>)/g;

/** Render a cloze body with gapless blank lines or in-place underlined fills.
 *  Pass a `Set` of blank IDs to peek individual blanks while the card stays unrevealed. */
export function clozeMarkdown(text, revealed = false) {
  let proseIndex = 0;
  return clozeMd
    .render(text, { revealed })
    .replace(/(<[^>]*>)|⟦([^⟦⟧]*)⟧/g, (match, tag, inner) => {
      // Inside HTML tag attributes (e.g. link titles or fence classes), emit plain text only.
      if (tag) {
        return tag.replace(CLOZE_SPAN, (_, attr) => (revealed === true ? attr : "___"));
      }
      const id = `p${proseIndex++}`;
      const shown = isShown(revealed, id);
      return inner
        .split(BLOCK_TAGS)
        .map((part, i) => {
          // Keep structural block tags balanced in both hidden and revealed states.
          if (i % 2 || !part.trim()) return part;
          return shown
            ? `<span class="cloze-fill" data-cloze="${id}">${part}</span>`
            : `<span class="cloze-blank" data-cloze="${id}" aria-label="blank">\u00a0</span>`;
        })
        .join("");
    });
}
