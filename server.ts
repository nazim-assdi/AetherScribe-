import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express from "express";
import type { Request, Response } from "express";
import { GoogleGenAI, Type } from "@google/genai";

if (!process.env.GEMINI_API_KEY) {
  dotenv.config({ path: ".env.local" });
  dotenv.config();
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Keep the model selected by the app; an outdated environment variable must not override it.
const MODEL_NAME = "gemini-3.8-flash";

interface ResolvedAISettings { model: string; apiKey: string; }
class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function getGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aetherscribe-build" } },
  });
}

function resolveAISettings(rawApiKey: unknown): ResolvedAISettings {
  const apiKey = typeof rawApiKey === "string" ? rawApiKey.trim() : "";
  if (!apiKey || apiKey.length < 20 || apiKey.length > 256) {
    throw new HttpError(400, "Add a valid Gemini API key in AetherScribe Settings.");
  }
  return { model: MODEL_NAME, apiKey };
}

async function generateProviderText(
  settings: ResolvedAISettings,
  prompt: string,
  responseSchema?: unknown
): Promise<string> {
  const ai = getGeminiClient(settings.apiKey);
  const response = await withModelFallback(settings, (model) => ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      ...(responseSchema ? { responseSchema: responseSchema as never } : {}),
    },
  }));
  return (response.text ?? "").trim();
}

function isDailyQuotaError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error ?? "")).toLowerCase();
  return (
    message.includes("generaterequestsperday") ||
    message.includes("perday") ||
    message.includes("limit exceeded on free tier") ||
    message.includes("daily request quota")
  );
}

function isModelOverloaded(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const status = extractErrorStatus(error);
  return status === 503 ||
    (status === 429 && !isDailyQuotaError(error)) ||
    /high demand|temporarily overloaded|service unavailable|\bUNAVAILABLE\b/i.test(message);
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
  if (/\b503\b|high demand|temporarily overloaded|\bUNAVAILABLE\b/i.test(message)) return 503;
  if (/\b429\b|RESOURCE_EXHAUSTED/i.test(message)) return 429;
  return 500;
}

async function withModelFallback<T>(
  settings: ResolvedAISettings,
  operation: (model: string) => Promise<T>
): Promise<T> {
  try {
    return await withRetry(() => operation(settings.model));
  } catch (primaryError) {
    if (!isModelOverloaded(primaryError)) throw primaryError;
    const fallbackModels = ["gemini-3.6-flash"];
    let lastError: unknown = primaryError;
    for (const fallbackModel of fallbackModels) {
      try {
        console.warn("Primary Gemini model is at capacity; trying fallback model:", fallbackModel);
        return await withRetry(() => operation(fallbackModel), 2);
      } catch (fallbackError) {
        lastError = fallbackError;
        if (!isModelOverloaded(fallbackError)) throw fallbackError;
      }
    }
    throw new HttpError(
      503,
      "Gemini is temporarily at capacity on the primary and fallback models. Your manuscript progress is saved; please use Continue Writing to retry shortly."
    );
  }
}

function redactSecrets(value: string): string {
  return value
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[redacted]");
}

function extractErrorMessage(error: unknown): string {
  const raw = redactSecrets(error instanceof Error ? error.message : String(error ?? ""));
  const status = extractErrorStatus(error);

  if (status === 503 || isModelOverloaded(error)) {
    return "Gemini is temporarily experiencing high demand. AetherScribe retried the primary model and its fallback, but both are currently busy. Your saved writing progress is safe; choose Continue Writing to retry.";
  }
  if (status === 429 || raw.includes("RESOURCE_EXHAUSTED")) {
    if (isDailyQuotaError(error)) {
      return "The Gemini daily request quota has been reached for this API key. Your saved writing progress is safe; check your Google AI Studio quota or billing settings before continuing.";
    }
    return "Gemini is temporarily rate-limiting this API key. AetherScribe retried and checked the fallback model; please try again shortly.";
  }
  if (status === 401 || status === 403 || raw.includes("PERMISSION_DENIED") || raw.includes("API_KEY_INVALID")) {
    return "Gemini rejected this API key. Check that it was created in Google AI Studio and that the Gemini API is enabled for its Google Cloud project.";
  }

  try {
    const outer = JSON.parse(raw) as { error?: { message?: string } };
    const innerRaw = outer?.error?.message;
    if (typeof innerRaw === "string") {
      try {
        const inner = JSON.parse(innerRaw) as { error?: { message?: string } };
        if (inner?.error?.message) return redactSecrets(inner.error.message);
      } catch {
        return redactSecrets(innerRaw);
      }
    }
  } catch {
    // Not a JSON-wrapped error string.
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
  res.json({ ok: true, app: "AetherScribe", model: MODEL_NAME, apiKeyMode: "per-user" });
});

