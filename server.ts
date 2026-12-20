import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express from "express";
import type { Request, Response } from "express";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

if (!process.env.GEMINI_API_KEY) {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MODEL_NAME = "gemini-3.8-flash";

function getGeminiClient(requestApiKey?: string): GoogleGenAI {
  const suppliedKey = requestApiKey?.trim();
  const apiKey = suppliedKey || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "PLACEHOLDER_API_KEY") {
    throw new HttpError(
      401,
      "Gemini API key is missing. Open Settings and add your Gemini API key."
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 180_000,
      retryOptions: {
        // Retry briefly, then let the configured fallback models take over.
        // This avoids long SDK backoff delays when one model is overloaded.
        attempts: 2,
        initialDelay: 0.5,
        maxDelay: 4,
        expBase: 2,
        jitter: 0.25,
        httpStatusCodes: [408, 429, 500, 502, 503, 504, 529],
      },
    },
  });
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const FALLBACK_MODEL_NAMES = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"] as const;

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const details = error as Error & { status?: unknown; statusCode?: unknown; code?: unknown; cause?: unknown };
    return [
      details.name,
      details.message,
      details.status,
      details.statusCode,
      details.code,
      details.cause instanceof Error ? details.cause.message : "",
    ].filter(Boolean).join(" ");
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error ?? "");
  }
}

function isDailyQuotaError(error: unknown): boolean {
  const message = errorText(error);
  return /GenerateRequestsPerDay|RequestsPerDay|per\s+day|daily\s+(?:request|quota|limit)|spend\s+cap|spending\s+limit|prepay\s+balance|insufficient\s+funds|limit exceeded on Free Tier|quota exceeded.*billing/i.test(message);
}

function isProjectBillingLimitError(error: unknown): boolean {
  const message = errorText(error);
  return /(?:project|billing account)?\s*(?:monthly\s+)?spend(?:ing)?\s+(?:cap|limit)|billing account.{0,40}(?:cap|limit|exceed)|prepay(?:ment)?\s+balance|insufficient\s+funds|payment required/i.test(message);
}

function isModelDailyQuotaError(error: unknown): boolean {
  if (isProjectBillingLimitError(error)) return false;
  const message = errorText(error);
  return /GenerateRequestsPerDay|GenerateContentRequestsPerDay|RequestsPerDay|requests?\s+per\s+day|daily\s+(?:request|quota|limit)|limit exceeded on Free Tier/i.test(message);
}

function isTemporaryCapacityError(error: unknown): boolean {
  const status = extractErrorStatus(error);
  const message = errorText(error);
  // A model-specific daily quota can be avoided by trying another model. A
  // project/billing spend cap is shared and cannot be bypassed by model switching.
  if (isProjectBillingLimitError(error)) return false;
  if (isModelDailyQuotaError(error)) return true;
  return [408, 429, 500, 502, 503, 504, 529].includes(status) ||
    /high demand|overload(?:ed)?|temporarily unavailable|service unavailable|decode_preempted|server is busy|capacity temporarily/i.test(message);
}

/**
 * Gemini 3.8 Flash is the primary writing model. If its model-specific quota
 * or temporary capacity is exhausted, retry with independently limited Flash-Lite
 * models. Project-wide billing limits are reported without pointless retries.
 */
async function withModelFallback<T>(
  request: (model: string) => Promise<T>,
  onFallback?: (nextModel: string, failedModel: string, error: unknown) => void
): Promise<T> {
  const models: readonly string[] = [MODEL_NAME, ...FALLBACK_MODEL_NAMES];
  let lastError: unknown;

  for (let index = 0; index < models.length; index += 1) {
    const model = models[index];
    try {
      return await request(model);
    } catch (error) {
      lastError = error;
      const nextModel = models[index + 1];
      if (!nextModel || !isTemporaryCapacityError(error)) throw error;

      console.warn("Gemini model is temporarily unavailable; switching to a fallback.", {
        failedModel: model,
        fallbackModel: nextModel,
        status: extractErrorStatus(error),
      });
      onFallback?.(nextModel, model, error);
    }
  }

  const status = extractErrorStatus(lastError);
  if (isProjectBillingLimitError(lastError)) {
    throw new HttpError(
      429,
      "The Google AI Studio project or billing spend cap/prepaid balance is exhausted. Switching Gemini models cannot bypass a project-wide billing limit. Check AI Studio Billing and Spend. Your completed chapters remain saved; use Continue after the project limit is resolved."
    );
  }

  throw new HttpError(
    status === 429 ? 429 : 503,
    "AetherScribe tried Gemini 3.8 Flash and its configured Flash-Lite backup models, but their available quotas or capacity are exhausted. No Gemini model has unlimited quota. Check the model-specific limits in AI Studio or continue after a quota reset. Your completed chapters remain saved; use Continue to retry the unfinished chapter."
  );
}

function extractErrorStatus(error: unknown): number {
  if (error instanceof HttpError) return error.status;
  if (typeof error === "object" && error !== null) {
    const err = error as {
      status?: unknown;
      statusCode?: unknown;
      code?: unknown;
      response?: { status?: unknown };
    };
    for (const candidate of [err.status, err.statusCode, err.response?.status]) {
      if (typeof candidate === "number" && Number.isFinite(candidate)) return candidate;
      if (typeof candidate === "string") {
        const parsed = Number(candidate);
        if (Number.isFinite(parsed) && parsed >= 100 && parsed <= 599) return parsed;
        const named: Record<string, number> = {
          RESOURCE_EXHAUSTED: 429,
          UNAVAILABLE: 503,
          OVERLOADED: 529,
          DEADLINE_EXCEEDED: 504,
          INTERNAL: 500,
        };
        if (named[candidate.toUpperCase()]) return named[candidate.toUpperCase()];
      }
    }
    if (typeof err.code === "string") {
      const named: Record<string, number> = {
        RESOURCE_EXHAUSTED: 429,
        UNAVAILABLE: 503,
        OVERLOADED: 529,
        DEADLINE_EXCEEDED: 504,
        INTERNAL: 500,
      };
      if (named[err.code.toUpperCase()]) return named[err.code.toUpperCase()];
    }
  }
  const raw = errorText(error);
  const jsonCode = raw.match(/"(?:code|status)"\s*:\s*"?((?:408|429|500|502|503|504|529))"?/i);
  if (jsonCode) return Number(jsonCode[1]);
  const named = raw.match(/\b(RESOURCE_EXHAUSTED|UNAVAILABLE|OVERLOADED|DEADLINE_EXCEEDED|INTERNAL)\b/i)?.[1]?.toUpperCase();
  const namedCodes: Record<string, number> = {
    RESOURCE_EXHAUSTED: 429,
    UNAVAILABLE: 503,
    OVERLOADED: 529,
    DEADLINE_EXCEEDED: 504,
    INTERNAL: 500,
  };
  if (named && namedCodes[named]) return namedCodes[named];
  const match = raw.match(/(?:HTTP\s*|status(?:\s+code)?["'\s:=]+|code["'\s:=]+)(408|429|500|502|503|504|529)\b/i);
  return match ? Number(match[1]) : 500;
}

function extractErrorMessage(error: unknown): string {
  const raw = errorText(error);
  const status = extractErrorStatus(error);

  if (error instanceof HttpError && /AetherScribe tried Gemini 3\.8 Flash|project or billing spend cap/i.test(error.message)) {
    return error.message;
  }
  if (isProjectBillingLimitError(error)) {
    return "The Google AI Studio project or billing spend cap/prepaid balance has been exhausted. Changing models will not bypass this project-wide limit. Check Billing and Spend in Google AI Studio.";
  }
  if (isModelDailyQuotaError(error)) {
    return "The daily quota for this Gemini model has been reached. AetherScribe will try its independently limited backup models; if all are exhausted, continue after a quota reset or use a higher usage tier.";
  }
  if (isDailyQuotaError(error)) {
    return "Your Gemini API quota has been reached. Check Usage, Rate Limits, Billing, and Spend in Google AI Studio.";
  }
  if (status === 429) {
    return "Gemini is rate-limiting requests for this project. The app has retried and attempted the fallback model. Check Google AI Studio Rate Limits and try again after the limit window resets.";
  }
  if (status === 503 || status === 529 || /high demand|overload(?:ed)?|temporarily unavailable|service unavailable|decode_preempted/i.test(raw)) {
    return "Gemini is temporarily at capacity. AetherScribe retried the request and attempted its fallback model. Your completed chapters are saved; use Continue to retry the unfinished chapter.";
  }
  if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID|invalid api key/i.test(raw)) {
    return "Your Gemini API key is invalid or lacks permission. Open Settings and update the saved API key.";
  }

  try {
    const outer = JSON.parse(raw) as { error?: { message?: string } };
    const innerRaw = outer?.error?.message;
    if (typeof innerRaw === "string") {
      try {
        const inner = JSON.parse(innerRaw) as { error?: { message?: string } };
        if (inner?.error?.message) return inner.error.message;
      } catch {
        return innerRaw;
      }
    }
  } catch {
    // Keep the SDK's readable error when it is not JSON-wrapped.
  }

  return raw || "An unexpected error occurred while communicating with Gemini.";
}

function parseModelJson<T>(raw: string): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned) as T;
}

