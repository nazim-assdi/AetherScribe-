import katex from "katex";
import katexCss from "katex/dist/katex.min.css?inline";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const options = { throwOnError: false, strict: "ignore" as const, trust: false, output: "htmlAndMathml" as const };
const renderFormula = (source: string, displayMode: boolean) => {
  try { return katex.renderToString(source.trim(), { ...options, displayMode }); }
  catch { return '<code class="math-formula-fallback">' + esc(source) + '</code>'; }
};

const renderInline = (source: string) => {
  const pattern = /(\$[^$\n]+\$|\\\([^\n]+?\\\))/g;
  let result = "";
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    let plain = esc(source.slice(cursor, index));
    plain = plain.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    result += plain;
    const token = match[0];
    result += renderFormula(token.startsWith("$") ? token.slice(1, -1) : token.slice(2, -2), false);
    cursor = index + token.length;
  }
  result += esc(source.slice(cursor)).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  return result;
};

type SectionKind = "given" | "find" | "formula" | "calculation" | "final-answer" | "check";
const sectionKind = (name: string): SectionKind | null => {
  const s = name.toLowerCase();
  if (/final answer|চূড়ান্ত উত্তর|চূড়ান্ত উত্তর/.test(s)) return "final-answer";
  if (/\bcheck\b|যাচাই|পরীক্ষা/.test(s)) return "check";
  if (/\bgiven\b|প্রদত্ত|দেওয়া আছে|দেওয়া আছে/.test(s)) return "given";
  if (/\bfind\b|নির্ণয়|নির্ণয়|বের কর/.test(s)) return "find";
  if (/\bformula\b|\brule\b|সূত্র|নিয়ম|নিয়ম/.test(s)) return "formula";
  if (/substitution|calculation|প্রতিস্থাপন|গণনা|সমাধান/.test(s)) return "calculation";
  return null;
};

const equationLike = (s: string) => s.length >= 3 && s.length <= 150 && /[=≈≤≥≠]/.test(s) &&
  !/[,:;!?]/.test(s) && /^[A-Za-z0-9 \u0980-\u09FFπθαλβΔ√∑∫∞≤≥≠≈×÷·+\-*/^_={}()[\].%°]+$/u.test(s);

export const manuscriptMathStyles = katexCss +
  '.math-manuscript-content{font-family:Georgia,"Noto Serif Bengali",serif;color:#26364b;font-size:16px;line-height:1.95;overflow-wrap:anywhere}' +
  '.math-manuscript-content p{margin:0 0 1em;text-align:justify}' +
  '.math-manuscript-content strong{font-weight:750;color:#1d3049}' +
  '.math-manuscript-content h3{font-size:1.05em;line-height:1.45;font-weight:750;margin:1.2em 0 .5em;color:#243b53}' +
  '.math-manuscript-content h4{font-size:1em;font-weight:750;margin:1em 0 .45em;color:#334e68}' +
  '.math-manuscript-content ul,.math-manuscript-content ol{margin:.5em 0 1em;padding-left:1.6em}' +
  '.math-manuscript-content li{margin:.28em 0;padding-left:.2em}' +
  '.math-manuscript-content .math-equation-block{overflow-x:auto;text-align:center;margin:1em auto;padding:.8em .9em;background:#f8fafc;border:1px solid #e5edf3;border-radius:10px;color:#172b4d}' +
  '.math-manuscript-content .math-equation-block .katex-display{margin:.2em 0}' +
  '.math-manuscript-content .math-step-section{margin:1.1em 0;padding:1em 1.15em;border:1px solid #e1e8ef;border-left:4px solid #6b879d;border-radius:10px;background:#fbfcfe;break-inside:avoid;page-break-inside:avoid}' +
  '.math-manuscript-content .math-step-title{margin:0 0 .65em;font-size:.88em;font-family:Arial,sans-serif;font-weight:800;color:#29435d}' +
  '.math-manuscript-content .math-step-section--given{border-left-color:#64748b;background:#f8fafc}' +
  '.math-manuscript-content .math-step-section--find{border-left-color:#2563eb;background:#f7faff}' +
  '.math-manuscript-content .math-step-section--formula{border-left-color:#0f766e;background:#f5fbfa}' +
  '.math-manuscript-content .math-step-section--calculation{border-left-color:#6478a3;background:#f8f9fd}' +
  '.math-manuscript-content .math-step-section--final-answer{border:1px solid #9bc9bd;border-left:5px solid #0f766e;background:#effaf6;padding:1.15em 1.2em}' +
  '.math-manuscript-content .math-step-section--final-answer .math-step-title{color:#0f6658;font-size:.93em}' +
  '.math-manuscript-content .math-step-section--final-answer p{font-weight:650;color:#164e43}' +
  '.math-manuscript-content .math-step-section--check{border-left-color:#b7791f;background:#fffaf0}' +
  '.math-manuscript-content .math-step-section--check .math-step-title{color:#8a5a13}' +
  '.math-manuscript-content .math-step-section>:last-child{margin-bottom:0}' +
  '.math-manuscript-content .katex{font-size:1.04em}' +
  '@media(max-width:640px){.math-manuscript-content{font-size:15px}.math-manuscript-content .math-step-section{padding:.85em}.math-manuscript-content .math-equation-block{text-align:left}}' +
  '@media print{.math-manuscript-content .math-step-section,.math-manuscript-content .math-equation-block{break-inside:avoid;page-break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact}}';

