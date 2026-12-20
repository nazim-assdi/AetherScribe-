export type CreationMode = "full-book" | "book-insights";
export type OutputLanguage = "Bengali" | "English";
export type MathMode = "automatic" | "step-by-step" | "formula-reference" | "minimal";
export type LearningMode = "one-pass" | "deep-dive" | "narrative";
export type ReferenceStyle = "balanced" | "academic" | "beginner";
export type PageMargin = "compact" | "standard" | "wide";

export interface BookConfig {
  tone: string;
  targetAudience: string;
  chapterCount: number;
  customNote: string;
  mathMode: MathMode;
  learningMode: LearningMode;
  referenceStyle: ReferenceStyle;
  pageMargin: PageMargin;
}

export const DEFAULT_BOOK_CONFIG: BookConfig = {
  tone: 'Formal',
  targetAudience: 'Academic & Professional',
  chapterCount: 5,
  customNote: 'Write in a professional, formal, academically rigorous narrative voice. Keep headings, paragraph lengths, terminology, emphasis, and formatting consistent. Use storytelling only when it genuinely serves the subject; avoid decorative symbols, excessive bold text, and informal phrasing.',
  mathMode: 'automatic',
  learningMode: 'narrative',
  referenceStyle: 'academic',
  pageMargin: 'standard',
};

export interface ChapterPlan {
  title: string;
  purpose: string;
  keyQuestion: string;
  readerTransformation: string;
  continuityNote: string;
  researchFocus?: string;
  evidencePlan?: string;
}

export interface Chapter {
  id: string;
  title: string;
  content: string;
  summary?: string;
}

export interface Book {
  title: string;
  author: string;
  genre: string;
  subtitle?: string;
  bookPromise?: string;
  centralQuestion?: string;
  chapterPlans?: ChapterPlan[];
  tableOfContents: string[];
  chapters: Chapter[];
  config?: BookConfig;
  isGenerating?: boolean;
}

export enum GenerationState {
  IDLE = 'IDLE',
  GENERATING_TOC = 'GENERATING_TOC',
  GENERATING_CONTENT = 'GENERATING_CONTENT',
  COMPLETED = 'COMPLETED',
  ERROR = 'ERROR'
}