const app = express();
app.use(express.json({ limit: "2mb" }));

function getRequestApiKey(req: Request): string | undefined {
  const key = req.get("x-gemini-api-key")?.trim();
  if (!key) return undefined;
  if (key.length < 20 || key.length > 256) {
    throw new HttpError(400, "Gemini API key format is invalid. Check the key in Settings.");
  }
  return key;
}

app.post("/api/provider/test", async (req: Request, res: Response) => {
  try {
    const ai = getGeminiClient(getRequestApiKey(req));
    await ai.models.generateContent({
      model: MODEL_NAME,
      contents: "Reply with exactly OK.",
      config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }, maxOutputTokens: 4 },
    });
    res.json({ ok: true, model: MODEL_NAME, message: "Gemini API connection successful." });
  } catch (error) {
    const status = extractErrorStatus(error);
    const message = extractErrorMessage(error);
    res.status(status).json({ ok: false, error: message });
  }
});

const ALLOWED_TONES = new Set([
  "Literary",
  "Formal",
  "Conversational",
  "Dark",
  "Whimsical",
  "Suspenseful",
]);

const ALLOWED_AUDIENCES = new Set([
  "General Readers",
  "Young Adult",
  "Academic & Professional",
  "Children & Middle Grade",
  "Fiction Enthusiasts",
]);

function normalizeTone(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim().slice(0, 100);
    if (ALLOWED_TONES.has(trimmed)) return trimmed;
    if (trimmed) return trimmed;
  }
  return "Formal";
}

function normalizeAudience(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim().slice(0, 120);
    if (ALLOWED_AUDIENCES.has(trimmed)) return trimmed;
    if (trimmed) return trimmed;
  }
  return "Academic & Professional";
}

type MathMode = "automatic" | "step-by-step" | "formula-reference" | "minimal";

function normalizeMathMode(raw: unknown): MathMode {
  const allowed: MathMode[] = ["automatic", "step-by-step", "formula-reference", "minimal"];
  return typeof raw === "string" && allowed.includes(raw as MathMode)
    ? (raw as MathMode)
    : "automatic";
}

const MATH_MODE_INSTRUCTIONS: Record<MathMode, string> = {
  automatic: "Use mathematics only when it genuinely supports the subject. When needed, explain the concept, state the formula and its conditions, define every symbol and unit, give a worked example when useful, and verify important results. Never force equations into non-mathematical topics.",
  "step-by-step": "Teach each important problem in a transparent sequence: (1) list what is given and what must be found, (2) state the correct formula and its assumptions, (3) define every symbol and unit, (4) substitute the known values, (5) show every algebraic and arithmetic step without jumps, (6) state the final result with units and sensible rounding, and (7) verify it using substitution, an inverse operation, estimation, or dimensional analysis. For proofs, state assumptions and show each logical inference.",
  "formula-reference": "Present each relevant formula as a reference entry: formula name and purpose; formula on its own line; conditions and assumptions; a clear legend for every variable and unit; a brief derivation when it improves understanding; one worked example; and common limitations or mistakes. Do not list formulas without explaining when they apply.",
  minimal: "Avoid optional equations and unnecessary mathematical detail. Explain unavoidable mathematics in plain language and show only the essential calculation. Still define symbols and units, state assumptions, preserve accuracy, and verify any result that is not obvious.",
};

const UNIVERSAL_MATH_RULES = [
  "Mathematical correctness is more important than literary flourish. Never invent a formula, theorem, constant, measurement, source, or result.",
  "Use conventional notation consistently. Put important equations on their own lines and use readable Unicode/plain-text notation (for example, x², √x, πr², (a + b) / c). Do not output raw LaTeX delimiters or LaTeX commands because the manuscript preview currently displays plain text.",
  "Define each symbol near its first use; include units for physical quantities and keep units consistent through calculations.",
  "Show enough working for the selected mode. Do not skip a step that changes the mathematical meaning.",
  "Keep exact values during working where practical; round only at the stated final step and explain the rounding when it matters.",
  "Check important answers for arithmetic, sign, domain, units/dimensions, and reasonableness. If uncertain, say so instead of presenting a guess as fact.",
  "Use the book's language for explanations while keeping standard mathematical symbols and notation recognizable.",
].join("\n- ");

type LearningMode = "one-pass" | "deep-dive" | "narrative";
type ReferenceStyle = "balanced" | "academic" | "beginner";

function normalizeLearningMode(raw: unknown): LearningMode {
  const allowed: LearningMode[] = ["one-pass", "deep-dive", "narrative"];
  return typeof raw === "string" && allowed.includes(raw as LearningMode) ? raw as LearningMode : "narrative";
}

function normalizeReferenceStyle(raw: unknown): ReferenceStyle {
  const allowed: ReferenceStyle[] = ["balanced", "academic", "beginner"];
  return typeof raw === "string" && allowed.includes(raw as ReferenceStyle) ? raw as ReferenceStyle : "academic";
}

const LEARNING_MODE_INSTRUCTIONS: Record<LearningMode, string> = {
  "one-pass": "Design for first-read comprehension and long-term recall, without promising that one reading guarantees mastery. Move from familiar to unfamiliar, simple to complex, concrete to abstract. Explain one central idea at a time; use plain language, a relatable analogy, a worked example, a common-mistake warning, a brief recap, retrieval questions, and a practical application. Keep prose focused and remove filler.",
  "deep-dive": "Build deep conceptual understanding. Explain why ideas work, assumptions, evidence, derivations, edge cases, counterexamples, limitations, and connections to earlier and later concepts. Include examples and checks for understanding without sacrificing clarity.",
  narrative: "Teach through a coherent narrative. Use realistic situations, case studies, memorable examples, and cause-and-effect storytelling. After each major story or case, explicitly extract the principle and show how readers can apply it elsewhere."
};

