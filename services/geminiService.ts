import { BookConfig, ChapterPlan } from "../types";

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

/** Safely reads a partially streamed JSON string field without waiting for the full JSON document. */
function extractPartialJsonString(raw: string, field: string): string | null {
  const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`"${escapedField}"\s*:\s*"`).exec(raw);
  if (!match) return null;

  let output = "";
  let index = match.index + match[0].length;
  while (index < raw.length) {
    const char = raw[index];
    if (char === '"') return output;
    if (char !== "\\") {
      output += char;
      index += 1;
      continue;
    }

    const next = raw[index + 1];
    if (next === undefined) break;
    const simpleEscapes: Record<string, string> = {
      '"': '"',
      "\\": "\\",
      "/": "/",
      b: "\b",
      f: "\f",
      n: "\n",
      r: "\r",
      t: "\t",
    };
    if (Object.prototype.hasOwnProperty.call(simpleEscapes, next)) {
      output += simpleEscapes[next];
      index += 2;
      continue;
    }
    if (next === "u") {
      const hex = raw.slice(index + 2, index + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
      output += String.fromCharCode(parseInt(hex, 16));
      index += 6;
      continue;
    }
    break;
  }
  return output;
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
  let streamedJson = "";
  let finalResult: T | null = null;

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
        streamedJson = "";
        onProgress?.("");
      } else if (payload.type === "delta") {
        streamedJson += payload.text;
        const partialContent = extractPartialJsonString(streamedJson, "content");
        if (partialContent !== null) onProgress?.(partialContent);
      } else if (payload.type === "result") {
        finalResult = payload.data;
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

  if (buffer.trim()) consumeEvent(buffer);
  if (!finalResult) {
    throw new Error("The live stream ended before a complete result arrived.");
  }
  return finalResult;
}

export const generateBookStructure = async (
  topic: string,
  config?: Partial<BookConfig>,
  signal?: AbortSignal
): Promise<BookStructureResponse> => {
  const response = await fetch("/api/book/structure", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      topic,
      tone: config?.tone,
      targetAudience: config?.targetAudience,
      chapterCount: config?.chapterCount,
      customNote: config?.customNote,
      mathMode: config?.mathMode ?? "automatic",
      learningMode: config?.learningMode ?? "one-pass",
      referenceStyle: config?.referenceStyle ?? "balanced",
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
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      bookTitle,
      chapterTitle,
      language,
      prevSummary,
      tone: config?.tone,
      targetAudience: config?.targetAudience,
      customNote: config?.customNote,
      mathMode: config?.mathMode ?? "automatic",
      learningMode: config?.learningMode ?? "one-pass",
      referenceStyle: config?.referenceStyle ?? "balanced",
      chapterContext,
    }),
    signal,
  });

  if (!response.ok) throw new Error(await parseErrorResponse(response));
  return readStreamingJson<ChapterContentResponse>(response, onProgress);
};

export const generateBookInsights = async (
  bookTitle: string,
  config?: Partial<BookConfig>,
  signal?: AbortSignal,
  onProgress?: ProgressCallback
): Promise<BookInsightsResponse> => {
  const response = await fetch("/api/book/insights", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      bookTitle,
      tone: config?.tone,
      targetAudience: config?.targetAudience,
      learningMode: config?.learningMode ?? "one-pass",
      referenceStyle: config?.referenceStyle ?? "balanced",
      customNote: config?.customNote,
    }),
    signal,
  });

  if (!response.ok) throw new Error(await parseErrorResponse(response));
  return readStreamingJson<BookInsightsResponse>(response, onProgress);
};
