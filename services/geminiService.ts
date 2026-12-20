import { BookConfig, ChapterPlan, OutputLanguage } from "../types";
import { getSavedGeminiApiKey } from "./apiKeyStore";

export interface BookStructureResponse {
  title: string;
  author: string;
  genre: string;
  subtitle: string;
  bookPromise: string;
  centralQuestion: string;
  chapterPlans: ChapterPlan[];
  tableOfContents: string[];
  language: string;
}

export interface ChapterContentResponse {
  content: string;
  summary: string;
}

export interface BookInsightsResponse {
  title: string;
  author: string;
  genre: string;
  tableOfContents: string[];
  language: string;
  content: string;
  summary: string;
}

type ProgressCallback = (partialText: string) => void;

async function buildApiHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const apiKey = await getSavedGeminiApiKey();
  if (apiKey) headers["X-Gemini-API-Key"] = apiKey;
  return headers;
}

export interface ChapterGenerationContext {
  genre?: string;
  chapterNumber?: number;
  totalChapters?: number;
  nextChapterTitle?: string;
  chapterPlan?: ChapterPlan;
}

async function parseErrorResponse(response: Response): Promise<string> {
  let providerMessage = "";
  try {
    const data = (await response.json()) as { error?: string; message?: string };
    providerMessage = data?.error || data?.message || "";
  } catch {
    // Fall back to the HTTP status when the response body is not JSON.
  }
  const lower = providerMessage.toLowerCase();
  const dailyQuota = /generateRequestsPerDay|requestsPerDay|per\s+day|daily\s+(request|quota|limit)|spend\s+cap|prepay\s+balance|insufficient\s+funds/.test(lower);
  if (dailyQuota) {
    return "Your Gemini daily quota or project spending limit has been reached. Check Usage, Rate Limits and Billing in Google AI Studio. Completed chapters are saved.";
  }
  if (response.status === 503 || response.status === 502 || response.status === 529 || /overload|temporarily unavailable|high demand|try again later|decode_preempted|service unavailable/.test(lower)) {
    return "Gemini is temporarily at capacity. AetherScribe retried and attempted its fallback model. Your completed chapters are safe; use Continue to retry the unfinished chapter.";
  }
  if (response.status === 429 || /rate.?limit|resource_exhausted|too many requests/.test(lower)) {
    return "Gemini is rate-limiting this project. This may be a short request limit rather than a daily quota. Check the Rate Limits page in Google AI Studio, then continue when the limit resets.";
  }
  if (response.status === 401 || response.status === 403 || /api key|unauthorized|permission denied/.test(lower)) {
    return "Gemini API key was rejected or lacks permission. Open Settings, update your API key, and try again.";
  }
  if (response.status >= 500) {
    return providerMessage || "The AI service encountered a temporary server error. Your saved chapters are safe; please retry.";
  }
  return providerMessage || `Request failed (HTTP ${response.status}). Please check your input and try again.`;
}

class StreamingJsonStringFieldReader {
  private inKey = false;
  private key = "";
  private keyEscaped = false;
  private awaitingColon = false;
  private awaitingValueQuote = false;
  private inValue = false;
  private valueEscaped = false;
  private unicodeRemaining = 0;
  private unicodeBuffer = "";
  private value = "";

  constructor(private readonly field: string) {}