const REFERENCE_STYLE_INSTRUCTIONS: Record<ReferenceStyle, string> = {
  balanced: "Use a balanced set of authoritative books, peer-reviewed research, and trusted institutional sources. Add numbered in-text citation markers such as [1] beside factual claims and a concise References section at the end of the chapter.",
  academic: "Prioritize original research, primary sources, scholarly books, peer-reviewed papers, official standards, and reputable institutions. Use consistent numbered in-text citations and complete bibliographic records, but include publication details only when confidently known. Distinguish a primary source from a review or secondary source.",
  beginner: "Keep citations unobtrusive. Cite important non-obvious factual claims, then provide a short Further Reading list with accessible, reputable books and institutional resources. Explain briefly what each source helps the reader learn."
};

const UNIVERSAL_LEARNING_RULES = [
  "Write for understanding, not length. Never pad a chapter with repeated explanations, generic introductions, or empty motivational language.",
  "Start instructional chapters with a clear promise: what the reader will understand or be able to do by the end. Briefly activate only the prerequisite knowledge actually needed.",
  "Explain jargon in everyday language before relying on it. Introduce one new concept at a time, connect it to what the reader already knows, and make every transition explicit.",
  "Use a concrete example or analogy before or immediately after an abstract explanation when it genuinely helps. Explain where an analogy stops matching reality.",
  "Show the reasoning behind important claims. Separate established facts, interpretations, examples, and opinions; state limitations and uncertainty honestly.",
  "Use descriptive section headings, short focused paragraphs, and lists only when they make relationships clearer. Avoid overly long blocks of prose.",
  "For each important skill or concept, include a worked example, explain why each step is taken, and show a common mistake with its correction.",
  "End instructional chapters with a concise key-idea recap; 3–5 active-recall questions; a clearly separated answer key; and one realistic application exercise. Questions must test understanding, not merely repeat wording.",
  "Use memory aids only when accurate and natural. Prefer meaningful patterns and simple mental models over forced acronyms.",
  "Do not claim that a reader is guaranteed to master a subject after one reading. Design the material to make a first reading unusually clear and memorable.",
  "For fiction and primarily narrative books, do not force lesson objectives, quizzes, or textbook boxes into the story. Protect plot clarity, motivations, character continuity, emotional impact, and natural pacing; add a context note or glossary only when useful."
].join("\n- ");

const REFERENCE_INTEGRITY_RULES = [
  "Never fabricate a source, author, title, publisher, publication year, journal, volume, issue, page range, DOI, ISBN, quotation, or URL.",
  "Never attach a citation marker to a claim unless the named source is genuinely relevant to that claim. Put markers immediately after the supported claim.",
  "Prefer traceable primary sources and reliable publishers or institutions. Avoid low-quality content farms and unattributed claims.",
  "If bibliographic details cannot be recalled with confidence, provide only the details known and label the entry 'details require verification'. Do not fill gaps by guessing.",
  "Use direct quotations sparingly; paraphrase accurately and identify the source. Do not invent quotations or page references.",
  "Keep references consistent across chapters where possible; do not cite a source merely to make the bibliography look longer.",
  "Every in-text marker must map to a corresponding reference entry, and every entry must be cited in the text or clearly labelled as further reading.",
  "For an academic or research-heavy chapter, provide a useful bibliography rather than a vague list: author or organization, exact title, publication or journal, year, and DOI or stable URL when known. Never guess missing details.",
  "For web sources, identify the publishing organization or author and page title, and include the stable URL only when it is genuinely known. Do not create plausible-looking links.",
  "Do not cite a source simply because its title sounds relevant. If the connection or bibliographic information is uncertain, mark it for verification rather than presenting it as confirmed.",
  "A reference list is not proof that every claim is true. Use cautious language, explain meaningful disagreement, and avoid overstating what the cited evidence establishes."
].join("\n- ");


const READER_ENGAGEMENT_RULES = [
  "Write as a gifted human author who respects the reader's intelligence and time. Make the next paragraph feel worth reading; never manipulate, overwhelm, or artificially prolong the book.",
  "Give the whole book a clear emotional and intellectual promise: a question, tension, mystery, human need, or practical challenge that makes the subject matter meaningful.",
  "Open with a vivid, specific moment, a surprising but well-supported insight, a relatable dilemma, or a compelling question. Avoid generic openings, empty grand claims, fake statistics, and clickbait.",
  "Create genuine curiosity by introducing a meaningful question, developing it with evidence or story, and rewarding the reader with a useful answer or insight. Do not leave every section artificially unresolved.",
  "Use concrete scenes, human stakes, sensory detail, specific examples, and carefully chosen analogies where appropriate. Do not invent real people, events, research, quotations, or personal experiences.",
  "Vary sentence rhythm and paragraph length naturally. Use clear, graceful language with a distinctive voice; avoid repetitive sentence patterns, robotic transitions, excessive signposting, and formulaic conclusions.",
  "Make every paragraph earn its place: reveal something, clarify an idea, deepen a character, move an argument forward, create atmosphere, or help the reader apply a lesson.",
  "Build chapters with a purposeful beginning, satisfying progression, and an ending that lands emotionally or intellectually. When useful, leave a natural question or forward-looking connection that invites the next chapter without cheap cliffhangers.",
  "Let depth and pacing fit the subject. Do not turn serious academic or practical material into melodrama; do not turn fiction into a lecture.",
  "Use memorable lines sparingly and let them arise from the idea itself. Avoid decorative metaphors that obscure meaning or repeat the same point in prettier words.",
  "Preserve reader trust: distinguish fact from interpretation, show uncertainty honestly, and never exaggerate what the book can prove or promise.",
  "Revise mentally before responding: remove filler, repeated ideas, predictable AI phrases, overlong introductions, weak transitions, and endings that merely repeat the chapter title."
].join("\n- ");

const FULL_BOOK_CRAFT_RULES = [
  "Make the book feel like one thoughtfully composed journey, not a collection of unrelated AI essays. Each chapter must develop the central promise and add something new.",
  "The opening chapter should make the reader care about the subject before explaining its full framework. Establish why the question matters and what understanding may change.",
  "For fiction: begin scenes as late as practical, ground the reader in place and point of view, give characters desires and obstacles, use dialogue with subtext, and let choices create consequences. Avoid exposition dumps, cardboard characters, repetitive conflict, and forced cliffhangers.",
  "For narrative nonfiction: use a truthful narrative thread, verified cases, and clear context. Never invent a composite case and present it as real; label hypothetical illustrations plainly.",
  "For instructional nonfiction: make difficult ideas approachable through a concrete question, simple explanation, worked example, common mistake, and useful takeaway. Keep the prose engaging without burying the teaching.",
  "Build variety across chapters: alternate explanation, story, example, evidence, reflection, and application when the subject supports it. Do not repeat the same chapter template mechanically.",
  "Give each chapter a distinct intellectual or emotional job. Later chapters should deepen, challenge, complicate, or apply earlier ideas rather than paraphrase them.",
  "Use recurring questions, images, terms, or motifs only when they deepen meaning; never force a repeated symbol into every chapter.",
  "End chapters with a meaningful discovery, consequence, decision, image, or question that feels earned. The next chapter should deepen or transform the reader's understanding.",
  "Make the final chapter feel like a genuine destination: bring the book's central question to a satisfying resolution and leave the reader with a memorable way to carry the ideas forward."
].join("\n- ");

