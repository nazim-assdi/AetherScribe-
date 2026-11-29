import { AISettings, BookConfig } from "../types";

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
    // Fallback to HTTP status text if body isn't JSON
  }
  return `Request failed with status ${response.status}`;
}

export const generateBookStructure = async (
  topic: string,
  config?: Partial<BookConfig>,
  signal?: AbortSignal,
  aiSettings?: AISettings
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
      aiSettings,
    }),
    signal,
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  return (await response.json()) as BookStructureResponse;
};

export const generateChapterContent = async (
  bookTitle: string,
  chapterTitle: string,
  language: string,
  prevSummary?: string,
  config?: Partial<BookConfig>,
  signal?: AbortSignal,
  onProgress?: (length: number) => void,
  aiSettings?: AISettings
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
      aiSettings,
    }),
    signal,
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream") || !response.body) {
    return (await response.json()) as ChapterContentResponse;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: ChapterContentResponse | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";

    for (const rawEvent of events) {
      const lines = rawEvent.split("\n");
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payloadStr = line.slice(5).trim();
        if (!payloadStr) continue;

        const payload = JSON.parse(payloadStr) as
          | { type: "progress"; length: number }
          | { type: "result"; data: ChapterContentResponse }
          | { type: "error"; error: string };

        if (payload.type === "progress") {
          onProgress?.(payload.length);
        }
        if (payload.type === "error") {
          throw new Error(payload.error || "Chapter generation failed.");
        }
        if (payload.type === "result") {
          finalResult = payload.data;
        }
      }
    }
  }

  if (!finalResult) {
    throw new Error("Chapter stream ended before completing.");
  }

  return finalResult;
};


export const testAIConnection = async (aiSettings: AISettings): Promise<{ model: string; message: string }> => {
  const response = await fetch("/api/ai/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ aiSettings }),
  });
  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }
  return (await response.json()) as { model: string; message: string };
};
