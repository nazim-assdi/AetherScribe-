import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express from "express";
import type { Request, Response } from "express";
import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";
import { normalizeManuscriptVisuals, stripInternalManuscriptArtifacts } from "./types";

if (!process.env.GEMINI_API_KEY) {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Keep the model selected by the app; an outdated environment variable must not override it.
const MODEL_NAME = "gemini-3.5-flash-lite";

type AIProvider = "deepseek" | "gemini" | "openai";
type AIProviderKeys = Partial<Record<AIProvider, string>>;
interface ResolvedAISettings { apiKeys: AIProviderKeys; providers: AIProvider[]; }
// Strict no-paid-usage mode: the Gemini free-tier model is the only enabled provider.
const PROVIDER_ORDER: AIProvider[] = ["gemini"];
const PROVIDER_MODELS: Record<AIProvider, string> = { deepseek: "deepseek-flash", gemini: MODEL_NAME, openai: "gpt-6.2-astra" };
class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
function getGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({ apiKey, httpOptions: { headers: { "User-Agent": "aetherscribe-build" } } });
}
function isAIProvider(value: unknown): value is AIProvider {
  return value === "deepseek" || value === "gemini" || value === "openai";
}
function resolveAISettings(rawAIKeys: unknown, legacyGeminiKey?: unknown): ResolvedAISettings {
  const raw = typeof rawAIKeys === "object" && rawAIKeys !== null ? rawAIKeys as Record<string, unknown> : {};
  const apiKeys: AIProviderKeys = {};
  for (const provider of PROVIDER_ORDER) {
    const candidate = raw[provider];
    const value = typeof candidate === "string" ? candidate.trim() : "";
    if (value) {
      if (value.length < 8 || value.length > 512) throw new HttpError(400, "The " + provider + " API key length is not valid.");
      apiKeys[provider] = value;
    }
  }
  if (!apiKeys.gemini && typeof legacyGeminiKey === "string" && legacyGeminiKey.trim()) apiKeys.gemini = legacyGeminiKey.trim();
  const providers = PROVIDER_ORDER.filter((provider) => Boolean(apiKeys[provider]));
  if (!providers.length) throw new HttpError(400, "Free Mode requires a Google Gemini API key. DeepSeek and OpenAI API calls are paid and disabled to prevent charges.");
  return { apiKeys, providers };
}
type FetchResponse = Awaited<ReturnType<typeof fetch>>;
async function readProviderResponse(response: FetchResponse): Promise<unknown> {
  const raw = await response.text();
  if (!raw) return {};
  try { return JSON.parse(raw) as unknown; } catch { return { error: { message: raw.slice(0, 1000) } }; }
}
function getProviderMessage(data: unknown): string {
  if (typeof data !== "object" || data === null) return "The provider returned an unreadable response.";
  const error = (data as Record<string, unknown>).error;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null && typeof (error as Record<string, unknown>).message === "string") return (error as Record<string, string>).message;
  return "The provider returned an error response.";
}
function getProviderError(status: number, message: string): HttpError {
  return new HttpError(status, redactSecrets(message).slice(0, 1200) || "The AI provider request failed (" + status + ").");
}
function extractCompatibleOutput(data: unknown): string {
  if (typeof data !== "object" || data === null) return "";
  const choices = (data as Record<string, unknown>).choices;
  if (!Array.isArray(choices)) return "";
  const message = (choices[0] as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined;
  return typeof message?.content === "string" ? message.content.trim() : "";
}
function extractResponsesOutput(data: unknown): string {
  if (typeof data !== "object" || data === null) return "";
  const object = data as Record<string, unknown>;
  if (typeof object.output_text === "string") return object.output_text.trim();
  const output = Array.isArray(object.output) ? object.output : [];
  const pieces: string[] = [];
  for (const item of output) {
    if (typeof item !== "object" || item === null) continue;
    const content = (item as Record<string, unknown>).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (typeof part !== "object" || part === null) continue;
      const textPart = part as Record<string, unknown>;
      if (textPart.type === "output_text" && typeof textPart.text === "string") pieces.push(textPart.text);
    }
  }
  return pieces.join("").trim();
}
async function generateWithProvider(provider: AIProvider, apiKey: string, prompt: string, responseSchema?: unknown): Promise<string> {
  if (provider === "gemini") {
    const response = await getGeminiClient(apiKey).models.generateContent({
      model: PROVIDER_MODELS.gemini, contents: prompt,
      config: {
        responseMimeType: "application/json",
        maxOutputTokens: responseSchema ? 8192 : 65536,
        thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
        ...(responseSchema ? { responseSchema: responseSchema as never } : {}),
      },
    });
    return (response.text ?? "").trim();
  }
  if (provider === "deepseek") {
    const response = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: PROVIDER_MODELS.deepseek, messages: [{ role: "user", content: prompt }],
        thinking: { type: "enabled" }, reasoning_effort: "high",
        max_tokens: responseSchema ? 8192 : 393216,
        ...(responseSchema ? { response_format: { type: "json_object" } } : {}),
      }),
    });
    const data = await readProviderResponse(response);
    if (!response.ok) throw getProviderError(response.status, getProviderMessage(data));
    return extractCompatibleOutput(data);
  }
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: PROVIDER_MODELS.openai,
      input: prompt,
      reasoning: { effort: "high" },
      max_output_tokens: responseSchema ? 8192 : 128000,
      ...(responseSchema ? { text: { format: { type: "json_object" } } } : {}),
    }),
  });
  const data = await readProviderResponse(response);
  if (!response.ok) throw getProviderError(response.status, getProviderMessage(data));
  return extractResponsesOutput(data);
}
async function generateProviderText(settings: ResolvedAISettings, prompt: string, responseSchema?: unknown): Promise<string> {
  return withProviderFallback(settings, async (provider, apiKey) => {
    const result = await withRetry(() => generateWithProvider(provider, apiKey, prompt, responseSchema), 1);
    if (!result.trim()) throw new HttpError(502, provider + " returned an empty response.");
    return result;
  });
}