app.post("/api/ai/test", async (req: Request, res: Response) => {
  try {
    const settings = resolveAISettings(req.body?.apiKey);
    const text = await generateProviderText(
      settings,
      'Return this exact JSON object: {"ok": true, "message": "AI connection is ready."}',
      {
        type: Type.OBJECT,
        properties: { ok: { type: Type.BOOLEAN }, message: { type: Type.STRING } },
        required: ["ok", "message"],
      }
    );
    const result = parseModelJson<{ ok: boolean; message?: string }>(text);
    if (!result.ok) throw new HttpError(502, "The AI provider responded, but its test response was not valid.");
    res.json({ ok: true, model: settings.model, message: result.message || "Connection successful." });
  } catch (error) {
    const status = extractErrorStatus(error);
    res.status(status).json({ error: extractErrorMessage(error) });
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
    const aiSettings = resolveAISettings(req.body?.apiKey);
    const prompt = `Act as a world-class Bengali-language book editor at a major publishing house. Create a professional book about: "${topic}".

MANDATORY LANGUAGE REQUIREMENT:
- Write the entire manuscript in Bengali (বাংলা) only, regardless of the language used in the topic or instructions.
- All book titles, chapter titles, genre labels, descriptions, and other reader-facing text MUST be written in natural Bengali script.
- Do not write English sentences or transliterated Banglish. Use English words only when a technical or proper term has no natural Bengali equivalent, and explain it in Bengali.
- Use standard modern Bengali (প্রমিত চলিত বাংলা), with clear, polished phrasing suitable for Bangladeshi readers.

Editorial Brief:
- Writing Tone: ${tone}
- Target Audience: ${targetAudience}
- Exact Chapter Count: ${chapterCount} chapters
${customNote ? `- Additional Style Direction: ${customNote}` : ""}

Tasks:
1. Design a deep, meaningful Bengali book structure tailored to the requested writing tone and audience.
2. Create a sophisticated, evocative Bengali title that fits the tone.
3. The author name MUST be "নাজিম".
4. Return EXACTLY ${chapterCount} Bengali chapter titles with a cohesive, useful progression.
5. Ensure the outline can be developed as a complete, publishable Bengali manuscript.

Output valid JSON only. Every reader-facing string value in the JSON must be in Bengali. Set the language field to "Bengali".`;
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
    const language = "Bengali";
    const prevSummary = typeof rawPrevSummary === "string" ? rawPrevSummary.trim().slice(0, 4000) : "";
    const partialContent = typeof rawPartialContent === "string" ? rawPartialContent.slice(0, 150000) : "";
    const tone = normalizeTone(req.body?.tone);
    const targetAudience = normalizeAudience(req.body?.targetAudience);
    const customNote = normalizeCustomNote(req.body?.customNote);
    const summaryMarker = "[[AETHER_SUMMARY]]";

    const buildChapterPrompt = (savedContent: string) => [
      'Write a professional, human-sounding literary chapter for the book "' + bookTitle + '".',
      'Chapter Title: "' + chapterTitle + '"',
      "Language: Bengali (বাংলা). This is mandatory and must never be changed.",
      "",
      "Editorial Brief:",
      "- Writing Tone: " + tone + " (maintain this voice consistently throughout the chapter)",
      "- Target Audience: " + targetAudience + " (calibrate vocabulary, pacing, and depth accordingly)",
      customNote ? "- Additional Style Direction: " + customNote : "",
      "",
      "Critical Writing Rules:",
      '- DO NOT use AI clichés like "In the world of...", "Fast forward to...", "In conclusion...", or "It is important to note...".',
      '- Use sensory details, metaphors, and natural conversational or narrative flow appropriate for the "' + tone + '" tone.',
      "- Write every sentence in natural, standard modern Bengali (প্রমিত চলিত বাংলা), using Bengali script. Do not switch to English or Banglish, even if the topic, book title, or source material is in English.",
      "- Keep explanations, examples, quotations, headings, and the internal continuation summary in Bengali. Translate the meaning of English source material into fluent Bengali rather than copying English sentences.",
      "- Use clear Bangladesh-appropriate Bengali vocabulary and correct spelling. Avoid archaic সাধুভাষা unless a quotation genuinely requires it.",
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
      "After the complete Bengali chapter prose, write a new line containing exactly " + summaryMarker + ", followed by a concise internal summary (2-4 sentences) written in Bengali for the next chapter. The marker and summary must not appear in the chapter prose."
    ].filter(Boolean).join("\n");

    const aiSettings = resolveAISettings(req.body?.apiKey);
    const ai = getGeminiClient(aiSettings.apiKey);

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

    const modelSequence = [aiSettings.model, "gemini-3.6-flash"];
    let resumableContent = partialContent;
    let generatedText = "";
    let lastProgressAt = 0;
    let completed = false;
    let lastModelError: unknown = null;
    const maxTokenContinuationsPerModel = 2;

    const emitProgress = (content: string, model: string, fallback = false) => {
      if (clientDisconnected || res.writableEnded) return;
      res.write("data: " + JSON.stringify({
        type: "progress",
        content,
        length: content.length,
        model,
        ...(fallback ? { fallback: true } : {}),
      }) + "\n\n");
    };

    for (let modelIndex = 0; modelIndex < modelSequence.length; modelIndex++) {
      const model = modelSequence[modelIndex];
      let tokenContinuationCount = 0;
      let advanceToFallback = false;

      while (!completed && !clientDisconnected && !advanceToFallback) {
        generatedText = "";
        let finishReason = "";

        try {
          const stream = await withRetry(() =>
            ai.models.generateContentStream({
              model,
              contents: buildChapterPrompt(resumableContent),
              config: {},
            })
          );

          for await (const chunk of stream) {
            if (clientDisconnected) break;
            const candidateReason = chunk.candidates?.[0]?.finishReason;
            if (candidateReason) finishReason = String(candidateReason);

            const chunkText = chunk.text ?? "";
            if (!chunkText) continue;

            generatedText += chunkText;
            const markerIndex = generatedText.indexOf(summaryMarker);
            const generatedChapterText = markerIndex >= 0 ? generatedText.slice(0, markerIndex) : generatedText;
            const now = Date.now();

            if (now - lastProgressAt >= 350) {
              emitProgress(joinChapterContinuation(resumableContent, generatedChapterText), model);
              lastProgressAt = now;
            }
          }

          if (clientDisconnected) break;

          const markerIndex = generatedText.indexOf(summaryMarker);
          if (finishReason.toUpperCase() === "MAX_TOKENS" && markerIndex < 0) {
            const partialOutput = generatedText.trim();
            if (!partialOutput) {
              throw new HttpError(502, "Gemini stopped at its output limit without returning chapter text.");
            }

            resumableContent = joinChapterContinuation(resumableContent, partialOutput);
            if (resumableContent.length > 150000) {
              throw new HttpError(502, "This chapter has reached the safe resume size limit. Its saved text is preserved; continue in a new chapter or shorten the chapter brief.");
            }

            emitProgress(resumableContent, model);
            lastProgressAt = Date.now();

            if (tokenContinuationCount < maxTokenContinuationsPerModel) {
              tokenContinuationCount += 1;
              continue;
            }

            if (modelIndex < modelSequence.length - 1) {
              console.warn("Chapter reached the model output limit repeatedly; continuing with fallback:", modelSequence[modelIndex + 1]);
              advanceToFallback = true;
              break;
            }

            throw new HttpError(
              502,
              "The chapter reached the model output limit repeatedly. Its latest text is saved; choose Continue Writing to resume safely."
            );
          }

          completed = true;
          break;
        } catch (modelError) {
          lastModelError = modelError;
          if (!isModelOverloaded(modelError) || modelIndex === modelSequence.length - 1) throw modelError;

          const markerIndex = generatedText.indexOf(summaryMarker);
          const partialOutput = markerIndex >= 0 ? generatedText.slice(0, markerIndex) : generatedText;
          resumableContent = joinChapterContinuation(resumableContent, partialOutput);
          console.warn("Gemini model overloaded; continuing saved chapter with fallback:", modelSequence[modelIndex + 1]);
          emitProgress(resumableContent, modelSequence[modelIndex + 1], true);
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
      throw lastModelError ?? new HttpError(503, "Gemini is temporarily unavailable. Your chapter progress is saved.");
    }

    const markerIndex = generatedText.indexOf(summaryMarker);
    const generatedChapterText = markerIndex >= 0 ? generatedText.slice(0, markerIndex) : generatedText;
    const summary = markerIndex >= 0 ? generatedText.slice(markerIndex + summaryMarker.length).trim() : "";
    const content = joinChapterContinuation(resumableContent, generatedChapterText).trim();

    if (!content) {
      res.write("data: " + JSON.stringify({ type: "error", error: "Empty response received from model." }) + "\n\n");
      res.end();
      return;
    }

    const safeSummary = summary || content.slice(-1600);
    res.write("data: " + JSON.stringify({ type: "result", data: { content, summary: safeSummary } }) + "\n\n");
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
