export type MathMode = "automatic" | "step-by-step" | "formula-reference" | "minimal";

export interface BookConfig {
  tone: string;
  targetAudience: string;
  chapterCount: number;
  customNote: string;
  mathMode: MathMode;
}

export const DEFAULT_BOOK_CONFIG: BookConfig = {
  tone: 'Literary',
  targetAudience: 'General Readers',
  chapterCount: 7,
  customNote: '',
  mathMode: 'automatic',
};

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
