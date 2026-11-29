export interface BookConfig {
  tone: string;
  targetAudience: string;
  chapterCount: number;
  customNote: string;
}

export const DEFAULT_BOOK_CONFIG: BookConfig = {
  tone: 'Literary',
  targetAudience: 'General Readers',
  chapterCount: 7,
  customNote: '',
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
  STOPPED = 'STOPPED',
  ERROR = 'ERROR'
}


export type AIProvider = 'gemini' | 'openai-compatible';

export interface AISettings {
  provider: AIProvider;
  apiKey: string;
  model: string;
  baseUrl: string;
}

export const DEFAULT_AI_SETTINGS: AISettings = {
  provider: 'gemini',
  apiKey: '',
  model: 'gemini-2.5-flash',
  baseUrl: 'https://openrouter.ai/api/v1',
};
