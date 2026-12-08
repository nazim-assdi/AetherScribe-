import { BookConfig, ManuscriptVisual, normalizeManuscriptVisuals } from "../types";

// API origin. Each user supplies their own provider API keys.
// Use the bundled local API in the Windows desktop app and local development.
 // Electron serves both the UI and API from 127.0.0.1:4179; Vite uses port 3000.
const isLocalApp =
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") &&
  (window.location.port === "3000" || window.location.port === "4179");
const API_BASE_URL = isLocalApp ? "" : "https://aetherscribe-api-srai.onrender.com";
const apiUrl = (path: string) => API_BASE_URL + path;

export type AIProvider = "deepseek" | "gemini" | "openai";
export type AIProviderKeys = Record<AIProvider, string>;
export const testAIProviderKey = async (provider: AIProvider, apiKey: string): Promise<void> => {
  if (!isLocalApp && provider !== "gemini") {
    throw new Error("DeepSeek and OpenAI keys are supported in the Windows desktop app. The browser edition still uses its Gemini connection.");
  }
  const payload = isLocalApp ? { provider, apiKey } : { apiKey };
  const response = await fetch(apiUrl("/api/ai/test"), {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(await parseErrorResponse(response));
};

export interface BookStructureResponse {
  title: string;
  author: string;
  genre: string;
  tableOfContents: string[];
  language: string;
}

export interface ChapterContentResponse {
  content: string;
  summary: string;
  visuals: ManuscriptVisual[];
}

async function parseErrorResponse(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // Fall back to the HTTP status when the response is not JSON.
  }
  return "Request failed with status " + response.status;
}

export const generateBookStructure = async (
  topic: string,
  config?: Partial<BookConfig>,
  signal?: AbortSignal,
  apiKeys?: AIProviderKeys
): Promise<BookStructureResponse> => {
  const response = await fetch(apiUrl("/api/book/structure"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      topic,
      language: "Bengali",
      ...(isLocalApp ? { apiKeys } : { apiKey: apiKeys?.gemini }),
      tone: config?.tone,
      targetAudience: config?.targetAudience,
      chapterCount: config?.chapterCount,
      customNote: config?.customNote,
    }),
    signal,
  });

  if (!response.ok) throw new Error(await parseErrorResponse(response));
  const data = await response.json() as Partial<BookStructureResponse>;
  if (
    typeof data.title !== 'string' || !data.title.trim() ||
    !Array.isArray(data.tableOfContents) ||
    data.tableOfContents.some((item) => typeof item !== 'string' || !item.trim())
  ) {
    throw new Error('The AI returned an incomplete book outline. Your topic is saved; retry generation.');
  }
  return {
    title: data.title.trim(),
    author: typeof data.author === 'string' ? data.author : 'Author',
    genre: typeof data.genre === 'string' ? data.genre : 'General',
    tableOfContents: data.tableOfContents.map((title) => title.trim()),
    language: "Bengali",
  };
};

export const generateChapterContent = async (
  bookTitle: string,
  chapterTitle: string,
  language: string,
  prevSummary?: string,
  config?: Partial<BookConfig>,
  signal?: AbortSignal,
  onProgress?: (content: string) => void,
  apiKeys?: AIProviderKeys,
  partialContent?: string
): Promise<ChapterContentResponse> => {
  const response = await fetch(apiUrl("/api/book/chapter"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(isLocalApp ? { apiKeys } : { apiKey: apiKeys?.gemini }),
      partialContent,
      bookTitle,
      chapterTitle,
      language,
      prevSummary,
      tone: config?.tone,
      targetAudience: config?.targetAudience,
      customNote: config?.customNote,
    }),
    signal,
  });

  if (!response.ok) throw new Error(await parseErrorResponse(response));
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream") || !response.body) {
    const data = await response.json() as Partial<ChapterContentResponse>;
    return {
      content: typeof data.content === "string" ? data.content : "",
      summary: typeof data.summary === "string" ? data.summary : "",
      visuals: normalizeManuscriptVisuals(data.visuals),
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: ChapterContentResponse | null = null;
  const newline = String.fromCharCode(10);

  const consumeEvent = (rawEvent: string) => {
    const data = rawEvent
      .split(newline)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join(newline);
    if (!data.trim()) return;

    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      throw new Error("The chapter stream returned an invalid event. Your saved draft is safe; retry Continue Writing.");
    }
    if (!payload || typeof payload !== 'object') return;

    const event = payload as {
      type?: string;
      content?: unknown;
      data?: { content?: unknown; summary?: unknown; visuals?: unknown };
      error?: unknown;
    };

    if (event.type === "progress" && typeof event.content === "string") {
      onProgress?.(event.content);
      return;
    }
    if (event.type === "error") {
      throw new Error(typeof event.error === 'string' ? event.error : "Chapter generation failed.");
    }
    if (event.type === "result") {
      if (typeof event.data?.content !== 'string' || !event.data.content.trim()) {
        throw new Error("The chapter stream completed without usable chapter text.");
      }
      finalResult = {
        content: event.data.content,
        summary: typeof event.data.summary === 'string' ? event.data.summary : '',
        visuals: normalizeManuscriptVisuals(event.data.visuals),
      };
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(newline + newline);
      buffer = events.pop() ?? "";
      for (const rawEvent of events) consumeEvent(rawEvent);
    }

    buffer += decoder.decode();
    if (buffer.trim()) consumeEvent(buffer);
  } finally {
    reader.releaseLock();
  }

  if (!finalResult) {
    throw new Error("Chapter stream ended before completing. Your saved draft is safe; choose Continue Writing to resume.");
  }
  return finalResult;
};