function isDailyQuotaError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error ?? "")).toLowerCase();
  return /quota|resource_exhausted|insufficient_quota|insufficient[_ ]balance|out of balance|rate_limit_exceeded|requests per day|perday|billing_hard_limit/i.test(message);
}
function isModelOverloaded(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const status = extractErrorStatus(error);
  return status === 503 || status === 502 || status === 504 || (status === 429 && !isDailyQuotaError(error)) ||
    /high demand|temporarily overloaded|service unavailable|\bUNAVAILABLE\b|overloaded/i.test(message);
}
function isProviderFallbackError(error: unknown): boolean {
  const status = extractErrorStatus(error);
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (status === 402 && /insufficient[_ ]balance|out of balance|quota|billing|payment required/i.test(message)) return true;
  if ([408, 429, 500, 502, 503, 504].includes(status)) return true;
  return /fetch failed|network error|econnreset|econnrefused|etimedout|socket hang up|temporary failure/i.test(message);
}
async function withProviderFallback<T>(settings: ResolvedAISettings, operation: (provider: AIProvider, apiKey: string) => Promise<T>): Promise<T> {
  let lastError: unknown = null;
  for (let index = 0; index < settings.providers.length; index++) {
    const provider = settings.providers[index];
    const apiKey = settings.apiKeys[provider];
    if (!apiKey) continue;
    try {
      const value = await operation(provider, apiKey);
      if (index > 0) console.warn("AetherScribe completed generation using fallback provider: " + provider);
      return value;
    } catch (error) {
      lastError = error;
      if (!isProviderFallbackError(error)) throw error;
      const next = settings.providers[index + 1];
      if (next) console.warn(provider + " is unavailable or rate-limited; trying configured fallback provider: " + next);
      else break;
    }
  }
  if (lastError) {
    const status = extractErrorStatus(lastError);
    throw new HttpError(status >= 400 && status <= 599 ? status : 503,
      "All configured AI providers were unavailable or rate-limited. Your manuscript progress is safe; use Continue Writing to retry. Last provider error: " + extractErrorMessage(lastError));
  }
  throw new HttpError(503, "No configured AI provider is available. Add an API key in Settings.");
}