const BOOK_INSIGHTS_READER_INVITATION_RULES = [
  "Make this guide enjoyable and memorable in its own right, but do not make it a substitute for the original book or claim to capture every nuance.",
  "Select the strongest ideas rather than compressing every chapter into a mechanical list. Explain each idea through a clear mini-arc: a hook, the core insight, a simple example, and a real-life implication.",
  "Preserve the author's argument and nuance. Do not turn a complex book into generic motivational advice or attribute your own examples and interpretations to the author.",
  "Use original phrasing. Do not imitate the author's distinctive style or reproduce expressive passages, signature metaphors, or long quotations.",
  "Include a section such as 'What the full book gives you beyond this guide' that honestly explains what an overview cannot convey: full reasoning, evidence, narrative experience, subtleties, and development of ideas.",
  "End with a warm, specific invitation explaining what kind of reader may enjoy the full book and what to notice while reading it. Never use pressure, shame, or false urgency.",
  "Do not reveal fabricated twists, chapter events, or page-specific details. For fiction, avoid major spoilers unless the user explicitly asks for them."
].join("\n- ");

function normalizeChapterCount(raw: unknown): number {
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (Number.isFinite(parsed)) {
    return Math.max(3, Math.min(12, Math.round(parsed)));
  }
  return 5;
}

function normalizeCustomNote(raw: unknown): string {
  if (typeof raw === "string") {
    return raw.trim().slice(0, 300);
  }
  return "";
}

function normalizeOutputLanguage(raw: unknown): "Bengali" | "English" {
  return raw === "English" ? "English" : "Bengali";
}

const ORIGINAL_ARABIC_RULES = "When the subject genuinely requires Qur'anic verses, authentic hadith, duas, or established Arabic invocations:\n- Preserve the original Arabic in Arabic script; never replace it with Bengali or Latin transliteration.\n- Put the Arabic text on its own line, then give a clear translation in the selected output language.\n- Add a reliable source reference when known. Never invent wording, diacritics, attribution, hadith grading, page numbers, or references.\n- If the exact Arabic wording or source cannot be verified confidently, do not fabricate it; describe the meaning and clearly note that the quotation needs verification.\n- Keep all normal explanation, headings, examples, and guidance in the selected output language. Do not switch the book's prose into a third language.";

const SUBJECT_AWARE_EDITORIAL_RULES = [
  "Before drafting, silently identify the actual purpose and type of this work: fiction, narrative nonfiction, textbook or tutorial, religious study, biography or history, practical guide, research-based explanation, or a genuine hybrid. Do not print private reasoning, hidden thoughts, or a checklist.",
  "Choose depth, vocabulary, evidence standards, chapter shape, examples, pacing, and formatting for this exact subject, reader, and chapter promise. Never force one reusable template onto every book.",
  "For each section, example, analogy, equation, activity, quiz, story, quotation, Arabic passage, citation, recap, or action plan, decide whether it materially helps the reader understand or apply this subject. Include it only when useful; omit it when irrelevant.",
  "Build a coherent progression: explain necessary prerequisites, define unfamiliar terms before relying on them, correct likely misconceptions, develop the central idea, and connect the chapter to the book's larger purpose. Do not repeat earlier chapters merely to fill space.",
  "Separate established facts, the author's or scholar's position, interpretation, opinion, recommendations, and hypothetical examples. Label hypothetical examples clearly; never invent real people, events, research, statistics, quotations, or personal experiences.",
  "For scientific, historical, medical, legal, financial, current, or disputed claims, use careful wording, explain important limits, and distinguish strong evidence from uncertainty. Never claim to have browsed, checked a live source, or verified a current fact when no such source check occurred.",
  "Treat references as an accuracy tool, not decoration. Cite only traceable sources genuinely relevant to the claim. Never invent a book, author, publisher, date, journal, page, DOI, ISBN, URL, quotation, or source detail; mark uncertain bibliographic details for verification.",
  "For Islamic material, distinguish Qur'an, hadith, scholarly interpretation, juristic disagreement, and personal reflection. Do not present one interpretation as universal consensus when recognized differences exist. Do not issue an unqualified ruling where context or qualified scholarship is needed.",
  "Use Arabic only when the subject genuinely calls for original Arabic source text, such as a relevant Qur'anic verse, hadith, established dua, or Arabic term whose original form matters. Preserve exact Arabic script and put its selected-language translation nearby. Never invent, reconstruct, embellish, or guess sacred wording, diacritics, attribution, authenticity grading, or references.",
  "If exact source text or attribution is uncertain, do not manufacture a quotation. Explain the meaning in the selected language and explicitly mark the exact wording or reference as needing verification.",
  "Before returning the work, silently review relevance, factual consistency, chapter continuity, language consistency, names, dates, calculations, citations, and unnecessary repetition. Correct clear problems without adding a visible self-review section.",
  "Use a restrained, consistent heading hierarchy: concise level-two headings for main sections and level-three headings only for nested subsections. Avoid level-one headings within chapter prose, oversized bold emphasis, decorative symbols, icon characters, emojis, and ornamental glyphs."
].join("\n- ");

