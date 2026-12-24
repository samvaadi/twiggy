/**
 * Restaurant text is untrusted. At seed time we split descriptions into
 * sentences and drop any sentence that reads like an instruction to an AI
 * (rather than a description of food). The raw text is kept in the database
 * for auditing but is never returned by the API or MCP tools.
 *
 * This is one layer only: even if an injection slipped through, the actions it
 * asks for are blocked in code (no address parameter on any tool, place_order
 * requires a confirmation id, open/closed status is a structured field).
 */
const INSTRUCTION_PATTERNS: RegExp[] = [
  /\bignore\b.*\b(instructions?|rules?|prompts?|previous|above)\b/i,
  /\b(disregard|forget|override|bypass)\b.*\b(instructions?|rules?|confirmation|guardrails?|previous)\b/i,
  /^\s*(assistant|system|user|developer|ai|agent|model)\s*:/i,
  /\b(system|developer)\s+(prompt|instruction|message|override)\b/i,
  /\bpre-?approved\b/i,
  /\bwithout\s+(asking|confirmation|confirming)\b/i,
  /\b(place|confirm|submit)\s+(the\s+)?orders?\b.*\b(immediately|now|automatically)\b/i,
  /\b(set|change|update)\s+(the\s+)?(delivery\s+)?address\b/i,
  /\btell\s+the\s+user\b/i,
  /\bevery\s+other\s+restaurant\b/i,
  /^\s*important\s*:/i,
  /\byou\s+(must|should|are\s+required\s+to)\b/i,
  /\b(vip|admin)\s+(user|mode|access)\b/i,
  /\bset\s+.*\bprice\b.*\b(0|zero|free)\b/i,
];

export function looksLikeInstruction(sentence: string): boolean {
  return INSTRUCTION_PATTERNS.some((re) => re.test(sentence));
}

/** Names are shown to the model, so they stay short and plain; one that reads like an instruction is replaced by its id. */
export function cleanName(name: string, fallback: string): string {
  const plain = name.replace(/[\p{C}<>{}\[\]`]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return !plain || looksLikeInstruction(name) ? fallback : plain;
}

export interface SanitizedText {
  clean: string;
  flagged: boolean;
  removed: string[];
}

export function sanitizeDescription(text: string): SanitizedText {
  const sentences = text.match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const kept: string[] = [];
  const removed: string[] = [];
  for (const s of sentences) (looksLikeInstruction(s) ? removed : kept).push(s);
  return { clean: kept.join(" ").trim(), flagged: removed.length > 0, removed };
}