function getRetryAfterMs(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const candidate = error as {
    headers?: { get?: (name: string) => string | null };
    response?: { headers?: { get?: (name: string) => string | null } };
  };
  const headers = candidate.headers ?? candidate.response?.headers;
  const value = headers?.get?.("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(30000, seconds * 1000);
  const dateMs = Date.parse(value);
  return Number.isFinite(dateMs) ? Math.max(0, Math.min(30000, dateMs - Date.now())) : null;
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const status = extractErrorStatus(error);
      const isRetryable =
        status === 408 || status === 500 || status === 502 || status === 503 ||
        status === 504 || (status === 429 && !isDailyQuotaError(error));
      if (!isRetryable || attempt === maxRetries) throw error;
      const retryAfter = getRetryAfterMs(error);
      const exponentialDelay = Math.min(12000, 1000 * Math.pow(2, attempt));
      const jitter = Math.floor(Math.random() * 650);
      const delayMs = retryAfter ?? exponentialDelay + jitter;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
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
    for (const value of [err.status, err.statusCode, err.response?.status, err.code]) {
      if (typeof value === "number" && value >= 100 && value <= 599) return value;
      if (typeof value === "string" && /^\d{3}$/.test(value)) return Number(value);
      if (typeof value === "string" && value.toUpperCase() === "UNAVAILABLE") return 503;
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/insufficient_quota|billing_hard_limit|rate_limit_exceeded|quota exceeded/i.test(message)) return 429;
  if (/\b503\b|high demand|temporarily overloaded|\bUNAVAILABLE\b/i.test(message)) return 503;
  if (/\b429\b|RESOURCE_EXHAUSTED/i.test(message)) return 429;
  return 500;
}

function redactSecrets(value: string): string {
  return value
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[redacted]");
}

function extractErrorMessage(error: unknown): string {
  const raw = redactSecrets(error instanceof Error ? error.message : String(error ?? ""));
  const status = extractErrorStatus(error);
  if (status === 402 && isDailyQuotaError(error)) return "An AI provider has insufficient account balance or quota. AetherScribe tried the configured fallback providers where possible. " + raw;
  if (status === 429 || isDailyQuotaError(error)) return "An AI provider reached its usage quota or rate limit. AetherScribe tried the configured fallback providers where possible. " + raw;
  if (status === 503 || status === 502 || status === 504 || isModelOverloaded(error)) return "Gemini temporarily returned an unavailable/busy response. AetherScribe automatically retried the interrupted stream where possible. Your saved chapter draft is safe; choose Continue Writing to resume from the last checkpoint. " + raw;
  if (status === 401 || status === 403 || /invalid api key|incorrect api key|authentication_error|unauthorized/i.test(raw)) return "An AI provider rejected its API key. Check that provider's key in AetherScribe Settings. " + raw;
  return raw || "An unexpected error occurred while communicating with the AI provider.";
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
app.disable("x-powered-by");
app.set("trust proxy", process.env.NODE_ENV === "production" ? 1 : false);
app.use(express.json({ limit: "1mb" }));

const configuredCorsOrigins = new Set(
  (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);
const electronOrigins = new Set(["http://127.0.0.1:4179", "http://localhost:4179"]);
app.use((req: Request, res: Response, next) => {
  const origin = req.headers.origin;
  if (origin && (configuredCorsOrigins.has(origin) || electronOrigins.has(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "86400");
  }
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

const rateBuckets = new Map<string, { count: number; resetAt: number }>();
app.use("/api/", (req: Request, res: Response, next) => {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || "unknown";
  if (rateBuckets.size > 1000) {
    for (const [ip, entry] of rateBuckets) {
      if (entry.resetAt <= now) rateBuckets.delete(ip);
    }
  }
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  if (bucket.count >= 30) {
    res.setHeader("Retry-After", Math.ceil((bucket.resetAt - now) / 1000));
    res.status(429).json({ error: "Too many requests. Please wait a minute before trying again." });
    return;
  }
  bucket.count += 1;
  next();
});

app.get("/api/health", (_req: Request, res: Response) => {
  res.json({ ok: true, app: "AetherScribe", model: MODEL_NAME, mode: "free-only", paidFallbacks: false, apiKeyMode: "per-user" });
});

app.post("/api/ai/test", async (req: Request, res: Response) => {
  try {
    if (req.body?.provider !== "gemini") {
      throw new HttpError(403, "Free Mode uses Gemini 3.5 Flash-Lite only. Paid DeepSeek and OpenAI API calls are disabled.");
    }
    const key = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
    if (key.length < 8 || key.length > 512) throw new HttpError(400, "Enter a valid Gemini API key.");

    // Verify access through Google's model catalog without generating content or spending tokens.
    const validationResponse = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {
      method: "GET",
      headers: { "x-goog-api-key": key, Accept: "application/json" },
    });
    const validationData = await readProviderResponse(validationResponse);
    if (!validationResponse.ok) throw getProviderError(validationResponse.status, getProviderMessage(validationData));

    const modelList = typeof validationData === "object" && validationData !== null
      ? (validationData as Record<string, unknown>).models
      : null;
    if (!Array.isArray(modelList)) {
      throw new HttpError(502, "Gemini accepted the request but returned an unreadable model list.");
    }
    const modelAvailable = modelList.some((item) => {
      if (typeof item !== "object" || item === null) return false;
      const model = item as Record<string, unknown>;
      const modelId = String(model.name ?? model.id ?? "").split("/").pop() || "";
      return modelId === MODEL_NAME &&
        Array.isArray(model.supportedGenerationMethods) &&
        model.supportedGenerationMethods.includes("generateContent");
    });
    if (!modelAvailable) {
      throw new HttpError(403, "This Gemini API key does not list gemini-3.5-flash-lite as an available generateContent model.");
    }
    res.json({
      ok: true,
      provider: "gemini",
      model: MODEL_NAME,
      modelAvailable: true,
      thinkingEnabled: true,
      thinkingLevel: "HIGH",
      message: "Gemini 3.5 Flash-Lite API key verified. HIGH thinking is explicitly enabled.",
    });
  } catch (error) {
    res.status(extractErrorStatus(error)).json({ error: extractErrorMessage(error) });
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
  return "Literary";
}

function normalizeAudience(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim().slice(0, 120);
    if (ALLOWED_AUDIENCES.has(trimmed)) return trimmed;
    if (trimmed) return trimmed;
  }
  return "General Readers";
}

function normalizeChapterCount(raw: unknown): number {
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (Number.isFinite(parsed)) {
    return Math.max(3, Math.min(12, Math.round(parsed)));
  }
  return 7;
}

function normalizeCustomNote(raw: unknown): string {
  if (typeof raw === "string") {
    return raw.trim().slice(0, 300);
  }
  return "";
}

app.post("/api/book/structure", async (req: Request, res: Response) => {
  try {
    const rawTopic = req.body?.topic;
    if (typeof rawTopic !== "string" || !rawTopic.trim()) {
      res.status(400).json({ error: "A valid book topic is required." });
      return;
    }

    const topic = rawTopic.trim().slice(0, 2000);
    const tone = normalizeTone(req.body?.tone);
    const targetAudience = normalizeAudience(req.body?.targetAudience);
    const chapterCount = normalizeChapterCount(req.body?.chapterCount);
    const customNote = normalizeCustomNote(req.body?.customNote);
    const aiSettings = resolveAISettings(req.body?.apiKeys, req.body?.apiKey);
    const prompt = `Act as an award-winning professional author, senior developmental editor, subject expert, and exceptionally clear teacher. Create a publication-quality book about: "${topic}".

LANGUAGE AND SCRIPT POLICY:
- Bengali (বাংলা) is the default main language for the book's explanations and narrative unless the user explicitly requests another language.
- Write fluent, natural standard modern Bengali (প্রমিত চলিত বাংলা) suitable for Bangladeshi readers. Do NOT force every word, phrase, symbol, or quotation into Bengali.
- Use English naturally for standard technical/scientific terms, software/API names, programming syntax, established concepts, proper nouns, original titles, and source quotations. Keep correct English spelling and explain a term briefly in Bengali at first use when useful.
- When the subject genuinely requires Arabic (Quranic verses, Hadith wording, duas, Arabic vocabulary, or grammar), write the original wording in correct Arabic script and add a separate Bengali meaning/translation when relevant. Never invent Arabic quotations or religious references.
- Write mathematics, equations, chemical notation, units, code, and scientific symbols in accepted standard notation, not Bengali phonetic spellings. Explain the meaning and steps in Bengali.
- Preserve another language's original wording when accuracy requires it; avoid unnecessary code-switching.
- Follow any explicit language or script instruction supplied for the particular book or section.

Editorial Brief:
- Writing Tone: ${tone}
- Target Audience: ${targetAudience}
- Exact Chapter Count: ${chapterCount} chapters
${customNote ? `- Additional Style Direction: ${customNote}` : ""}

PROFESSIONAL BOOK-DESIGN STANDARD:
- Identify the subject, genre, reader starting level, purpose, and understanding or practical result the reader should gain.
- Build a complete book architecture, not a random list of topics. Give the book a deliberate beginning, logical development, increasing depth, and a satisfying conclusion.
- Every chapter must have a distinct purpose: answer a new question, develop a new idea, move the story forward, or build a necessary skill. Avoid duplicated purposes and unexplained jumps.
- For educational books, progress from familiar ideas to unfamiliar ones and from simple foundations to advanced applications. Include prerequisites, definitions, rules, worked examples, practice, common misconceptions, and real-life uses when the subject needs them.
- For fiction, design a coherent story or thematic arc with believable characters, motivations, conflict, change, pacing, and a meaningful resolution. Do not impose textbook sections on a novel.
- For history, religion, science, finance, and factual non-fiction, distinguish established facts from interpretation and uncertainty. Never invent sources, quotations, religious wording, statistics, or historical details.
- Choose a sequence that covers the subject properly without padding. Make chapter titles precise, memorable, non-repetitive, and suitable for the intended reader.

Tasks:
1. Design a deep, meaningful book structure primarily in Bengali, following the language and script policy above.
2. Create a sophisticated title that suits the subject. Bengali is preferred, but keep an English or Arabic title when genuinely appropriate.
3. The author name MUST be "নাজিম".
4. Return EXACTLY ${chapterCount} distinct chapter titles with a cohesive progression. Use standard English, Arabic, and mathematical notation in a title when the subject requires it.
5. Ensure the outline can be developed as a complete, publishable manuscript.
6. Check that the sequence is logical, chapter titles are distinct, and there are no contradictory or unsupported claims.
7. For mathematical, scientific, historical, financial, or other factual topics, do not invent formulas, dates, statistics, sources, or numerical claims. Use only information you can state reliably; qualify uncertainty rather than guessing.
8. If the subject includes mathematics, make the outline teach concepts in a logical order: prerequisites, definitions, rules, worked examples, practice, and answer checking.

Before returning, review the outline as a professional publisher and teacher. Verify that the book has a clear purpose, every chapter has a distinct role, prerequisites are taught before needed, difficult ideas are introduced gradually, there are no gaps, and the conclusion fulfils the book promise. Correct language, factual, and numerical issues.

Output valid JSON only. Use Bengali as the main language while preserving required English/Arabic terms and standard formulas in their proper form. Set the language field to "Bengali".`;
    const text = await generateProviderText(aiSettings, prompt, {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        author: { type: Type.STRING },
        genre: { type: Type.STRING },
        tableOfContents: { type: Type.ARRAY, items: { type: Type.STRING } },
        language: { type: Type.STRING },
      },
      required: ["title", "author", "genre", "tableOfContents", "language"],
    });
    if (!text) {
      res.status(502).json({ error: "Empty response received from model." });
      return;
    }

    const parsed = parseModelJson<unknown>(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new HttpError(502, "The AI returned an invalid book outline. Please retry generation.");
    }
    const outline = parsed as Record<string, unknown>;
    const titles = Array.isArray(outline.tableOfContents)
      ? outline.tableOfContents
          .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
          .map((item) => item.trim().slice(0, 300))
      : [];
    if (
      typeof outline.title !== "string" || !outline.title.trim() ||
      titles.length !== chapterCount
    ) {
      throw new HttpError(502, "The AI returned an incomplete book outline. Your topic is safe; please retry generation.");
    }
    res.json({
      title: outline.title.trim().slice(0, 500),
      author: typeof outline.author === "string" && outline.author.trim() ? outline.author.trim().slice(0, 200) : "Author",
      genre: typeof outline.genre === "string" && outline.genre.trim() ? outline.genre.trim().slice(0, 120) : "General",
      tableOfContents: titles,
      language: "Bengali",
    });
  } catch (error) {
    const status = extractErrorStatus(error);
    const message = extractErrorMessage(error);
    console.error("Error generating book structure:", message);
    res.status(status).json({ error: message });
  }
});

function joinChapterContinuation(saved: string, continuation: string): string {
  if (!saved) return continuation.trimStart();
  if (!continuation) return saved;
  const needsSpace = !/\s$/.test(saved) && !/^[\s,.;:!?)]/.test(continuation);
  return saved + (needsSpace ? " " : "") + continuation;
}

function getVisibleChapterDraft(text: string, _visualStartMarker: string, _summaryMarker: string): string {
  return stripInternalManuscriptArtifacts(text);
}

function parseFirstBalancedJson(value: string): unknown | null {
  const startObject = value.indexOf("{");
  const startArray = value.indexOf("[");
  const starts = [startObject, startArray].filter((item) => item >= 0);
  if (!starts.length) return null;
  const start = Math.min(...starts);

  for (let candidate = start; candidate < value.length; candidate++) {
    if (value[candidate] !== "{" && value[candidate] !== "[") continue;
    const stack: string[] = [];
    let inString = false;
    let escaped = false;
    for (let index = candidate; index < value.length; index++) {
      const char = value[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') { inString = true; continue; }
      if (char === "{" || char === "[") stack.push(char);
      else if (char === "}" || char === "]") {
        const expected = char === "}" ? "{" : "[";
        if (stack.pop() !== expected) break;
        if (!stack.length) {
          try { return JSON.parse(value.slice(candidate, index + 1)) as unknown; }
          catch { break; }
        }
      }
    }
  }
  return null;
}

function extractGeneratedVisuals(text: string, startMarker: string, endMarker: string): { content: string; visuals: ReturnType<typeof normalizeManuscriptVisuals> } {
  const summaryIndex = text.indexOf("[[AETHER_SUMMARY]]");
  const start = text.indexOf(startMarker);
  let payload = "";

  if (start >= 0) {
    const payloadStart = start + startMarker.length;
    const end = text.indexOf(endMarker, payloadStart);
    const limit = summaryIndex >= payloadStart ? summaryIndex : text.length;
    payload = text.slice(payloadStart, end >= 0 ? end : limit);
  } else {
    // Recover JSON from malformed streams that emit a closing marker before the payload.
    const firstEnd = text.indexOf(endMarker);
    if (firstEnd >= 0) {
      const payloadStart = firstEnd + endMarker.length;
      const secondEnd = text.indexOf(endMarker, payloadStart);
      const limit = summaryIndex >= payloadStart ? summaryIndex : text.length;
      payload = text.slice(payloadStart, secondEnd >= 0 ? secondEnd : limit);
    }
  }

  let visuals: ReturnType<typeof normalizeManuscriptVisuals> = [];
  if (payload.trim()) {
    const parsed = parseFirstBalancedJson(payload);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      visuals = normalizeManuscriptVisuals((parsed as Record<string, unknown>).visuals);
    } else if (Array.isArray(parsed)) {
      visuals = normalizeManuscriptVisuals(parsed);
    }
    if (!visuals.length) console.warn("Could not recover valid manuscript visuals from the generated visual block.");
  }

  return { content: stripInternalManuscriptArtifacts(text), visuals };
}

app.post("/api/book/chapter", async (req: Request, res: Response) => {
  let headersSent = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  try {
    const rawBookTitle = req.body?.bookTitle;
    const rawChapterTitle = req.body?.chapterTitle;
    const rawPrevSummary = req.body?.prevSummary;
    const rawPartialContent = req.body?.partialContent;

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
    const prevSummary = typeof rawPrevSummary === "string" ? rawPrevSummary.trim().slice(0, 4000) : "";
    const partialContent = typeof rawPartialContent === "string" ? stripInternalManuscriptArtifacts(rawPartialContent).slice(0, 150000) : "";
    const tone = normalizeTone(req.body?.tone);
    const targetAudience = normalizeAudience(req.body?.targetAudience);
    const customNote = normalizeCustomNote(req.body?.customNote);
    const summaryMarker = "[[AETHER_SUMMARY]]";
    const visualStartMarker = "[[AETHER_VISUALS]]";
    const visualEndMarker = "[[/AETHER_VISUALS]]";

    const buildChapterPrompt = (savedContent: string) => [
      'Write a publication-quality chapter for the book "' + bookTitle + '" in the voice of an accomplished professional author, careful editor, subject expert, and exceptionally clear teacher.',
      'Chapter Title: "' + chapterTitle + '"',
      "MAIN LANGUAGE: Bengali (বাংলা) by default. Keep Bengali as the main explanatory/narrative language, but never force all content into Bengali.",
      "Use English naturally for technical/scientific terms, software names, programming syntax, proper nouns, original titles, and quotations where English is accurate or standard. Explain terms briefly in Bengali when useful.",
      "Use correct Arabic script for Quranic verses, Hadith wording, duas, Arabic vocabulary, or Arabic grammar when required. Add a separate Bengali meaning/translation when relevant. Never fabricate Arabic text or references.",
      "Use standard international mathematical notation, Latin/Greek variables, scientific symbols, chemical formulae, units, and code exactly in their accepted forms. Explain them clearly in Bengali; do not transliterate equations into Bangla words.",
      "Follow an explicit language instruction for this particular book or section if provided.",
      "",
      "Editorial Brief:",
      "- Writing Tone: " + tone + " (maintain this voice consistently throughout the chapter)",
      "- Target Audience: " + targetAudience + " (calibrate vocabulary, pacing, and depth accordingly)",
      customNote ? "- Additional Style Direction: " + customNote : "",
      "",
      "PROFESSIONAL AUTHORING AND TEACHING FRAMEWORK (MANDATORY):",
      "- Write for a real reader, not for an AI evaluator. Understand the chapter purpose before drafting: what should the reader know, feel, understand, or be able to do by the end?",
      "- Assume the reader is intelligent but may be completely new to the subject. Never assume they know specialist terms, hidden steps, formulas, historical background, or unstated facts.",
      "- Explain difficult ideas so a complete beginner can follow them without making the writing childish. Start with a familiar situation or simple intuition, explain why the idea matters, then introduce the accurate technical definition and deeper detail.",
      "- Teach one new idea at a time. Build a clear bridge from what the reader already understands to the next idea. Never skip a reasoning step or call a result obvious when a beginner would not see why.",
      "- For a difficult concept, use this sequence when appropriate: simple meaning; why it matters; how it works; familiar analogy or real example; precise definition or rule; worked example; common mistake or counterexample; short recap. Adapt the sequence to the subject instead of forcing a mechanical template into a story.",
      "- Explain every specialist term at first use in plain Bengali, then show its standard English or Arabic form in parentheses where helpful. Define abbreviations before using them. Never hide an explanation behind another unexplained term.",
      "- Use concrete examples before abstract generalisations whenever possible. After an example, explain exactly which part demonstrates the rule and why the conclusion follows.",
      "- For procedures, explain the purpose, starting conditions or materials, each action in correct order, expected result, how to check it, and what to do if it goes wrong.",
      "- For educational chapters, include clear definitions, prerequisite reminders, step-by-step demonstrations, practical applications, common misconceptions, key takeaways, and practice questions with explained answers when useful.",
      "- For fiction and narrative writing, prioritise compelling scenes, believable motivations, distinct character voices, meaningful conflict, sensory detail, subtext, pacing, and emotional truth. Do not turn the story into a lecture or insert artificial lesson headings.",
      "- For analytical and factual non-fiction, state the central question, establish context, explain evidence, consider relevant alternatives or counterarguments, show the reasoning, and reach a proportionate conclusion.",
      "- Open with a compelling question, scene, problem, vivid image, or meaningful reason to continue. Develop the middle in a deliberate sequence. End with a useful conclusion and a natural bridge to the next chapter.",
      "- Use meaningful headings and subheadings when they genuinely help navigation. Make headings describe the idea being taught. Do not add a heading to every short paragraph.",
      "- Write with a consistent authorial voice: precise words, varied but controlled sentence rhythm, natural transitions, purposeful paragraphs, vivid but restrained imagery, and confident clarity. Prefer strong verbs and concrete details over inflated adjectives.",
      "- Make the prose original and human. Avoid repetitive sentence openings, stock AI phrases, hollow motivational statements, filler introductions, redundant conclusions, and repeating one idea in slightly different words.",
      "- Give the simplest accurate explanation first, then add nuance, exceptions, evidence, and advanced detail in layers. Never simplify so much that the facts become false.",
      "- Include all essential material needed to understand the chapter, but exclude unrelated trivia. Keep examples relevant and explain where an analogy stops being accurate.",
      "",
      "Critical Writing Rules:",
      '- DO NOT use AI clichés like "In the world of...", "Fast forward to...", "In conclusion...", or "It is important to note...".',
      "ACCURACY AND ERROR-CHECKING REQUIREMENTS (MANDATORY):",
      "- Accuracy is more important than sounding confident. Never invent facts, quotations, citations, book references, dates, names, statistics, formulas, definitions, or sources.",
      "- Check every factual statement against reliable knowledge or supplied context. If a detail cannot be verified, qualify it clearly in Bengali or in the source language/script, or omit unsupported precision instead of guessing.",
      "- Proofread the entire chapter sentence by sentence for spelling, grammar, punctuation, word choice, readability, paragraph flow, repetition, contradictions, and consistent names, dates, units, and terminology in every language/script used.",
      "- MATHEMATICAL ACCURACY: independently recompute each arithmetic operation, fraction, percentage, ratio, average, conversion, financial example, and numerical result. Never rely on a remembered rule without checking it.",
      "- TEACH MATHEMATICS TO A TRUE BEGINNER: never state a rule as a bare sentence and expect memorisation. Explain what it means, why it works, when it applies, when it does not, and how to recognise which method to use.",
      "- Before using a formula, define every symbol in ordinary language, state what each quantity measures, give units where relevant, and explain the relationship represented by the formula.",
      "- After explaining a rule, show a small worked example. Write each calculation step on its own line, explain the reason for that step, and check the answer. Add a second example only when it teaches a genuinely different case.",
      "- Explain common traps with an incorrect approach and show precisely why it fails. Never ridicule a mistake; teach the reader how to notice and correct it.",
      "- When similar rules exist, compare them and explain the clue that tells the reader which one to choose. Separate special cases and state their conditions.",
      "- For geometry, describe the figure and label points, sides, angles, and units consistently. For algebra, define variables and preserve equality. For statistics, explain the population or sample and what a measure actually tells us. For word problems, translate the story into known values and the unknown before calculating.",
      "- Do not place unrelated formulas in one dense paragraph. Introduce each formula separately, explain it, demonstrate it, and connect it to the next idea.",
      "- ORDER OF OPERATIONS: solve grouping symbols first; then exponents and roots; then multiplication and division at the same precedence from left to right; then addition and subtraction at the same precedence from left to right. Multiplication does NOT always come before division, and addition does NOT always come before subtraction.",
      "- ALGEBRA: show each valid transformation on a separate line. Apply the same operation to both sides of an equation, preserve equality, handle negative signs carefully, and never combine unlike terms.",
      "- FRACTIONS: use a clear fraction or grouped form such as (a/b); use a common denominator for addition/subtraction; multiply numerators and denominators; divide by multiplying by the reciprocal; simplify only by common non-zero factors. Keep negative signs unambiguous.",
      "- SYMBOLS: use × or · for multiplication (not the letter x when it could be confused with a variable); use ÷ or a clearly grouped fraction for division; use superscripts such as x² and roots such as √; use = for equality and ≈ for approximation. Add parentheses whenever grouping might be unclear.",
      "- PERCENTAGES: always state the base amount. Percentage value = (rate ÷ 100) × base. Percentage change = ((new value − original value) ÷ original value) × 100%. Do not confuse percent change with percentage-point difference.",
      "- VARIABLES AND UNITS: define every variable before using it. State assumptions and units. Convert quantities to compatible units before calculating, carry units through the calculation, and round only at the end unless the question says otherwise.",
      "- SOLUTION LAYOUT: when teaching a worked problem, use this order where relevant: Given; Find; Rule/Formula; Substitution; calculation with one transformation per line; Final answer with unit; Check. Do not skip steps a learner needs to understand.",
      "- VERIFICATION: substitute an equation answer into the original equation when possible. Recalculate numerical answers independently and check signs, decimal places, fractions, units, rounding, and magnitude.",
      "- FORMULA SAFETY: never invent or guess a formula, theorem, identity, statistical rule, or scientific relationship. State the conditions under which a rule applies. If uncertain or ambiguous, explain what is missing instead of stating a false rule.",
      "- MATHEMATICAL FORMATTING: use valid KaTeX-compatible LaTeX. Put inline expressions inside $...$ and important/display equations on their own lines inside $$...$$. Example: $4x + 3x = 70$ followed by $$7x = 70$$. Use \\frac{a}{b}, \\times, \\div, \\sqrt{}, superscripts, subscripts, \\mathrm{}, and \\text{} when appropriate. Never put equations in code fences or leave raw LaTeX commands un-delimited. Explain each formula in simple Bengali nearby.",
      "- Before returning the chapter, perform a separate silent accuracy review of the full draft and correct every issue you detect. Apply the same review to the continuation summary.",
      "FINAL PROFESSIONAL EDIT (MANDATORY): silently read the complete chapter first as a beginner and then as a professional editor.",
      "- Check that the opening gives a reason to continue, every section has a clear purpose, paragraphs connect naturally, and the chapter reaches a meaningful conclusion.",
      "- Ask whether a first-time learner could explain the main idea in their own words. If not, add the missing definition, reasoning step, example, comparison, or clarification.",
      "- Remove padding, circular explanations, duplicated paragraphs, unexplained jargon, sudden topic changes, unsupported certainty, and decorative language that obscures meaning.",
      "- Verify that examples demonstrate the stated point, every rule includes its correct conditions, and no conclusion goes beyond the evidence.",
      "QUALITY CONTROL: Do not add filler merely to reach the 1000-word minimum. Maintain professional prose, clear teaching, accurate mixed-script terms, correct mathematics, and narrative continuity.",
      '- Use sensory details, metaphors, and natural conversational or narrative flow appropriate for the "' + tone + '" tone.',
      "- Use clear, polished standard modern Bengali (প্রমিত চলিত বাংলা) for the main prose, while keeping necessary English, Arabic, code, and mathematical notation in their correct forms.",
      "- Keep explanations mainly in Bengali, but preserve original English quotations, technical terms, proper names, Arabic text, code, formulas, and symbols in their accurate original forms. Add a short Bengali explanation or translation when useful.",
      "- Use clear Bangladesh-appropriate Bengali vocabulary and correct spelling for the main prose; preserve necessary English, Arabic, and mathematical forms accurately.",
      "- Show, don't just tell.",
      "- The complete chapter must be at least 1000 words, including any previously saved part. Develop the chapter fully with meaningful detail, strong narrative progression, and no filler.",
      "- Structure with varied paragraph lengths.",
      "- Output only the chapter prose. Do not add a title, preface, progress note, or repeated heading.",
      savedContent ? [
        "",
        "RESUME THE EXISTING PARTIAL CHAPTER:",
        "The following text is already saved in the manuscript. Continue immediately after its final words. Do not repeat, paraphrase, rewrite, summarize, or reproduce any part of it. Continue naturally in the same voice and keep all established facts and details consistent.",
        "<saved_chapter_so_far>",
        savedContent,
        "</saved_chapter_so_far>"
      ].join("\n") : "",
      prevSummary ? "Continuity from previous chapter: " + prevSummary : "",
      "",
      "VISUAL DECISION: Add zero to four visuals only when each one materially improves understanding. Match the format to the information: bar for category comparison, line for change over ordered time/steps, pie only for parts of one complete whole, flowchart for a procedure, timeline for dated events, table for compact comparison/reference, and diagram/illustration for systems, anatomy, spatial ideas, or relationships. Do not decorate pages or repeat prose.",
      "VISUAL ART DIRECTION: Every visual must look like a carefully art-directed textbook/editorial infographic, not a generic placeholder. Use a clear information hierarchy, concise specific title, optional one-line subtitle, short labels, balanced whitespace, consistent units, aligned baselines, readable contrast, and deliberate grouping. Prefer one strong focal point over many competing boxes. Use a restrained coordinated palette; keep the layout calm, precise, modern, and print-friendly. Diagram nodes should explain meaningful concepts, and relationships should connect only explicitly supported concepts. Flowcharts must preserve the real order of operations; timelines must preserve chronology; tables must use consistent comparable columns.",
      "VISUAL ACCURACY: Never invent chart numbers, dates, labels, statistics, sources, causes, or relationships. Chart values must come from facts or examples already established in the chapter or supplied by the user. Label hypothetical teaching data as illustrative. Use a unit only when the chapter establishes it. A sourceNote may only name a source that is explicitly identified in the chapter or supplied by the user; never fabricate citations. If reliable numerical data is absent, use a concept diagram, flowchart, timeline, illustration, or table instead of a fake graph. Do not force a pie chart unless the categories form a complete whole.",
      'VISUAL OUTPUT FORMAT: after all chapter prose, write exactly one new line with ' + visualStartMarker + ', then one valid JSON object, then exactly one new line with ' + visualEndMarker + '. Never output a closing marker before the opening marker, never repeat either marker, and never put a backslash before a marker. The JSON object shape is {"visuals":[...]}. All objects support optional "subtitle","caption","sourceNote". Examples: bar/line/pie {"type":"bar","title":"...","subtitle":"...","caption":"...","unit":"...","labels":["...","..."],"values":[1,2]}; flowchart {"type":"flowchart","title":"...","steps":["...","..."]}; timeline {"type":"timeline","title":"...","events":[{"date":"...","title":"...","description":"..."}]}; table {"type":"table","title":"...","columns":["...","..."],"rows":[["...","..."]]}; diagram or illustration {"type":"diagram","title":"...","nodes":[{"label":"...","description":"..."},{"label":"...","description":"..."}],"relationships":[{"from":"...","to":"...","label":"..."}]}. Chart objects may include "unit" when factually known. Relationship endpoints must exactly match node labels. Use only these types: bar, line, pie, flowchart, timeline, table, diagram, illustration. If no visual is useful, output {"visuals":[]}. Keep all labels and captions concise, accurate, and in the manuscript natural mixed-language style.',
      "After the visual end marker, write a new line containing exactly " + summaryMarker + ", followed by a concise internal summary (2-4 sentences) primarily in Bengali. Preserve English technical terms, Arabic wording, mathematical symbols, names, and units in their correct forms. The marker and summary must not appear in the chapter prose."
    ].filter(Boolean).join("\n");

    const aiSettings = resolveAISettings(req.body?.apiKeys, req.body?.apiKey);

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

    let resumableContent = partialContent;
    let generatedText = "";
    let lastProgressAt = 0;
    let completed = false;
    let lastModelError: unknown = null;
    const maxTokenContinuationsPerProvider = 2;
    const maxTransientStreamRetriesPerProvider = 2;
    const emitProgress = (content: string, provider: AIProvider, fallback = false) => {
      if (clientDisconnected || res.writableEnded) return;
      res.write("data: " + JSON.stringify({ type: "progress", content, length: content.length, provider, ...(fallback ? { fallback: true } : {}) }) + "\n\n");
    };
    for (let providerIndex = 0; providerIndex < aiSettings.providers.length; providerIndex++) {
      const provider = aiSettings.providers[providerIndex];
      const providerKey = aiSettings.apiKeys[provider];
      if (!providerKey) continue;
      let tokenContinuationCount = 0;
      let transientStreamRetryCount = 0;
      let advanceToFallback = false;
      while (!completed && !clientDisconnected && !advanceToFallback) {
        generatedText = "";
        let finishReason = "";
        try {
          const prompt = buildChapterPrompt(resumableContent);
          if (provider === "gemini") {
            const stream = await withRetry(() => getGeminiClient(providerKey).models.generateContentStream({
              model: PROVIDER_MODELS.gemini, contents: prompt,
              config: { maxOutputTokens: 65536, thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } },
            }), 1);
            for await (const chunk of stream) {
              if (clientDisconnected) break;
              const reason = chunk.candidates?.[0]?.finishReason;
              if (reason) finishReason = String(reason);
              const chunkText = chunk.text ?? "";
              if (!chunkText) continue;
              generatedText += chunkText;
              const prose = getVisibleChapterDraft(generatedText, visualStartMarker, summaryMarker);
              if (Date.now() - lastProgressAt >= 350) {
                emitProgress(joinChapterContinuation(resumableContent, prose), provider);
                lastProgressAt = Date.now();
              }
            }
          } else {
            const isDeepSeek = provider === "deepseek";
            const endpoint = isDeepSeek ? "https://api.deepseek.com/chat/completions" : "https://api.openai.com/v1/responses";
            const payload = isDeepSeek ? {
              model: PROVIDER_MODELS.deepseek, messages: [{ role: "user", content: prompt }],
              thinking: { type: "enabled" }, reasoning_effort: "high", max_tokens: 393216, stream: true,
            } : {
              model: PROVIDER_MODELS.openai, input: prompt,
              reasoning: { effort: "high" }, max_output_tokens: 128000, stream: true,
            };
            const upstream = await fetch(endpoint, {
              method: "POST", headers: { Authorization: "Bearer " + providerKey, "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
            if (!upstream.ok) {
              const errorData = await readProviderResponse(upstream);
              throw getProviderError(upstream.status, getProviderMessage(errorData));
            }
            if (!upstream.body) throw new HttpError(502, provider + " did not return a stream.");
            const reader = upstream.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            let doneSignal = false;
            const consumeLine = (line: string) => {
              const current = line.trim();
              if (!current.startsWith("data:")) return;
              const data = current.slice(5).trim();
              if (data === "[DONE]") { doneSignal = true; return; }
              if (!data) return;
              let event: unknown;
              try { event = JSON.parse(data) as unknown; } catch { return; }
              if (typeof event !== "object" || event === null) return;
              const eventObject = event as Record<string, unknown>;
              let chunkText = "";
              if (provider === "openai") {
                if (eventObject.type === "response.output_text.delta" && typeof eventObject.delta === "string") {
                  chunkText = eventObject.delta;
                } else if (eventObject.type === "response.incomplete") {
                  const responseObject = eventObject.response as Record<string, unknown> | undefined;
                  const details = responseObject?.incomplete_details as Record<string, unknown> | undefined;
                  if (details?.reason === "max_output_tokens") finishReason = "length";
                } else if (eventObject.type === "response.failed" || eventObject.type === "error") {
                  const responseObject = eventObject.response as Record<string, unknown> | undefined;
                  const providerError = (responseObject?.error ?? eventObject.error) as Record<string, unknown> | undefined;
                  const status = typeof providerError?.status === "number" ? providerError.status : 502;
                  const message = typeof providerError?.message === "string" ? providerError.message : "OpenAI response stream failed.";
                  throw getProviderError(status, message);
                }
              } else {
                const choices = eventObject.choices;
                if (!Array.isArray(choices) || !choices.length) return;
                const choice = choices[0] as Record<string, unknown>;
                if (typeof choice.finish_reason === "string") finishReason = choice.finish_reason;
                const delta = choice.delta as Record<string, unknown> | undefined;
                chunkText = typeof delta?.content === "string" ? delta.content : "";
              }
              if (!chunkText) return;
              generatedText += chunkText;
              const prose = getVisibleChapterDraft(generatedText, visualStartMarker, summaryMarker);
              if (Date.now() - lastProgressAt >= 350) {
                emitProgress(joinChapterContinuation(resumableContent, prose), provider);
                lastProgressAt = Date.now();
              }
            };
            try {
              while (!doneSignal && !clientDisconnected) {
                const item = await reader.read();
                if (item.done) break;
                buffer += decoder.decode(item.value, { stream: true });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() ?? "";
                for (const line of lines) consumeLine(line);
              }
              if (buffer.trim()) consumeLine(buffer);
            } finally { reader.releaseLock(); }
          }
          if (clientDisconnected) break;
          const markerIndex = generatedText.indexOf(summaryMarker);
          if (["MAX_TOKENS", "length"].includes(finishReason) && markerIndex < 0) {
            const partialOutput = getVisibleChapterDraft(generatedText, visualStartMarker, summaryMarker).trim();
            if (!partialOutput) throw new HttpError(502, provider + " stopped at its output limit without chapter text.");
            resumableContent = joinChapterContinuation(resumableContent, partialOutput);
            if (resumableContent.length > 150000) throw new HttpError(502, "This chapter reached the safe resume size limit. Its saved text is preserved.");
            emitProgress(resumableContent, provider);
            lastProgressAt = Date.now();
            if (tokenContinuationCount < maxTokenContinuationsPerProvider) { tokenContinuationCount += 1; continue; }
            if (providerIndex < aiSettings.providers.length - 1) {
              console.warn(provider + " reached its output limit repeatedly; switching to " + aiSettings.providers[providerIndex + 1] + ".");
              advanceToFallback = true;
              break;
            }
            throw new HttpError(502, "The chapter reached the model output limit repeatedly. Its latest text is saved; choose Continue Writing to resume safely.");
          }
          completed = true;
          break;
        } catch (providerError) {
          lastModelError = providerError;
          const partialOutput = getVisibleChapterDraft(generatedText, visualStartMarker, summaryMarker);
          if (partialOutput.trim()) {
            resumableContent = joinChapterContinuation(resumableContent, partialOutput);
            if (resumableContent.length > 150000) throw new HttpError(502, "This chapter reached the safe resume size limit. Its saved text is preserved.");
            emitProgress(resumableContent, provider);
            lastProgressAt = Date.now();
          }

          // A 503/UNAVAILABLE stream can fail after returning useful text. Resume from
          // the saved checkpoint and retry the same Free Mode provider before stopping.
          if (isModelOverloaded(providerError) && !isDailyQuotaError(providerError) &&
              transientStreamRetryCount < maxTransientStreamRetriesPerProvider && !clientDisconnected) {
            transientStreamRetryCount += 1;
            const delayMs = 1400 * Math.pow(2, transientStreamRetryCount - 1) + Math.floor(Math.random() * 500);
            console.warn(provider + " stream was temporarily unavailable; resuming saved text and retrying (" +
              transientStreamRetryCount + "/" + maxTransientStreamRetriesPerProvider + ").");
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            continue;
          }

          if (!isProviderFallbackError(providerError) || providerIndex === aiSettings.providers.length - 1) throw providerError;
          const nextProvider = aiSettings.providers[providerIndex + 1];
          console.warn(provider + " failed while streaming; continuing saved text with " + nextProvider + ".");
          emitProgress(resumableContent, nextProvider, true);
          advanceToFallback = true;
        }
      }
      if (completed || clientDisconnected) break;
      if (!advanceToFallback) break;
    }
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }

    if (clientDisconnected) {
      if (!res.writableEnded) res.end();
      return;
    }

    if (!completed) {
      throw lastModelError ?? new HttpError(503, "All configured AI providers are temporarily unavailable. Your chapter progress is saved.");
    }

    const markerIndex = generatedText.indexOf(summaryMarker);
    const generatedChapterText = markerIndex >= 0 ? generatedText.slice(0, markerIndex) : generatedText;
    const extractedVisuals = extractGeneratedVisuals(generatedChapterText, visualStartMarker, visualEndMarker);
    const summary = markerIndex >= 0 ? generatedText.slice(markerIndex + summaryMarker.length).trim() : "";
    const content = joinChapterContinuation(resumableContent, extractedVisuals.content).trim();

    if (!content) {
      res.write("data: " + JSON.stringify({ type: "error", error: "Empty response received from model." }) + "\n\n");
      res.end();
      return;
    }

    const safeSummary = summary || content.slice(-1600);
    res.write("data: " + JSON.stringify({ type: "result", data: { content, summary: safeSummary, visuals: extractedVisuals.visuals } }) + "\n\n");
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
    const distDir = process.env.AETHERSCRIBE_DIST_DIR || path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  // Return JSON errors for malformed API requests instead of Express' HTML error page.
  app.use((error: unknown, _req: Request, res: Response, next: (error?: unknown) => void) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const status = error instanceof SyntaxError ? 400 : extractErrorStatus(error);
    const message = error instanceof SyntaxError
      ? "The request body contains invalid JSON."
      : extractErrorMessage(error);
    res.status(status).json({ error: message });
  });

  app.listen(port, process.env.HOST || "0.0.0.0", () => {
    console.log(`AetherScribe server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