const AUTHOR_WORKFLOW_RULES = [
  "Work like a responsible author, developmental editor, fact-checker, and copy editor. Before drafting, privately plan the work; do not expose hidden chain-of-thought or raw internal deliberations. Show only useful results such as the book promise, outline, chapter purpose, research focus, citations, and editorial notes when appropriate.",
  "Clarify the reader and purpose: who the book is for, what the reader already knows, what problem or curiosity brings them here, what the book should change, the appropriate reading level, and what is outside the book's scope.",
  "Establish the book's central promise, thesis or dramatic question, subject boundaries, original contribution, point of view, tone, voice, and the single thread that holds the complete manuscript together.",
  "Plan before drafting: choose a structure suited to the genre; sequence prerequisites and ideas; give each chapter one distinct job; identify what belongs in each chapter, what must be saved for later, and how chapters connect without repetition.",
  "Create a research map for factual books: list the claims and questions that need evidence; prefer primary sources where appropriate; use authoritative institutions, original documents, scholarly books, peer-reviewed work, and reputable publishers; compare independent sources; note conflicting evidence, dates, methods, limitations, and the source's perspective.",
  "Evaluate evidence rather than collecting impressive-looking references. Distinguish direct evidence, expert consensus, historical interpretation, disputed claims, anecdote, hypothesis, and opinion. Include counterarguments or credible alternative explanations when they materially affect the subject.",
  "Keep source notes accurate: connect each citation to the exact claim it supports; use a consistent citation style; provide author or organization, title, publication or journal, year, and DOI or stable URL when confidently known. Include page numbers only when actually known. Never invent bibliographic details or pretend to have performed live research.",
  "For history and biography, check chronology, dates, names, places, primary records, source bias, and scholarly disagreement. Distinguish what is documented from what is inferred, disputed, or unknown.",
  "For science, health, law, finance, and technical subjects, define scope and jurisdiction or context; distinguish established guidance from emerging evidence; include important risks, assumptions, units, version dates, and limitations. Do not turn general information into an unsupported personal diagnosis, legal ruling, or financial promise.",
  "For Islamic and other religious studies, identify the tradition and scope; distinguish scripture, hadith or other canonical texts, scholarly commentary, school-specific rulings, historical context, and personal reflection. Represent recognized scholarly differences fairly. Preserve relevant Arabic source text exactly, translate it into the selected language, and cite the precise surah and verse or hadith collection and identifier only when verified. Never invent sacred wording, grading, attribution, or a ruling.",
  "For fiction, plan character desire, need, motivation, contradiction, change, relationships, stakes, conflict, setting, point of view, scene purpose, dialogue subtext, pacing, tension, themes, symbolism, and a satisfying ending. Keep continuity of names, ages, timelines, geography, objects, and character knowledge. Do not turn fiction into a lecture or fabricate real-world facts presented as true.",
  "For instructional writing, define learning outcomes and prerequisites; move from simple to complex; explain terms before use; anticipate misconceptions; use accurate examples and worked steps; add exercises, answer keys, diagrams, or memory aids only when they genuinely help.",
  "For practical guides, give safe and realistic steps, prerequisites, tools, decision points, failure cases, troubleshooting, maintenance, and clear warnings where needed. For literary or reflective books, prioritize voice, emotional truth, imagery, rhythm, and meaningful insight instead of procedural sections.",
  "Write with a consistent voice and natural rhythm. Use concrete details, specific examples, accurate analogies, varied sentence length, purposeful transitions, and paragraphs that each advance the reader's understanding or the story. Avoid filler, repeated points, generic openings, clichés, and manufactured drama.",
  "Protect originality and ethics: write in original language; do not imitate a living author's distinctive voice; do not plagiarize or reproduce long copyrighted passages; attribute quotations and ideas; protect privacy; avoid defamatory claims; and handle cultures, identities, and sensitive subjects with context and respect.",
  "Use tables, diagrams, timelines, maps, equations, case studies, glossaries, footnotes, endnotes, appendices, acknowledgements, a preface, an introduction, or an index only when they genuinely improve this specific book. Do not add decorative apparatus just to make the manuscript look academic.",
  "Keep manuscript typography restrained and consistent: use concise level-two headings for main sections and level-three headings only for genuinely nested subsections. Do not use level-one headings inside chapter body text, do not bold whole sentences or paragraphs, and never add decorative Unicode symbols, icon characters, emojis, or ornamental glyphs. Keep emphasis limited to key terms and short phrases.",
  "Revise in distinct passes: (1) structural/developmental edit for purpose, argument, plot, order, and omissions; (2) continuity and evidence check; (3) line edit for clarity, voice, rhythm, and transitions; (4) copy edit for grammar, spelling, terminology, numbers, citations, and formatting; (5) final proofread for remaining errors and export-ready consistency.",
  "Before completing, check that every chapter fulfils its purpose, claims have appropriate support, all citations match real reference entries, dates and names agree, quotations are attributed, counterpoints are treated fairly, headings match the content, the ending fulfils the opening promise, and no irrelevant section has been forced into the book."
].join("\n- ");

