export type ChapterContentBlock =
  | { type: "heading"; level: number; text: string; isReferences: boolean }
  | { type: "equation"; text: string }
  | { type: "bullet-list"; items: string[]; isReferences: boolean }
  | { type: "numbered-list"; items: string[]; isReferences: boolean }
  | { type: "callout"; text: string; isReferences: boolean }
  | { type: "quote"; text: string; isReferences: boolean }
  | { type: "paragraph"; text: string; isReferences: boolean };

const REFERENCE_HEADING = /^(references|bibliography|sources|further reading|তথ্যসূত্র|গ্রন্থপঞ্জি|সূত্রতালিকা|আরও পড়ুন)[:：]?$/i;
const BENGALI_AND_LATIN_SUPERSCRIPTS: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
  "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
};
const SUBSCRIPTS: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄",
  "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
  "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
};

function replaceLatexGroups(value: string, command: string, render: (a: string, b?: string) => string): string {
  const expression = new RegExp("\\\\\\s*" + command + "\\\\s*\\\\{([^{}]*)\\\\}(?:\\\\s*\\\\{([^{}]*)\\\\})?", "g");
  let previous = "";
  let current = value;
  while (current !== previous) {
    previous = current;
    current = current.replace(expression, (_match, first: string, second?: string) => render(first, second));
  }
  return current;
}