export const manuscriptContentToHtml = (input: string): string => {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let sectionOpen = false;
  let paragraph: string[] = [];
  let listItems: string[] = [];
  let listType: "ul" | "ol" | null = null;
  const closeSection = () => { if (sectionOpen) { out.push("</section>"); sectionOpen = false; } };
  const flushParagraph = () => { if (paragraph.length) { out.push("<p>" + paragraph.map(renderInline).join("<br>") + "</p>"); paragraph = []; } };
  const flushList = () => { if (listItems.length && listType) out.push("<" + listType + ">" + listItems.join("") + "</" + listType + ">"); listItems = []; listType = null; };
  const flush = () => { flushParagraph(); flushList(); };

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) { flush(); continue; }

    const label = t.match(/^(?:[-*•]\s*)?\*\*(.+?)\*\*:?\s*(.*)$/);
    if (label) {
      const kind = sectionKind(label[1]);
      if (kind) {
        flush(); closeSection(); sectionOpen = true;
        out.push('<section class="math-step-section math-step-section--' + kind + '"><h3 class="math-step-title">' + renderInline(label[1]) + "</h3>");
        if (label[2]) out.push("<p>" + renderInline(label[2]) + "</p>");
        continue;
      }
    }

    if (t.startsWith("$$") || t.startsWith("\\[")) {
      flush();
      const endToken = t.startsWith("$$") ? "$$" : "\\]";
      const afterOpen = t.slice(2);
      const closeAt = afterOpen.indexOf(endToken);
      let expression = closeAt >= 0 ? afterOpen.slice(0, closeAt) : afterOpen;
      if (closeAt < 0) {
        const chunk = [expression];
        while (++i < lines.length) {
          const closeIndex = lines[i].indexOf(endToken);
          if (closeIndex >= 0) { chunk.push(lines[i].slice(0, closeIndex)); break; }
          chunk.push(lines[i]);
        }
        expression = chunk.join("\n");
      }
      out.push('<div class="math-equation-block">' + renderFormula(expression, true) + "</div>");
      continue;
    }

    if ((t.startsWith("$") && t.endsWith("$") && t.length > 2) || (t.startsWith("\\(") && t.endsWith("\\)") && t.length > 4)) {
      flush();
      out.push('<div class="math-equation-block">' + renderFormula(t.startsWith("$") ? t.slice(1, -1) : t.slice(2, -2), true) + "</div>");
      continue;
    }

    if (/^#{1,3}\s+/.test(t)) {
      flush(); closeSection();
      const level = Math.min(4, (t.match(/^#+/)?.[0].length ?? 2) + 1);
      out.push("<h" + level + ">" + renderInline(t.replace(/^#{1,3}\s+/, "")) + "</h" + level + ">");
      continue;
    }

    if (equationLike(t)) {
      flush();
      out.push('<div class="math-equation-block">' + renderFormula(t, true) + "</div>");
      continue;
    }

    const bullet = t.match(/^[-*•]\s+/);
    const numbered = t.match(/^\d+[.)]\s+/);
    if (bullet || numbered) {
      flushParagraph();
      const nextType = numbered ? "ol" : "ul";
      if (listType && listType !== nextType) flushList();
      listType = nextType;
      const item = t.replace(numbered ? /^\d+[.)]\s*/ : /^[-*•]\s*/, "");
      listItems.push("<li>" + renderInline(item) + "</li>");
      continue;
    }

    if (listItems.length) flushList();
    paragraph.push(t);
  }
  flush();
  closeSection();
  return '<div class="math-manuscript-content">' + out.join("") + "</div>";
};