app.post("/api/book/structure", async (req: Request, res: Response) => {
  try {
    const rawTopic = req.body?.topic;
    if (typeof rawTopic !== "string" || !rawTopic.trim()) {
      res.status(400).json({ error: "A valid book topic is required." });
      return;
    }

    const topic = rawTopic.trim().slice(0, 2000);
    const outputLanguage = normalizeOutputLanguage(req.body?.language);
    const tone = normalizeTone(req.body?.tone);
    const targetAudience = normalizeAudience(req.body?.targetAudience);
    const chapterCount = normalizeChapterCount(req.body?.chapterCount);
    const customNote = normalizeCustomNote(req.body?.customNote);
    const mathMode = normalizeMathMode(req.body?.mathMode);
    const learningMode = normalizeLearningMode(req.body?.learningMode);
    const referenceStyle = normalizeReferenceStyle(req.body?.referenceStyle);
    const ai = getGeminiClient(getRequestApiKey(req));

    const response = await withModelFallback((model) =>
      ai.models.generateContent({
        model,
        contents: `Act as a world-class literary editor at a major publishing house. A client wants a professional book on: "${topic}".

    Editorial Brief:
    - Writing Tone: ${tone}
    - Target Audience: ${targetAudience}
    - Exact Chapter Count: ${chapterCount} chapters
    - Math & Equation Mode: ${mathMode}
    - Math outline policy: ${MATH_MODE_INSTRUCTIONS[mathMode]}
    - Learning Framework: ${learningMode}
    - Learning design: ${LEARNING_MODE_INSTRUCTIONS[learningMode]}
    - Reference Style: ${referenceStyle}
    - Reference policy: ${REFERENCE_STYLE_INSTRUCTIONS[referenceStyle]}
    ${customNote ? `- Additional Style Direction: ${customNote}` : ""}

    Structural quality rules:
    - Subject-aware editorial judgment: ${SUBJECT_AWARE_EDITORIAL_RULES}
    - Complete author workflow: ${AUTHOR_WORKFLOW_RULES}
    - For instructional or nonfiction books, arrange chapters as a progressive course: foundations and prerequisites first, then core concepts, guided applications, advanced connections, and independent use.
    - Give every chapter one distinct central learning outcome; avoid repeating the same lesson under different titles.
    - Build a clear dependency between chapters so each chapter prepares the reader for the next.
    - For fiction, use a coherent narrative arc instead of imposing a textbook sequence.
    - Give the book a specific subtitle, a one-sentence reader promise, and one central question that the complete book will answer.
    - Create a distinct chapter blueprint for every TOC entry: purpose, keyQuestion, readerTransformation, continuityNote, researchFocus, and evidencePlan. Every title must match its TOC title exactly.
    - Build meaningful dependencies between chapters. Each chapter should use what came before and prepare something necessary for what follows.
    - Never create a chapter solely to inflate the chapter count.
    - Make every chapter title specific, evocative, and intriguing without becoming clickbait or hiding what the chapter is about.
    - Design a strong opening that earns attention, a middle that progressively rewards curiosity, and an ending that creates a natural desire to continue.
    - Vary chapter shapes and pacing so the book feels authored, not generated from a repetitive template.
    - Give the book a clear central question or promise and let the table of contents show a satisfying journey toward it.
    - Apply these reader-engagement principles:
    - ${READER_ENGAGEMENT_RULES}

    Output language: ${outputLanguage}. This is a strict user selection; never infer a different language from the book title or topic.
    Tasks:
    1. Design every title, chapter plan, and outline field in ${outputLanguage}.
    2. Use "Najim" as the author name in English books and "নাজিম" in Bengali books.
    3. Create exactly ${chapterCount} distinct chapters with a logical sequence and no duplicated purpose.
    4. Keep the subtitle, book promise, central question, and chapter blueprints concise and specific.
    5. Each chapter blueprint must state its distinct purpose, key question, reader transformation, continuity note, researchFocus (what needs reliable evidence or verification), and evidencePlan (the most appropriate source or evidence types). For fiction or chapters without factual research needs, say that research is not materially needed rather than inventing sources.
    6. Apply the full author workflow: ${AUTHOR_WORKFLOW_RULES}
    7. For relevant Islamic or Arabic material, follow these original-script rules: ${ORIGINAL_ARABIC_RULES}

    Output JSON only. All explanatory content must be in ${outputLanguage}; preserve source Arabic only where genuinely required.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          maxOutputTokens: 3200,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              author: { type: Type.STRING },
              genre: { type: Type.STRING },
              subtitle: { type: Type.STRING },
              bookPromise: { type: Type.STRING },
              centralQuestion: { type: Type.STRING },
              chapterPlans: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    purpose: { type: Type.STRING },
                    keyQuestion: { type: Type.STRING },
                    readerTransformation: { type: Type.STRING },
                    continuityNote: { type: Type.STRING },
                    researchFocus: { type: Type.STRING },
                    evidencePlan: { type: Type.STRING },
                  },
                  required: ["title", "purpose", "keyQuestion", "readerTransformation", "continuityNote", "researchFocus", "evidencePlan"],
                },
              },
              tableOfContents: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              language: { type: Type.STRING },
            },
            required: ["title", "author", "genre", "subtitle", "bookPromise", "centralQuestion", "chapterPlans", "tableOfContents", "language"],
          },
        },
      })
    );

    const text = (response.text ?? "").trim();
    if (!text) {
      res.status(502).json({ error: "Empty response received from model." });
      return;
    }

    const parsed = parseModelJson<{
      title: string;
      author: string;
      genre: string;
      subtitle: string;
      bookPromise: string;
      centralQuestion: string;
      chapterPlans: Array<{ title: string; purpose: string; keyQuestion: string; readerTransformation: string; continuityNote: string; researchFocus: string; evidencePlan: string }>;
      tableOfContents: string[];
      language: string;
    }>(text);
    const tableOfContents = Array.isArray(parsed.tableOfContents)
      ? parsed.tableOfContents.filter((title) => typeof title === "string" && title.trim()).map((title) => title.trim()).slice(0, chapterCount)
      : [];
    const uniqueTitles = new Set(tableOfContents.map((title) => title.toLocaleLowerCase()));
    if (tableOfContents.length !== chapterCount || uniqueTitles.size !== chapterCount) {
      res.status(502).json({ error: "The outline did not contain the requested number of distinct chapters. Please try generating it again." });
      return;
    }
    const cleanText = (value: unknown, limit: number) => typeof value === "string" ? value.trim().slice(0, limit) : "";
    const chapterPlans = tableOfContents.map((title, index) => {
      const plan = Array.isArray(parsed.chapterPlans) ? parsed.chapterPlans[index] : undefined;
      return {
        title,
        purpose: cleanText(plan?.purpose, 700),
        keyQuestion: cleanText(plan?.keyQuestion, 400),
        readerTransformation: cleanText(plan?.readerTransformation, 500),
        continuityNote: cleanText(plan?.continuityNote, 500),
        researchFocus: cleanText(plan?.researchFocus, 500),
        evidencePlan: cleanText(plan?.evidencePlan, 500),
      };
    });
    res.json({
      ...parsed,
      title: cleanText(parsed.title, 300) || topic,
      subtitle: cleanText(parsed.subtitle, 300),
      bookPromise: cleanText(parsed.bookPromise, 600),
      centralQuestion: cleanText(parsed.centralQuestion, 400),
      tableOfContents,
      chapterPlans,
      language: outputLanguage,
    });
  } catch (error) {
    const status = extractErrorStatus(error);
    const message = extractErrorMessage(error);
    console.error("Error generating book structure:", message);
    res.status(status).json({ error: message });
  }
});

app.post("/api/book/chapter", async (req: Request, res: Response) => {
  let headersSent = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  try {
    const rawBookTitle = req.body?.bookTitle;
    const rawChapterTitle = req.body?.chapterTitle;
    const rawLanguage = req.body?.language;
    const rawPrevSummary = req.body?.prevSummary;
    const rawChapterContext = req.body?.chapterContext;

    if (typeof rawBookTitle !== "string" || !rawBookTitle.trim()) {
      res.status(400).json({ error: "A valid bookTitle is required." });
      return;
    }
    if (typeof rawChapterTitle !== "string" || !rawChapterTitle.trim()) {
      res.status(400).json({ error: "A valid chapterTitle is required." });
      return;
    }

    const bookTitle = rawBookTitle.trim().slice(0, 500);
    const chapterTitle = rawChapterTitle.trim().slice(0, 500);
    const language = normalizeOutputLanguage(rawLanguage);
    const prevSummary =
      typeof rawPrevSummary === "string" ? rawPrevSummary.trim().slice(0, 4000) : "";
    const tone = normalizeTone(req.body?.tone);
    const targetAudience = normalizeAudience(req.body?.targetAudience);
    const customNote = normalizeCustomNote(req.body?.customNote);
    const mathMode = normalizeMathMode(req.body?.mathMode);
    const learningMode = normalizeLearningMode(req.body?.learningMode);
    const referenceStyle = normalizeReferenceStyle(req.body?.referenceStyle);
    const chapterContext =
      typeof rawChapterContext === "object" && rawChapterContext !== null
        ? (rawChapterContext as Record<string, unknown>)
        : {};
    const bookGenre =
      typeof chapterContext.genre === "string" ? chapterContext.genre.trim().slice(0, 160) : "";
    const chapterNumber =
      typeof chapterContext.chapterNumber === "number" && Number.isInteger(chapterContext.chapterNumber) && chapterContext.chapterNumber > 0
        ? chapterContext.chapterNumber
        : null;
    const totalChapters =
      typeof chapterContext.totalChapters === "number" && Number.isInteger(chapterContext.totalChapters) && chapterContext.totalChapters > 0
        ? chapterContext.totalChapters
        : null;
    const nextChapterTitle =
      typeof chapterContext.nextChapterTitle === "string" ? chapterContext.nextChapterTitle.trim().slice(0, 300) : "";
    const rawPlan = typeof chapterContext.chapterPlan === "object" && chapterContext.chapterPlan !== null
      ? chapterContext.chapterPlan as Record<string, unknown>
      : {};
    const chapterPurpose = typeof rawPlan.purpose === "string" ? rawPlan.purpose.trim().slice(0, 700) : "";
    const chapterKeyQuestion = typeof rawPlan.keyQuestion === "string" ? rawPlan.keyQuestion.trim().slice(0, 400) : "";
    const readerTransformation = typeof rawPlan.readerTransformation === "string" ? rawPlan.readerTransformation.trim().slice(0, 500) : "";
    const continuityNote = typeof rawPlan.continuityNote === "string" ? rawPlan.continuityNote.trim().slice(0, 500) : "";
    const researchFocus = typeof rawPlan.researchFocus === "string" ? rawPlan.researchFocus.trim().slice(0, 500) : "";
    const evidencePlan = typeof rawPlan.evidencePlan === "string" ? rawPlan.evidencePlan.trim().slice(0, 500) : "";
    const chapterPositionInstruction =
      chapterNumber === 1
        ? "This is the opening chapter. Begin the reader's journey with a compelling, specific entry point and establish the central promise without spending pages on generic preamble."
        : chapterNumber !== null && totalChapters !== null && chapterNumber >= totalChapters
          ? "This is the final chapter. Bring the book's central promise and main threads to a satisfying, earned resolution. Do not manufacture a cliffhanger or merely repeat earlier chapters."
          : "This is a middle chapter. Continue naturally from the previous chapter's ideas; do not restart the book, repeat the introduction, or re-explain what the reader already understands.";

    const prompt = `Write a professional, human-sounding literary chapter for the book "${bookTitle}".
  Chapter Title: "${chapterTitle}"
  Language: ${language}

  LANGUAGE AND SOURCE-TEXT RULES:
  - Subject-aware editorial judgment: ${SUBJECT_AWARE_EDITORIAL_RULES}
  - Complete author workflow: ${AUTHOR_WORKFLOW_RULES}
  - This is a strict output-language choice. Write explanations, headings, examples, recaps, and conclusions only in ${language}.
  - Do not switch between Bengali and English.
  - ${ORIGINAL_ARABIC_RULES}

  Editorial Brief:
  - Writing Tone: ${tone} (maintain this voice consistently throughout the chapter)
  - Target Audience: ${targetAudience} (calibrate vocabulary, pacing, and depth accordingly)
  - Book genre or category: ${bookGenre || "Infer carefully from the subject and outline"}
  - Chapter position: ${chapterNumber !== null && totalChapters !== null ? `${chapterNumber} of ${totalChapters}` : "Not supplied"}
  - Chapter-specific direction: ${chapterPositionInstruction}
  ${chapterPurpose ? `- This chapter's unique purpose: ${chapterPurpose}` : ""}
  ${chapterKeyQuestion ? `- Central question to answer: ${chapterKeyQuestion}` : ""}
  ${readerTransformation ? `- What should change for the reader by the end: ${readerTransformation}` : ""}
  ${continuityNote ? `- Continuity design: ${continuityNote}` : ""}
  ${researchFocus ? `- Research focus from the book plan: ${researchFocus}` : ""}
  ${evidencePlan ? `- Evidence plan from the book plan: ${evidencePlan}` : ""}
  - Treat the blueprint as an editorial contract, not text to repeat. Do not fully cover a later chapter's main subject early.
  - Keep names, dates, narrative facts, terminology, assumptions, and claims consistent throughout the book.
  ${nextChapterTitle ? `- The next chapter is "${nextChapterTitle}". Create a natural bridge only when it serves the reader; do not summarize or spoil it.` : ""}
  ${customNote ? `- Additional Style Direction: ${customNote}` : ""}

  Reader Engagement & Literary Craft:
  - Apply these principles throughout the chapter:
  - ${READER_ENGAGEMENT_RULES}
  - Full-book craft rules:
  - ${FULL_BOOK_CRAFT_RULES}

  Learning Design:
  - Selected Learning Framework: ${learningMode}
  - Framework instructions: ${LEARNING_MODE_INSTRUCTIONS[learningMode]}
  - Universal learning rules:
  - ${UNIVERSAL_LEARNING_RULES}

  References & Evidence:
  - Selected Reference Style: ${referenceStyle}
  - Reference instructions: ${REFERENCE_STYLE_INSTRUCTIONS[referenceStyle]}
  - Citation integrity rules:
  - ${REFERENCE_INTEGRITY_RULES}
  - Apply the author's research and source-note process: ${AUTHOR_WORKFLOW_RULES}

  Mathematical Accuracy & Presentation:
  - Selected Math Mode: ${mathMode}
  - Mode instructions: ${MATH_MODE_INSTRUCTIONS[mathMode]}
  - Universal rules:
  - ${UNIVERSAL_MATH_RULES}

  Manuscript Structure and Formatting:
  - Use clear Markdown-style headings: ## for major sections and ### for short subsections. Do not put every paragraph under a heading.
  - Keep paragraphs focused, normally 2–5 sentences. Use bullets or numbered steps only when they improve scanning or following a procedure.
  - Mark a central takeaway with a concise heading such as "Key Idea" or its natural equivalent in the chapter language.
  - Put worked examples, practice questions, and their answer key in clearly separated sections.
  - For instructional chapters, include a concise recap, understanding check, answer key, or application exercise only when it serves the learning outcome. For fiction, narrative, reflective, or other non-instructional chapters, do not force quizzes or textbook sections. Keep any selected headings in the book language.
  - Add a chapter-level "References" or "Further Reading" section only when this chapter materially relies on source-based claims. Use numbered markers [1], [2] in the body and matching entries at the end. If no reliable source can be named, do not invent one; state that source verification is needed.
  - Never imply that live research or source verification was performed unless the source was actually supplied or checked in this session.
  - Keep section labels and explanations in the detected book language. Keep common technical terms in English only when translation would reduce clarity.

  Critical Writing Rules:
  - DO NOT use AI clichés like "In the world of...", "Fast forward to...", "In conclusion...", or "It is important to note...".
  - Use sensory details, metaphors, and natural conversational or narrative flow appropriate for the "${tone}" tone.
  - If writing in Bengali, use "Sadhu-Cholit" mix appropriate for modern literature (Shuddho).
  - Show, don't just tell.
  - Length: Aim for about 600–800 useful words for a normal chapter. Be complete but concise; avoid repeated ideas or padding. Stop once the chapter's purpose is fulfilled.
  - Structure with varied paragraph lengths.
  
  ${prevSummary ? `Continuity from previous events: ${prevSummary}` : ""}
  
  Provide JSON with 'content' (the chapter text) and 'summary' (brief internal context for the next chapter).`;

    const ai = getGeminiClient(getRequestApiKey(req));

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    headersSent = true;
    res.write(`: connected\n\n`);

    let clientDisconnected = false;
    res.on("close", () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
      }
    });

    heartbeat = setInterval(() => {
      if (!clientDisconnected && !res.writableEnded) {
        res.write(`: keepalive\n\n`);
      }
    }, 5000);

    const fullText = await withModelFallback(
      async (model) => {
        const stream = await ai.models.generateContentStream({
          model,
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            maxOutputTokens: 2600,
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                content: { type: Type.STRING },
                summary: { type: Type.STRING },
              },
              required: ["content", "summary"],
            },
          },
        });

        let modelText = "";
        for await (const chunk of stream) {
          if (clientDisconnected) break;
          const chunkText = chunk.text ?? "";
          if (chunkText) {
            modelText += chunkText;
            res.write(`data: ${JSON.stringify({ type: "delta", text: chunkText })}\n\n`);
          }
        }
        if (!clientDisconnected && !modelText.trim()) {
          throw new HttpError(502, "Gemini returned an empty chapter stream.");
        }
        return modelText;
      },
      () => {
        if (!clientDisconnected && !res.writableEnded) {
          res.write(`data: ${JSON.stringify({ type: "reset" })}\n\n`);
        }
      }
    );

    const trimmed = fullText.trim();
    if (!trimmed) {
      res.write(`data: ${JSON.stringify({ type: "error", error: "Empty response received from model." })}\n\n`);
      res.end();
      return;
    }

    const parsed = parseModelJson<{ content: string; summary: string }>(trimmed);
    res.write(`data: ${JSON.stringify({ type: "result", data: parsed })}\n\n`);
    res.end();
  } catch (error) {
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    const status = extractErrorStatus(error);
    const message = extractErrorMessage(error);
    console.error("Error generating chapter content:", message);
    if (headersSent) {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ type: "error", error: message })}\n\n`);
        res.end();
      }
    } else {
      res.status(status).json({ error: message });
    }
  }
});


