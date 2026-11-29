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

const MODEL_NAME = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";

type AIProvider = "gemini" | "openai-compatible";
interface ResolvedAISettings { provider: AIProvider; apiKey: string; model: string; baseUrl?: string; }


function getGeminiClient(apiKeyOverride?: string): GoogleGenAI {
  const apiKey = (apiKeyOverride || process.env.GEMINI_API_KEY)?.trim();
  if (!apiKey || apiKey === "PLACEHOLDER_API_KEY") {
    throw new HttpError(
      500,
      "GEMINI_API_KEY is not configured. Please set it in Settings > Secrets."
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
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

function resolveAISettings(raw: unknown): ResolvedAISettings {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (input.provider !== undefined && input.provider !== "gemini" && input.provider !== "openai-compatible") {
    throw new HttpError(400, "Choose a supported AI provider in AI Settings.");
  }
  const provider = input.provider === "openai-compatible" ? "openai-compatible" : "gemini";
  const apiKey = typeof input.apiKey === "string" && input.apiKey.trim()
    ? input.apiKey.trim().slice(0, 500)
    : (provider === "gemini" ? process.env.GEMINI_API_KEY?.trim() || "" : "");
  const model = typeof input.model === "string" && input.model.trim()
    ? input.model.trim().slice(0, 200)
    : (provider === "gemini" ? MODEL_NAME : "");

  if (!apiKey || apiKey === "PLACEHOLDER_API_KEY") {
    throw new HttpError(400, "Add your API key in AI Settings before generating a book.");
  }
  if (!model) {
    throw new HttpError(400, "Enter a valid model ID in AI Settings.");
  }

  if (provider === "gemini") {
    return { provider, apiKey, model };
  }

  const rawBaseUrl = typeof input.baseUrl === "string" ? input.baseUrl.trim() : "";
  if (!rawBaseUrl) throw new HttpError(400, "Enter the API Base URL for your OpenAI-compatible provider.");
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawBaseUrl);
  } catch {
    throw new HttpError(400, "The API Base URL is not a valid URL.");
  }
  const appIsLocal = process.env.NODE_ENV !== "production" || ["127.0.0.1", "::1", "localhost"].includes(process.env.HOST || "");
  const isLocalHttp = parsedUrl.protocol === "http:" && appIsLocal &&
    ["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname);
  if (parsedUrl.protocol !== "https:" && !isLocalHttp) {
    throw new HttpError(400, "Hosted AI providers must use HTTPS. HTTP is allowed only for localhost model servers.");
  }
  if (parsedUrl.search || parsedUrl.hash) {
    throw new HttpError(400, "The API Base URL must not contain query parameters or a URL fragment.");
  }
  if (parsedUrl.username || parsedUrl.password) {
    throw new HttpError(400, "Do not put credentials inside the API Base URL. Use the API Key field.");
  }
  const baseUrl = parsedUrl.toString().replace(/\/+$/, "");
  return { provider, apiKey, model, baseUrl };
}

async function generateProviderText(
  settings: ResolvedAISettings,
  prompt: string,
  responseSchema?: unknown
): Promise<string> {
  if (settings.provider === "gemini") {
    const ai = getGeminiClient(settings.apiKey);
    const response = await withRetry(() => ai.models.generateContent({
      model: settings.model,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        ...(responseSchema ? { responseSchema: responseSchema as never } : {}),
      },
    }));
    return (response.text ?? "").trim();
  }

  const endpoint = settings.baseUrl!.endsWith("/chat/completions")
    ? settings.baseUrl!
    : `${settings.baseUrl}/chat/completions`;
  const payload = await withRetry(async () => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${settings.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: settings.model,
        messages: [
          { role: "system", content: "You are AetherScribe, a professional book-writing assistant. Return only valid JSON. Do not wrap it in Markdown fences." },
          { role: "user", content: prompt },
        ],
        temperature: 0.7,
        max_tokens: 8192,
      }),
    });
    const raw = await response.text();
    let data: Record<string, unknown> = {};
    try { data = raw ? JSON.parse(raw) as Record<string, unknown> : {}; } catch { /* provider may return plain text */ }
    if (!response.ok) {
      const errorObject = data.error as { message?: string } | undefined;
      const message = typeof errorObject?.message === "string"
        ? errorObject.message
        : (raw.slice(0, 500) || response.statusText);
      throw new HttpError(response.status, `AI provider error (${response.status}): ${message}`);
    }
    return data;
  });

  const choices = payload.choices as Array<{ message?: { content?: unknown } }> | undefined;
  const content = choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (part && typeof part === "object" && "text" in part) return String((part as { text: unknown }).text);
      return "";
    }).join("").trim();
  }
  throw new HttpError(502, "The AI provider returned an empty response. Check the model ID and provider compatibility.");
}

function isDailyQuotaError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    msg.includes("GenerateRequestsPerDay") ||
    msg.includes("PerDay") ||
    msg.includes("limit exceeded on Free Tier")
  );
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const status = extractErrorStatus(error);
      const isRetryable =
        (status === 500 || status === 503 || (status === 429 && !isDailyQuotaError(error)));
      if (!isRetryable || attempt === maxRetries) {
        throw error;
      }
      const delayMs = 500 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function extractErrorStatus(error: unknown): number {
  if (error instanceof HttpError) {
    return error.status;
  }
  if (typeof error === "object" && error !== null) {
    const err = error as { status?: unknown; statusCode?: unknown };
    if (typeof err.status === "number") return err.status;
    if (typeof err.statusCode === "number") return err.statusCode;
  }
  return 500;
}

function extractErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const status = extractErrorStatus(error);

  if (status === 429 || raw.includes("RESOURCE_EXHAUSTED")) {
    return "The selected AI provider rate limit or quota was reached. Check your provider dashboard and billing/quota settings.";
  }
  if (status === 401 || status === 403 || raw.includes("PERMISSION_DENIED") || raw.includes("API_KEY_INVALID")) {
    return "The API key was rejected or does not have permission for this model. Check the provider, key and model ID in AI Settings.";
  }

  // Unwrap nested JSON error messages returned by the SDK if present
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
    // Not a JSON-wrapped error string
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
app.use(express.json({ limit: "1mb" }));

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
  res.json({ ok: true, app: "AetherScribe", model: MODEL_NAME, apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY) });
});

app.post("/api/ai/test", async (req: Request, res: Response) => {
  try {
    const settings = resolveAISettings(req.body?.aiSettings);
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
    const aiSettings = resolveAISettings(req.body?.aiSettings);
    const prompt = `Act as a world-class literary editor at a major publishing house. A client wants a professional book on: "${topic}".

Editorial Brief:
- Writing Tone: ${tone}
- Target Audience: ${targetAudience}
- Exact Chapter Count: ${chapterCount} chapters
${customNote ? `- Additional Style Direction: ${customNote}` : ""}

Tasks:
1. Detect the primary language of the input (Bengali, English, etc.).
2. Design a deep, meaningful book structure in that same language, tailored to the requested writing tone and audience.
3. Use a sophisticated, evocative title that fits the tone.
4. The author name MUST be "Najim" (or "নাজিম" if the detected language is Bengali).
5. Return EXACTLY ${chapterCount} chapter titles with a cohesive, useful progression.
6. Ensure the book can be developed as a complete, publishable manuscript.

Output valid JSON only. All content must be in the detected language.`;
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

    const parsed = parseModelJson(text);
    res.json(parsed);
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
    const language =
      typeof rawLanguage === "string" && rawLanguage.trim()
        ? rawLanguage.trim().slice(0, 100)
        : "English";
    const prevSummary =
      typeof rawPrevSummary === "string" ? rawPrevSummary.trim().slice(0, 4000) : "";
    const tone = normalizeTone(req.body?.tone);
    const targetAudience = normalizeAudience(req.body?.targetAudience);
    const customNote = normalizeCustomNote(req.body?.customNote);

    const prompt = `Write a professional, human-sounding literary chapter for the book "${bookTitle}".
  Chapter Title: "${chapterTitle}"
  Language: ${language}

  Editorial Brief:
  - Writing Tone: ${tone} (maintain this voice consistently throughout the chapter)
  - Target Audience: ${targetAudience} (calibrate vocabulary, pacing, and depth accordingly)
  ${customNote ? `- Additional Style Direction: ${customNote}` : ""}

  Critical Writing Rules:
  - DO NOT use AI clichés like "In the world of...", "Fast forward to...", "In conclusion...", or "It is important to note...".
  - Use sensory details, metaphors, and natural conversational or narrative flow appropriate for the "${tone}" tone.
  - If writing in Bengali, use "Sadhu-Cholit" mix appropriate for modern literature (Shuddho).
  - Show, don't just tell.
  - Length: Minimum 1000 words.
  - Structure with varied paragraph lengths.
  
  ${prevSummary ? `Continuity from previous events: ${prevSummary}` : ""}
  
  Provide JSON with 'content' (the chapter text) and 'summary' (brief internal context for the next chapter).`;

    const aiSettings = resolveAISettings(req.body?.aiSettings);

    if (aiSettings.provider === "openai-compatible") {
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
      try {
        const raw = await generateProviderText(aiSettings, prompt);
        const parsed = parseModelJson<{ content: string; summary: string }>(raw);
        if (!parsed.content || !parsed.summary) throw new HttpError(502, "The model response did not include chapter content and continuity summary.");
        res.write(`data: ${JSON.stringify({ type: "progress", length: parsed.content.length })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: "result", data: parsed })}\n\n`);
        res.end();
      } catch (error) {
        res.write(`data: ${JSON.stringify({ type: "error", error: extractErrorMessage(error) })}\n\n`);
        res.end();
      }
      return;
    }

    const ai = getGeminiClient(aiSettings.apiKey);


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

    const stream = await withRetry(() =>
      ai.models.generateContentStream({
        model: aiSettings.model,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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
      })
    );

    let fullText = "";
    for await (const chunk of stream) {
      if (clientDisconnected) break;
      const chunkText = chunk.text ?? "";
      if (chunkText) {
        fullText += chunkText;
        res.write(`data: ${JSON.stringify({ type: "progress", length: fullText.length })}\n\n`);
      }
    }

    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }

    if (clientDisconnected) {
      if (!res.writableEnded) res.end();
      return;
    }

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

  app.listen(port, process.env.HOST || "0.0.0.0", () => {
    console.log(`AetherScribe server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
