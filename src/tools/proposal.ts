/*
 * Model fields -> current note source -> verified question or correction.
 * Use original evidence for grading when a quote matches only after
 * normalization. A lookup from another turn cannot authorize a proposal.
 */
import type { JSONSchema7 } from "ai";
import type { noteTools } from "./notes.ts";

export type Proposal = { question: string; answer: string; source: number; quote: string };
export type Practice = Omit<Proposal, "source"> & { url: string; registration: string; request: string };

export const proposalSchema: JSONSchema7 = {
  type: "object", required: ["question", "answer", "source", "quote"], additionalProperties: false,
  properties: {
    question: { type: "string", minLength: 1, maxLength: 550 }, answer: { type: "string", minLength: 1, maxLength: 800 },
    source: { type: "integer", minimum: 1 }, quote: { type: "string", minLength: 1, maxLength: 400 },
  },
};

/** Compare words without Markdown, punctuation, case or whitespace differences. */
function words(text: string) {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Use the actual source for grading when the model paraphrases a passage. */
function evidence(passages: { text: string; registration: string }[], quote: string) {
  const tokens = words(quote);
  if (!tokens.length) return;
  const normalized = ` ${tokens.join(" ")} `;
  const terms = [...new Set(tokens)];

  for (const { text, registration } of passages) {
    if (` ${words(text).join(" ")} `.includes(normalized)) {
      return { quote: text.includes(quote) ? quote : text, registration };
    }

    // For longer quotes, tolerate one changed word in five within a single source line.
    if (terms.length < 5) continue;
    for (const line of text.split("\n")) {
      const present = new Set(words(line));
      if (terms.filter(term => present.has(term)).length >= terms.length * 0.8) return { quote: line, registration };
    }
  }
}

/** Accept only one new question supported by a passage retrieved this turn. */
export function verifyProposal(item: Proposal, notes: ReturnType<typeof noteTools>,
  prompt: string, previous?: Practice): Practice | string {
  const { question, answer, source, quote } = item ?? {};
  if (!item || Object.keys(item).length !== 4) return "Send only question, answer, source and quote.";
  if (typeof question !== "string" || !question.trim() || question.length > 550)
    return "Write a question of 1–550 characters.";
  if (typeof answer !== "string" || !answer.trim() || answer.length > 800)
    return "Supply a reference answer of 1–800 characters.";
  if (typeof quote !== "string" || !quote.trim() || quote.length > 400)
    return "Copy a supporting quote of 1–400 characters.";
  if (question.trim() === previous?.question) return "Ask a different question. This one repeats an earlier question.";

  const hit = [...notes.sources].find(([, entry]) => entry.id === source);
  if (!hit?.[1].passages.length) return "Use a numeric GitHub note source from this turn. Search notes if needed.";
  const [url, entry] = hit;
  const support = evidence(entry.passages, quote);
  if (!support) return "Quote not found in that source. Copy a short passage from it.";
  return { question: question.trim(), answer, ...support, url, request: prompt.slice(0, 4000) };
}
