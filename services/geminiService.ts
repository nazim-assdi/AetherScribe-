import { BookConfig } from "../types";

// API origin. Each user supplies their own Gemini key.
// Use the bundled local API in the Windows desktop app and local development.
 // Electron serves both the UI and API from 127.0.0.1:4179; Vite uses port 3000.
const isLocalApp =
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") &&
  (window.location.port === "3000" || window.location.port === "4179");
const API_BASE_URL = isLocalApp ? "" : "https://aetherscribe-api-srai.onrender.com";
const apiUrl = (path: string) => API_BASE_URL + path;

export const testGeminiApiKey = async (apiKey: string): Promise<void> => {
  const response = await fetch(apiUrl("/api/ai/test"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey }),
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
  apiKey?: string
): Promise<BookStructureResponse> => {
  const response = await fetch(apiUrl("/api/book/structure"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      topic,
      apiKey,
      tone: config?.tone,
      targetAudience: config?.targetAudience,
      chapterCount: config?.chapterCount,
      customNote: config?.customNote,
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
  onProgress?: (content: string) => void,
  apiKey?: string,
  partialContent?: string
): Promise<ChapterContentResponse> => {
  const response = await fetch(apiUrl("/api/book/chapter"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      apiKey,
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
    return (await response.json()) as ChapterContentResponse;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: ChapterContentResponse | null = null;
  const newline = String.fromCharCode(10);

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split(newline + newline);
    buffer = events.pop() ?? "";

    for (const rawEvent of events) {
      for (const line of rawEvent.split(newline)) {
        if (!line.startsWith("data:")) continue;
        const payloadStr = line.slice(5).trim();
        if (!payloadStr) continue;
        const payload = JSON.parse(payloadStr) as
          | { type: "progress"; content: string; length: number }
          | { type: "result"; data: ChapterContentResponse }
          | { type: "error"; error: string };
        if (payload.type === "progress" && typeof payload.content === "string") onProgress?.(payload.content);
        if (payload.type === "error") throw new Error(payload.error || "Chapter generation failed.");
        if (payload.type === "result") finalResult = payload.data;
      }
    }
  }

  if (!finalResult) throw new Error("Chapter stream ended before completing.");
  return finalResult;
};