  push(chunk: string): string | null {
    let changed = false;
    for (let index = 0; index < chunk.length; index += 1) {
      const character = chunk[index];

      if (this.inValue) {
        if (this.unicodeRemaining > 0) {
          this.unicodeBuffer += character;
          this.unicodeRemaining -= 1;
          if (this.unicodeRemaining === 0) {
            if (/^[0-9a-fA-F]{4}$/.test(this.unicodeBuffer)) {
              this.value += String.fromCharCode(parseInt(this.unicodeBuffer, 16));
            } else {
              this.value += "\\u" + this.unicodeBuffer;
            }
            this.unicodeBuffer = "";
            changed = true;
          }
          continue;
        }

        if (this.valueEscaped) {
          this.valueEscaped = false;
          if (character === "u") {
            this.unicodeRemaining = 4;
            this.unicodeBuffer = "";
          } else {
            const escapes: Record<string, string> = {
              '"': '"', "\\": "\\", "/": "/",
              b: "\b", f: "\f", n: "\n", r: "\r", t: "\t",
            };
            this.value += escapes[character] ?? character;
            changed = true;
          }
          continue;
        }

        if (character === "\\") {
          this.valueEscaped = true;
        } else if (character === '"') {
          this.inValue = false;
        } else {
          this.value += character;
          changed = true;
        }
        continue;
      }

      if (this.awaitingValueQuote) {
        if (/\s/.test(character)) continue;
        this.awaitingValueQuote = false;
        if (character === '"') {
          this.inValue = true;
          continue;
        }
      }

      if (this.awaitingColon) {
        if (/\s/.test(character)) continue;
        this.awaitingColon = false;
        if (character === ":") {
          this.awaitingValueQuote = true;
          continue;
        }
      }

      if (this.inKey) {
        if (this.keyEscaped) {
          this.key += character;
          this.keyEscaped = false;
        } else if (character === "\\") {
          this.keyEscaped = true;
        } else if (character === '"') {
          this.inKey = false;
          this.awaitingColon = this.key === this.field;
        } else {
          this.key += character;
        }
        continue;
      }

      if (character === '"') {
        this.inKey = true;
        this.key = "";
        this.keyEscaped = false;
      }
    }

    return changed ? this.value : null;
  }
}
async function readStreamingJson<T>(
  response: Response,
  onProgress?: ProgressCallback
): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream") || !response.body) {
    return (await response.json()) as T;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let contentReader = new StreamingJsonStringFieldReader("content");
  let finalResult: T | null = null;
  let lastProgressAt = 0;
  let hasPublishedProgress = false;

  const consumeEvent = (rawEvent: string) => {
    for (const line of rawEvent.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const payloadText = line.slice(5).trim();
      if (!payloadText) continue;

      const payload = JSON.parse(payloadText) as
        | { type: "delta"; text: string }
        | { type: "progress"; length: number }
        | { type: "reset" }
        | { type: "result"; data: T }
        | { type: "error"; error: string };

      if (payload.type === "error") {
        throw new Error(payload.error || "Generation failed.");
      }
      if (payload.type === "reset") {
        contentReader = new StreamingJsonStringFieldReader("content");
        lastProgressAt = 0;
        hasPublishedProgress = false;
        onProgress?.("");
      } else if (payload.type === "delta") {
        const partialContent = contentReader.push(payload.text);
        if (partialContent !== null) {
          const now = Date.now();
          // Limit React updates while keeping the live writing preview responsive.
          if (!hasPublishedProgress || now - lastProgressAt >= 160) {
            onProgress?.(partialContent);
            lastProgressAt = now;
            hasPublishedProgress = true;
          }
        }
      } else if (payload.type === "result") {
        finalResult = payload.data;
        const resultContent = (payload.data as { content?: unknown } | null)?.content;
        if (typeof resultContent === "string") onProgress?.(resultContent);
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    for (const event of events) consumeEvent(event);
  }

  buffer += decoder.decode();
  if (buffer.trim()) consumeEvent(buffer);
  if (!finalResult) {
    throw new Error("The live stream ended before a complete result arrived.");
  }
  return finalResult;
}

export const generateBookStructure = async (
  topic: string,
  config: Partial<BookConfig> | undefined,
  language: OutputLanguage,
  signal?: AbortSignal
): Promise<BookStructureResponse> => {
  const response = await fetch("/api/book/structure", {
    method: "POST",
    headers: await buildApiHeaders(),
    body: JSON.stringify({
      topic,
      language,
      tone: config?.tone,
      targetAudience: config?.targetAudience,
      chapterCount: config?.chapterCount,
      customNote: config?.customNote,
      mathMode: config?.mathMode ?? "automatic",
      learningMode: config?.learningMode ?? "narrative",
      referenceStyle: config?.referenceStyle ?? "academic",
    }),
    signal,
  });

  if (!response.ok) throw new Error(await parseErrorResponse(response));
  return (await response.json()) as BookStructureResponse;
};

export const generateChapterContent = async (
  bookTitle: string,
  chapterTitle: string,
  language: string,
  prevSummary?: string,
  config?: Partial<BookConfig>,
  signal?: AbortSignal,
  onProgress?: ProgressCallback,
  chapterContext?: ChapterGenerationContext
): Promise<ChapterContentResponse> => {
  const response = await fetch("/api/book/chapter", {
    method: "POST",
    headers: await buildApiHeaders(),
    body: JSON.stringify({
      bookTitle,
      chapterTitle,
      language,
      prevSummary,
      tone: config?.tone,
      targetAudience: config?.targetAudience,
      customNote: config?.customNote,
      mathMode: config?.mathMode ?? "automatic",
      learningMode: config?.learningMode ?? "narrative",
      referenceStyle: config?.referenceStyle ?? "academic",
      chapterContext,
    }),
    signal,
  });

  if (!response.ok) throw new Error(await parseErrorResponse(response));
  return readStreamingJson<ChapterContentResponse>(response, onProgress);
};

export const generateBookInsights = async (
  bookTitle: string,
  config: Partial<BookConfig> | undefined,
  language: OutputLanguage,
  signal?: AbortSignal,
  onProgress?: ProgressCallback
): Promise<BookInsightsResponse> => {
  const response = await fetch("/api/book/insights", {
    method: "POST",
    headers: await buildApiHeaders(),
    body: JSON.stringify({
      bookTitle,
      language,
      tone: config?.tone,
      targetAudience: config?.targetAudience,
      learningMode: config?.learningMode ?? "narrative",
      referenceStyle: config?.referenceStyle ?? "academic",
      customNote: config?.customNote,
    }),
    signal,
  });

  if (!response.ok) throw new Error(await parseErrorResponse(response));
  return readStreamingJson<BookInsightsResponse>(response, onProgress);
};
