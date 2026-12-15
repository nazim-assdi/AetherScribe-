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

const MODEL_NAME = "gemini-4-hydrogen";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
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
    return "Gemini API quota exceeded for the free tier (20 requests/day). Please wait for the quota to reset or select a billing-enabled API key in Settings > Secrets.";
  }
  if (status === 403 || raw.includes("PERMISSION_DENIED") || raw.includes("API_KEY_INVALID")) {
    return "Your Gemini API key is invalid or lacks permission. Please verify it in Settings > Secrets.";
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
app.use(express.json({ limit: "2mb" }));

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
    const mathMode = normalizeMathMode(req.body?.mathMode);
    const ai = getGeminiClient();

    const response = await withRetry(() =>
      ai.models.generateContent({
        model: MODEL_NAME,
        contents: `Act as a world-class literary editor at a major publishing house. A client wants a professional book on: "${topic}".

    Editorial Brief:
    - Writing Tone: ${tone}
    - Target Audience: ${targetAudience}
    - Exact Chapter Count: ${chapterCount} chapters
    - Math & Equation Mode: ${mathMode}
    - Math outline policy: ${MATH_MODE_INSTRUCTIONS[mathMode]}
    ${customNote ? `- Additional Style Direction: ${customNote}` : ""}

    Tasks:
    1. Detect the primary language of the input (Bengali, English, etc.).
    2. Design a deep, meaningful book structure in that same language tailored to the requested writing tone ("${tone}") and target audience ("${targetAudience}").
    3. The title must be sophisticated, evocative, and reflect the "${tone}" tone.
    4. The author name MUST be "Najim" (or "নাজিম" if the detected language is Bengali).
    5. Table of contents must have EXACTLY ${chapterCount} chapters with a cohesive narrative arc (Introduction, Development, Deep Insight, Conclusion) suited to the requested tone and audience.

    Output JSON only. All content must be in the detected language.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              author: { type: Type.STRING },
              genre: { type: Type.STRING },
              tableOfContents: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              language: { type: Type.STRING },
            },
            required: ["title", "author", "genre", "tableOfContents", "language"],
          },
        },
      })
    );

    const text = (response.text ?? "").trim();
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
    const mathMode = normalizeMathMode(req.body?.mathMode);

    const prompt = `Write a professional, human-sounding literary chapter for the book "${bookTitle}".
  Chapter Title: "${chapterTitle}"
  Language: ${language}

  Editorial Brief:
  - Writing Tone: ${tone} (maintain this voice consistently throughout the chapter)
  - Target Audience: ${targetAudience} (calibrate vocabulary, pacing, and depth accordingly)
  ${customNote ? `- Additional Style Direction: ${customNote}` : ""}

  Mathematical Accuracy & Presentation:
  - Selected Math Mode: ${mathMode}
  - Mode instructions: ${MATH_MODE_INSTRUCTIONS[mathMode]}
  - Universal rules:
  - ${UNIVERSAL_MATH_RULES}

  Critical Writing Rules:
  - DO NOT use AI clichés like "In the world of...", "Fast forward to...", "In conclusion...", or "It is important to note...".
  - Use sensory details, metaphors, and natural conversational or narrative flow appropriate for the "${tone}" tone.
  - If writing in Bengali, use "Sadhu-Cholit" mix appropriate for modern literature (Shuddho).
  - Show, don't just tell.
  - Length: Minimum 1000 words.
  - Structure with varied paragraph lengths.
  
  ${prevSummary ? `Continuity from previous events: ${prevSummary}` : ""}
  
  Provide JSON with 'content' (the chapter text) and 'summary' (brief internal context for the next chapter).`;

    const ai = getGeminiClient();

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
        model: MODEL_NAME,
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
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`AetherScribe server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