/** Convert common generated LaTeX into readable Unicode text that works in preview, PDF and Word. */
export function normalizeMathExpression(raw: string): string {
  let value = raw.trim()
    .replace(/^\\s*(?:\\$\\$|\\\\\[)/, "")
    .replace(/(?:\\$\\$|\\\\\])\\s*$/, "");

  value = value
    .replace(/\\\\begin\\\\{[^{}]*\\\\}|\\\\end\\\\{[^{}]*\\\\}/g, " ")
    .replace(/\\\\(?:displaystyle|textstyle|scriptstyle|left|right|limits|nolimits)\\\\b/g, "")
    .replace(/\\\\(?:,|;|:|!|quad|qquad|enspace|thinspace|medspace)\\\\b/g, " ")
    .replace(/\\\\(?:text|textrm|textnormal|mathrm|operatorname|mathbf|mathit|mathsf|mathtt)\\\\s*\\\\{([^{}]*)\\\\}/g, "$1");

  value = replaceLatexGroups(value, "(?:dfrac|tfrac|frac)", (numerator, denominator) =>
    denominator === undefined ? numerator : `${numerator.trim()}⁄${denominator.trim()}`);
  value = replaceLatexGroups(value, "sqrt", (inside) => `√(${inside.trim()})`);

  const commands: Record<string, string> = {
    times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓",
    leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠",
    approx: "≈", equiv: "≡", infinity: "∞", pi: "π",
    theta: "θ", alpha: "α", beta: "β", gamma: "γ",
    delta: "δ", lambda: "λ", mu: "μ", sigma: "σ",
    sum: "∑", prod: "∏", int: "∫", in: "∈",
    notin: "∉", to: "→", rightarrow: "→", leftarrow: "←",
    cdots: "⋯", ldots: "…", percent: "%",
  };
  value = value.replace(/\\\\([a-zA-Z]+)/g, (match, name: string) => commands[name] ?? match);
  value = value.replace(/\\\\([{}_%#$&])/g, "$1")
    .replace(/\\\\(?:\\\\|\\\\&)/g, " ")
    .replace(/\\\\\^\\\\{([^{}]+)\\\\}/g, (_match, digits: string) =>
      [...digits].map((character) => BENGALI_AND_LATIN_SUPERSCRIPTS[character] ?? character).join(""))
    .replace(/\\\\_\\\\{([^{}]+)\\\\}/g, (_match, digits: string) =>
      [...digits].map((character) => SUBSCRIPTS[character] ?? character).join(""))
    .replace(/[{}]/g, "")
    .replace(/\\\\[a-zA-Z]+/g, "")
    .replace(/&/g, " ")
    .replace(/\\s+/g, " ")
    .trim();

  return value;
}

/** Clean escaped Markdown artifacts and inline math without exposing TeX delimiters. */
export function normalizeChapterInlineText(raw: string): string {
  return raw
    .replace(/\\\\[ \\t]*\\r?\\n/g, " ")
    .replace(/\\\\\*/g, "")
    .replace(/\\\\_/g, "_")
    .replace(/\\\\#/g, "#")
    .replace(/\\\\\\\(([\\s\\S]+?)\\\\\\\)/g, (_match, expression: string) => normalizeMathExpression(expression))
    .replace(/\\$([^$\\n]+)\\$/g, (_match, expression: string) => normalizeMathExpression(expression))
    .replace(/:\\*\\*\\s+/g, ":* ");
}

function splitDisplayMath(lines: string[]): Array<{ kind: "text"; text: string } | { kind: "equation"; text: string }> {
  const chunks: Array<{ kind: "text"; text: string } | { kind: "equation"; text: string }> = [];
  let textLines: string[] = [];
  const flushText = () => {
    const text = textLines.join("\\n").trim();
    if (text) chunks.push({ kind: "text", text });
    textLines = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    const opener = line.startsWith("$$") ? "$$" : line.startsWith("\\\\[") ? "\\\\[" : null;
    if (!opener) {
      if (line) textLines.push(line);
      else flushText();
      continue;
    }

    flushText();
    const closer = opener === "$$" ? "$$" : "\\\\]";
    let expression = line.slice(opener.length);
    let closeIndex = expression.indexOf(closer);
    if (closeIndex < 0) {
      const collected = [expression];
      let closed = false;
      while (++index < lines.length) {
        const next = lines[index];
        closeIndex = next.indexOf(closer);
        if (closeIndex >= 0) {
          collected.push(next.slice(0, closeIndex));
          const trailing = next.slice(closeIndex + closer.length).trim();
          expression = collected.join(" ");
          if (trailing) textLines.push(trailing);
          closed = true;
          break;
        }
        collected.push(next);
      }
      if (!closed) expression = collected.join(" ");
    } else {
      const trailing = expression.slice(closeIndex + closer.length).trim();
      expression = expression.slice(0, closeIndex);
      if (trailing) textLines.push(trailing);
    }

    const cleaned = normalizeMathExpression(expression);
    if (cleaned) chunks.push({ kind: "equation", text: cleaned });
  }

  flushText();
  return chunks;
}

function parseTextChunk(text: string, isReferences: boolean): ChapterContentBlock[] {
  const lines = text.split("\\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return [];

  const headingMatch = lines[0].match(/^(#{1,6})\\s+(.+?)\\s*#*$/);
  const plainHeading = lines[0].replace(/^\\*\\*(.*)\\*\\*$/, "$1").trim();
  if (headingMatch || REFERENCE_HEADING.test(plainHeading)) {
    const headingText = normalizeChapterInlineText(headingMatch ? headingMatch[2] : plainHeading);
    const isReferenceHeading = REFERENCE_HEADING.test(headingText);
    const result: ChapterContentBlock[] = [{
      type: "heading",
      level: headingMatch ? headingMatch[1].length : 2,
      text: headingText,
      isReferences: isReferenceHeading,
    }];
    if (lines.length > 1) result.push(...parseTextChunk(lines.slice(1).join("\\n"), isReferenceHeading));
    return result;
  }

  if (lines.every((line) => /^[-*•]\\s+/.test(line))) {
    return [{
      type: "bullet-list",
      items: lines.map((line) => normalizeChapterInlineText(line.replace(/^[-*•]\\s+/, ""))),
      isReferences,
    }];
  }

  if (lines.every((line) => /^\\d+[.)]\\s+/.test(line))) {
    return [{
      type: "numbered-list",
      items: lines.map((line) => normalizeChapterInlineText(line.replace(/^\\d+[.)]\\s+/, ""))),
      isReferences,
    }];
  }

  const paragraph = normalizeChapterInlineText(lines.join("\\n"));
  if (/^(key idea|main idea|remember|মূল কথা|মনে রাখুন|মনে রাখবে|সারকথা)\\s*[:—-]/i.test(paragraph)) {
    return [{ type: "callout", text: paragraph, isReferences }];
  }
  if (paragraph.startsWith(">")) {
    return [{ type: "quote", text: paragraph.replace(/^>\\s?/, ""), isReferences }];
  }
  return [{ type: "paragraph", text: paragraph, isReferences }];
}

export function parseChapterContent(raw: string): ChapterContentBlock[] {
  const normalized = raw
    .replace(/\\r/g, "")
    .replace(/\\\\[ \\t]*\\n/g, "\\n")
    .replace(/\\\\\\\*/g, "")
    .trim();
  if (!normalized) return [];

  const chunks = splitDisplayMath(normalized.split("\\n"));
  const blocks: ChapterContentBlock[] = [];
  let inReferences = false;

  for (const chunk of chunks) {
    if (chunk.kind === "equation") {
      blocks.push({ type: "equation", text: chunk.text });
      continue;
    }
    const parsed = parseTextChunk(chunk.text, inReferences);
    for (const block of parsed) {
      if (block.type === "heading") inReferences = block.isReferences;
      blocks.push(block);
    }
  }
  return blocks;
}