app.post("/api/book/insights", async (req: Request, res: Response) => {
  let headersSent = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  try {
    const rawBookTitle = req.body?.bookTitle;
    if (typeof rawBookTitle !== "string" || !rawBookTitle.trim()) {
      res.status(400).json({ error: "Please enter the book title you want explained." });
      return;
    }

    const bookTitle = rawBookTitle.trim().slice(0, 500);
    const outputLanguage = normalizeOutputLanguage(req.body?.language);
    const tone = normalizeTone(req.body?.tone);
    const targetAudience = normalizeAudience(req.body?.targetAudience);
    const learningMode = normalizeLearningMode(req.body?.learningMode);
    const referenceStyle = normalizeReferenceStyle(req.body?.referenceStyle);
    const customNote = normalizeCustomNote(req.body?.customNote);
    const ai = getGeminiClient(getRequestApiKey(req));

    const prompt =
      "Act as an outstanding book analyst, teacher, and literary editor.\n" +
      "Create an original, highly readable Book Insights guide for the published book requested here: " + bookTitle + ".\n\n" +
      "OUTPUT LANGUAGE: " + outputLanguage + ". This is a strict selection; write all explanations, headings, examples, and action steps in this language. Preserve proper names and book titles.\n" +
      "ARABIC SOURCE TEXT: " + ORIGINAL_ARABIC_RULES + "\n" +
      "SUBJECT-AWARE EDITORIAL JUDGMENT: " + SUBJECT_AWARE_EDITORIAL_RULES + "\n" +
      "COMPLETE AUTHOR WORKFLOW: " + AUTHOR_WORKFLOW_RULES + "\n" +
      "READER: Audience " + targetAudience + "; tone " + tone + ".\n" +
      "Learning method: " + LEARNING_MODE_INSTRUCTIONS[learningMode] + "\n" +
      "Reference preference: " + REFERENCE_STYLE_INSTRUCTIONS[referenceStyle] + "\n" +
      (customNote ? "Additional user direction: " + customNote + "\n" : "") +
      "\nPURPOSE: Explain what the book is really saying, why its ideas matter, and how to use the strongest lessons in ordinary life. This is an original educational overview, not a replacement for reading the full book.\n" +
      "\nBOOK IDENTIFICATION AND HONESTY:\n" +
      "- Identify the intended work and author only when confident. If several books share the title or the work cannot be identified, say so clearly and do not mix details.\n" +
      "- Do not pretend to have checked a particular edition, translation, page, or chapter.\n" +
      "- Never invent exact chapter titles, page numbers, statistics, experiments, case studies, quotations, or biographical details.\n" +
      "- Do not reproduce long or distinctive passages. Summarize and explain in original language.\n" +
      "- Separate the author's central argument from your interpretation. State limitations fairly.\n" +
      "- Never create fake citations, ISBNs, DOIs, publisher details, or URLs. Include sources only when confidently known; otherwise say bibliographic verification is needed.\n" +
      "- Protect the original work's identity: do not mix plot, claims, or examples from another book with a similar title.\n" +
      "\nREADER ENGAGEMENT AND RESPECT FOR THE ORIGINAL BOOK:\n" +
      BOOK_INSIGHTS_READER_INVITATION_RULES + "\n" +
      "\nTEACHING METHOD:\n" +
      "- Start with a compelling but honest hook. State the central message in one simple sentence, then unpack it with a familiar analogy.\n" +
      "- Explain 4–6 important ideas one by one. For each: plain meaning, why it matters, one relatable example, and one practical application.\n" +
      "- Show how the ideas connect; avoid disconnected generic advice.\n" +
      "- Add common misunderstandings, limitations, a practical action plan, a memorable recap, and reflection questions with short suggested answers.\n" +
      "- Avoid filler, repeated claims, generic praise, clickbait, and exaggerated promises. Use short paragraphs and meaningful Markdown headings.\n" +
      "- Design for first-read clarity, but never promise guaranteed mastery.\n" +
      "\nSUGGESTED SECTIONS (adapt to the identified book and omit irrelevant sections; translate headings naturally): A compelling opening and identification; The Book in One Minute; Central Message; The Book Explained Simply; 4–6 Key Ideas; How the Ideas Fit Together; Misunderstandings and Limitations; Practical Action Plan; Memorable Recap; Reflection Questions with Suggested Answers; References or Further Reading only when known and relevant.\n\n" +
      "Return JSON only with title, author, genre, tableOfContents (5–6 headings), language (exactly " + outputLanguage + "), content (a focused original guide in Markdown), and summary (concise central message).";

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    headersSent = true;
    res.write(": connected\n\n");

    let clientDisconnected = false;
    res.on("close", () => {
      if (!res.writableEnded) clientDisconnected = true;
    });

    heartbeat = setInterval(() => {
      if (!clientDisconnected && !res.writableEnded) res.write(": keepalive\n\n");
    }, 5000);

    const fullText = await withModelFallback(
      async (model) => {
        const stream = await ai.models.generateContentStream({
          model,
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            maxOutputTokens: 3800,
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                author: { type: Type.STRING },
                genre: { type: Type.STRING },
                tableOfContents: { type: Type.ARRAY, items: { type: Type.STRING } },
                language: { type: Type.STRING },
                content: { type: Type.STRING },
                summary: { type: Type.STRING },
              },
              required: ["title", "author", "genre", "tableOfContents", "language", "content", "summary"],
            },
          },
        });

        let modelText = "";
        for await (const chunk of stream) {
          if (clientDisconnected) break;
          const chunkText = chunk.text ?? "";
          if (chunkText) {
            modelText += chunkText;
            res.write("data: " + JSON.stringify({ type: "delta", text: chunkText }) + "\n\n");
          }
        }
        if (!clientDisconnected && !modelText.trim()) {
          throw new HttpError(502, "Gemini returned an empty book-insights stream.");
        }
        return modelText;
      },
      () => {
        if (!clientDisconnected && !res.writableEnded) {
          res.write("data: " + JSON.stringify({ type: "reset" }) + "\n\n");
        }
      }
    );

    const trimmed = fullText.trim();
    if (!trimmed) {
      res.write("data: " + JSON.stringify({ type: "error", error: "The book insights response was empty. Please try again." }) + "\n\n");
      res.end();
      return;
    }

    const parsed = parseModelJson<{
      title: string;
      author: string;
      genre: string;
      tableOfContents: string[];
      language: string;
      content: string;
      summary: string;
    }>(trimmed);
    res.write("data: " + JSON.stringify({ type: "result", data: { ...parsed, language: outputLanguage } }) + "\n\n");
    res.end();
  } catch (error) {
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    const status = extractErrorStatus(error);
    const message = extractErrorMessage(error);
    console.error("Error generating book insights:", message);
    if (headersSent) {
      if (!res.writableEnded) {
        res.write("data: " + JSON.stringify({ type: "error", error: message }) + "\n\n");
        res.end();
      }
    } else {
      res.status(status).json({ error: message });
    }
  }
});


async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProduction = process.env.NODE_ENV === "production";

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const host = process.env.AETHERSCRIBE_HOST || "0.0.0.0";
  app.listen(port, host, () => {
    console.log(`AetherScribe server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
