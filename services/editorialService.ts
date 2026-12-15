import { Book } from "../types";

export type EditorialSeverity = "high" | "medium" | "low";

export interface ChapterReview {
  chapterId: string;
  chapterTitle: string;
  score: number;
  summary: string;
  strengths: string[];
  concerns: string[];
  nextStep: string;
}

export interface EditorialIssue {
  id: string;
  category: string;
  severity: EditorialSeverity;
  chapterId: string;
  chapterTitle: string;
  excerpt: string;
  explanation: string;
  suggestion: string;
}

export interface ContinuityCheck {
  kind: string;
  subject: string;
  observations: string;
  concern: string;
  severity: EditorialSeverity;
}

export interface SourceCheck {
  claim: string;
  chapterTitle: string;
  citedSource: string;
  status: "citation-present" | "citation-missing" | "reference-incomplete" | "external-check-required";
  explanation: string;
  nextStep: string;
}

export interface EditorialAuditReport {
  overallScore: number;
  executiveSummary: string;
  chapterReviews: ChapterReview[];
  issues: EditorialIssue[];
  continuityChecks: ContinuityCheck[];
  sourceChecks: SourceCheck[];
}

export interface PolishResult {
  revisedText: string;
  rationale: string;
  preservedDetails: string[];
  watchouts: string[];
}

async function readApiError(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: string };
    if (body.error) return body.error;
  } catch {
    // Use the HTTP status when the response body is not JSON.
  }
  return "Editorial request failed (HTTP " + response.status + ").";
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await readApiError(response));
  return response.json() as Promise<T>;
}

export async function auditManuscript(book: Book): Promise<EditorialAuditReport> {
  return postJson<EditorialAuditReport>("/api/editorial/audit", {
    manuscript: {
      title: book.title,
      author: book.author,
      genre: book.genre,
      subtitle: book.subtitle,
      bookPromise: book.bookPromise,
      centralQuestion: book.centralQuestion,
      tableOfContents: book.tableOfContents,
      chapterPlans: book.chapterPlans ?? [],
      chapters: book.chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        content: chapter.content,
      })),
    },
  });
}

export async function polishPassage(
  bookTitle: string,
  chapterTitle: string,
  language: string,
  passage: string,
): Promise<PolishResult> {
  return postJson<PolishResult>("/api/editorial/polish", {
    bookTitle,
    chapterTitle,
    language,
    passage,
  });
}
