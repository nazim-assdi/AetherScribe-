
import React, { useEffect, useMemo, useState, useRef } from 'react';
import { Book, BookConfig, CreationMode, DEFAULT_BOOK_CONFIG, GenerationState, Chapter, OutputLanguage } from './types';
import { Capacitor } from '@capacitor/core';
import { generateBookStructure, generateBookInsights, generateChapterContent } from './services/geminiService';
import Button from './components/Button';
import ConfigDrawer from './components/ConfigDrawer';
import { createManuscriptDocx } from './services/docxExport';
import { createManuscriptPdfBlob } from './services/manuscriptPdf';
import { normalizeChapterInlineText, parseChapterContent } from './services/chapterContent';
import { clearSavedGeminiApiKey, getSavedGeminiApiKey, saveGeminiApiKey } from './services/apiKeyStore';

declare global {
  interface Window {
    aetherDesktop?: {
      getApiKeyStatus: () => Promise<{ configured: boolean }>;
      saveApiKey: (apiKey: string) => Promise<{ configured: boolean }>;
      clearApiKey: () => Promise<{ configured: boolean }>;
      saveDocx?: (fileName: string, bytes: Uint8Array) => Promise<{ saved: boolean; canceled: boolean; filePath?: string }>;
      savePdf?: (fileName: string, bytes: Uint8Array) => Promise<{ saved: boolean; filePath?: string }>;
    };
  }
}

const MATH_MODE_LABELS: Record<BookConfig['mathMode'], string> = {
  automatic: 'Automatic',
  'step-by-step': 'Step by Step',
  'formula-reference': 'Formula Reference',
  minimal: 'Minimal Math',
};

const LEARNING_MODE_LABELS: Record<BookConfig['learningMode'], string> = {
  'one-pass': 'One-Pass Mastery',
  'deep-dive': 'Deep Understanding',
  narrative: 'Story-Led Learning',
};

const REFERENCE_STYLE_LABELS: Record<BookConfig['referenceStyle'], string> = {
  balanced: 'Balanced',
  academic: 'Academic',
  beginner: 'Beginner-Friendly',
};

const normalizeOutputLanguage = (value: unknown): OutputLanguage => value === 'English' ? 'English' : 'Bengali';

const PAGE_PADDING_CLASSES: Record<BookConfig['pageMargin'], string> = {
  compact: 'p-5 sm:p-8 md:p-12',
  standard: 'p-5 sm:p-10 md:p-16',
  wide: 'p-5 sm:p-12 md:p-20',
};

const PRINT_MARGIN_CM: Record<BookConfig['pageMargin'], string> = {
  compact: '1.6cm 1.8cm 1.8cm',
  standard: '2.2cm 2.4cm 2.2cm',
  wide: '2.7cm 2.8cm 2.7cm',
};

const formatInlineText = (value: string): React.ReactNode[] => {
  const normalized = normalizeChapterInlineText(value);
  const tokens = normalized.split(/(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*)/g);
  return tokens.map((token, index) => {
    const text = (token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))
      ? token.slice(2, -2)
      : token.startsWith('*') && token.endsWith('*')
        ? token.slice(1, -1)
        : token;
    const isArabicOnly = /[\\u0600-\\u06FF]/.test(text) && !/[A-Za-z\\u0980-\\u09FF]/.test(text);
    const direction = isArabicOnly ? 'rtl' as const : 'auto' as const;
    const arabicStyle = isArabicOnly ? { fontFamily: '"Noto Naskh Arabic", "Amiri", "Traditional Arabic", serif', unicodeBidi: 'plaintext' as const } : undefined;
    if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) {
      return <strong key={index} dir={direction} lang={isArabicOnly ? 'ar' : undefined} style={arabicStyle} className="font-semibold text-inherit">{text}</strong>;
    }
    if (token.startsWith('*') && token.endsWith('*')) {
      return <em key={index} dir={direction} lang={isArabicOnly ? 'ar' : undefined} style={arabicStyle}>{text}</em>;
    }
    if (isArabicOnly) return <span key={index} dir="rtl" lang="ar" style={arabicStyle} className="text-[1.12em] leading-loose">{text}</span>;
    return <span key={index} dir="auto">{text}</span>;
  });
};

const renderChapterContent = (raw: string): React.ReactNode[] => {
  return parseChapterContent(raw).map((block, index) => {
    if (block.type === 'heading') {
      const headingClass = block.isReferences ? ' references-heading' : '';
      return (
        <h3
          key={index}
          data-level={block.level}
          className={`chapter-section-heading level-${Math.min(block.level, 6)} book-font font-semibold mt-8 mb-3 pb-2 ${headingClass}`}
        >
          {formatInlineText(block.text)}
        </h3>
      );
    }

    if (block.type === 'equation') {
      return (
        <div key={index} className="chapter-equation" role="math" aria-label={block.text}>
          <div className="chapter-equation-text">{formatInlineText(block.text)}</div>
        </div>
      );
    }

    if (block.type === 'bullet-list' || block.type === 'numbered-list') {
      const ListTag = block.type === 'bullet-list' ? 'ul' : 'ol';
      return (
        <ListTag
          key={index}
          className={`chapter-list ${block.type === 'numbered-list' ? 'list-decimal' : 'list-disc'} pl-7 my-5 space-y-2.5 text-[0.96em]`}
        >
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex} className="pl-1">{formatInlineText(item)}</li>
          ))}
        </ListTag>
      );
    }

    if (block.type === 'callout') {
      return (
        <div key={index} className="chapter-key-idea my-6 rounded-xl border-l-4 border-indigo-500 bg-indigo-50/70 px-5 py-4 text-[0.96em] leading-relaxed">
          {formatInlineText(block.text)}
        </div>
      );
    }

    if (block.type === 'quote') {
      return (
        <blockquote key={index} className="my-6 border-l-4 border-zinc-300 pl-5 italic text-zinc-600">
          {formatInlineText(block.text)}
        </blockquote>
      );
    }

    if (block.isReferences) {
      return (
        <p key={index} className="reference-entry text-[0.88em] leading-relaxed pl-4 border-l-2 border-zinc-200 mb-3">
          {formatInlineText(block.text)}
        </p>
      );
    }

    const lines = block.text.split('\\n');
    return (
      <p key={index} className="chapter-paragraph mb-5">
        {lines.map((line, lineIndex) => (
          <React.Fragment key={lineIndex}>
            {lineIndex > 0 && <br />}
            {formatInlineText(line)}
          </React.Fragment>
        ))}
      </p>
    );
  });
};

const WORKSPACE_STORAGE_KEY = 'aetherscribe.workspace.v1';

type SavedWorkspace = {
  version: 1;
  topic: string;
  creationMode: CreationMode;
  book: Book;
  language: string;
  bookConfig: BookConfig;
};

function loadSavedWorkspace(): SavedWorkspace | null {
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<SavedWorkspace>;
    if (saved.version !== 1 || typeof saved.topic !== 'string' ||
      (saved.creationMode !== 'full-book' && saved.creationMode !== 'book-insights') ||
      !saved.book || !Array.isArray(saved.book.chapters) || !Array.isArray(saved.book.tableOfContents) ||
      typeof saved.language !== 'string' || !saved.bookConfig) return null;
    return saved as SavedWorkspace;
  } catch {
    return null;
  }
}

function resolveBookConfig(raw?: Partial<BookConfig>): BookConfig {
  const isUnmodifiedLegacyDefault = raw?.tone === 'Literary' &&
    raw?.targetAudience === 'General Readers' &&
    raw?.learningMode === 'one-pass' &&
    raw?.referenceStyle === 'balanced' &&
    !raw?.customNote?.trim();

  return {
    ...DEFAULT_BOOK_CONFIG,
    ...(raw ?? {}),
    ...(isUnmodifiedLegacyDefault ? {
      tone: DEFAULT_BOOK_CONFIG.tone,
      targetAudience: DEFAULT_BOOK_CONFIG.targetAudience,
      learningMode: DEFAULT_BOOK_CONFIG.learningMode,
      referenceStyle: DEFAULT_BOOK_CONFIG.referenceStyle,
      customNote: DEFAULT_BOOK_CONFIG.customNote,
    } : {}),
  };
}

const App: React.FC = () => {
  const [savedWorkspace] = useState<SavedWorkspace | null>(() => loadSavedWorkspace());
  const recoveredBookIsIncomplete = Boolean(savedWorkspace?.creationMode === 'full-book' &&
    savedWorkspace.book.chapters.length < savedWorkspace.book.tableOfContents.length);
  const [topic, setTopic] = useState(savedWorkspace?.topic ?? '');
  const [creationMode, setCreationMode] = useState<CreationMode>(savedWorkspace?.creationMode ?? 'full-book');
  const [status, setStatus] = useState<GenerationState>(savedWorkspace?.book
    ? recoveredBookIsIncomplete ? GenerationState.ERROR : GenerationState.COMPLETED
    : GenerationState.IDLE);
  const [book, setBook] = useState<Book | null>(savedWorkspace?.book ?? null);
  const [language, setLanguage] = useState<OutputLanguage>(normalizeOutputLanguage(savedWorkspace?.language));
  const [currentGeneratingChapter, setCurrentGeneratingChapter] = useState<string | null>(null);
  const [liveChapterContent, setLiveChapterContent] = useState('');
  const [isCopied, setIsCopied] = useState(false);
  const [isPdfSaving, setIsPdfSaving] = useState(false);
  const [pdfSaveMessage, setPdfSaveMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(recoveredBookIsIncomplete
    ? 'Your saved draft has been restored. Completed chapters are safe; continue writing from the next unfinished chapter.'
    : null);
  const [saveState, setSaveState] = useState<'saved' | 'error'>('saved');
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [chapterDraft, setChapterDraft] = useState('');
  const [readerFontSize, setReaderFontSize] = useState(16);
  const [readerLineHeight, setReaderLineHeight] = useState(1.8);
  const [readerTheme, setReaderTheme] = useState<'paper' | 'sepia' | 'night'>('paper');
  const [readerWidth, setReaderWidth] = useState<'comfortable' | 'wide'>('comfortable');
  const [bookConfig, setBookConfig] = useState<BookConfig>(() =>
    resolveBookConfig(savedWorkspace?.bookConfig ?? savedWorkspace?.book.config)
  );
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAuthorSidebarOpen, setIsAuthorSidebarOpen] = useState(false);
  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false);
  const [apiKeyBusy, setApiKeyBusy] = useState(false);
  const [apiKeyError, setApiKeyError] = useState<string | null>(null);
  const [apiKeyMessage, setApiKeyMessage] = useState<string | null>(null);
  const [apiKeyShow, setApiKeyShow] = useState(false);
  const [isDocxSaving, setIsDocxSaving] = useState(false);
  const [docxSaveMessage, setDocxSaveMessage] = useState<string | null>(null);
  const stopWritingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const bookRef = useRef<HTMLDivElement>(null);
  const displayConfig = book?.config ?? bookConfig;
  const pagePaddingClass = PAGE_PADDING_CLASSES[displayConfig.pageMargin ?? 'standard'];
  const canContinueBook = Boolean(book && creationMode === 'full-book' &&
    book.chapters.length < book.tableOfContents.length);
  const renderedChapterContent = useMemo(() => {
    const rendered = new Map<string, React.ReactNode[]>();
    for (const chapter of book?.chapters ?? []) {
      rendered.set(chapter.id, renderChapterContent(chapter.content));
    }
    return rendered;
  }, [book?.chapters]);
  const renderedLiveChapterContent = useMemo(
    () => liveChapterContent ? renderChapterContent(liveChapterContent) : [],
    [liveChapterContent],
  );
  const manuscriptWordCount = useMemo(
    () => book?.chapters.reduce((total, chapter) =>
      total + (chapter.content.match(/\S+/g)?.length ?? 0), 0) ?? 0,
    [book?.chapters],
  );
  const liveWordCount = useMemo(
    () => liveChapterContent.trim().match(/\S+/g)?.length ?? 0,
    [liveChapterContent],
  );
  const draftWordCount = manuscriptWordCount +
    (status === GenerationState.GENERATING_CONTENT ? liveWordCount : 0);
  const totalProgressUnits = creationMode === 'book-insights'
    ? 1
    : Math.max(book?.tableOfContents.length ?? displayConfig.chapterCount ?? 1, 1);
  const completedProgressUnits = creationMode === 'book-insights'
    ? (status === GenerationState.COMPLETED ? 1 : 0)
    : Math.min(book?.chapters.length ?? 0, totalProgressUnits);
  const progressPercent = status === GenerationState.COMPLETED
    ? 100
    : Math.round((completedProgressUnits / totalProgressUnits) * 100);
  const progressDetail = creationMode === 'book-insights'
    ? (status === GenerationState.COMPLETED ? 'Book guide complete' : 'Book guide being written')
    : `${completedProgressUnits} of ${totalProgressUnits} chapters complete`;

  useEffect(() => {
    let active = true;
    const loadKeyStatus = async () => {
      try {
        if (window.aetherDesktop) {
          const { configured } = await window.aetherDesktop.getApiKeyStatus();
          if (active) setApiKeyConfigured(configured);
        } else {
          const key = await getSavedGeminiApiKey();
          if (active) setApiKeyConfigured(Boolean(key));
        }
      } catch {
        if (active) setApiKeyConfigured(false);
      }
    };
    void loadKeyStatus();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    // Debounce the synchronous localStorage snapshot so chapter completion never blocks
    // the live-writing UI while the full manuscript JSON is being serialized.
    // A null book can be a transient generation state; reset() clears old data explicitly.
    if (!book) return;
    if (creationMode === 'book-insights' && book.chapters.length === 0) return;

    const timeout = window.setTimeout(() => {
      try {
        const workspace: SavedWorkspace = {
          version: 1,
          topic,
          creationMode,
          book,
          language,
          bookConfig: book.config ?? bookConfig,
        };
        localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }, 250);

    return () => window.clearTimeout(timeout);
  }, [book, topic, creationMode, language, bookConfig]);

  const saveProjectFile = () => {
    if (!book) return;
    const project = {
      format: "aetherscribe-project",
      version: 1,
      savedAt: new Date().toISOString(),
      topic,
      creationMode,
      book,
      language,
      bookConfig: book.config ?? bookConfig,
    };
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/vnd.aetherscribe.project+json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${(book.title || "AetherScribe").replace(/[^a-z0-9-_ ]/gi, "").trim().replace(/\s+/g, "_") || "AetherScribe"}.aether`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const importProjectFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error("Project file is too large (maximum 25 MB).");
      const parsed = JSON.parse(await file.text()) as Partial<SavedWorkspace> & { format?: string; version?: number };
      if (parsed.format !== "aetherscribe-project" || parsed.version !== 1 ||
        !parsed.book || !Array.isArray(parsed.book.chapters) || !Array.isArray(parsed.book.tableOfContents) ||
        typeof parsed.topic !== "string" ||
        (parsed.creationMode !== "full-book" && parsed.creationMode !== "book-insights") ||
        typeof parsed.language !== "string") {
        throw new Error("This is not a valid AetherScribe project file.");
      }
      setTopic(parsed.topic);
      setCreationMode(parsed.creationMode);
      setBook(parsed.book);
      setLanguage(normalizeOutputLanguage(parsed.language));
      setBookConfig(parsed.bookConfig ?? parsed.book.config ?? DEFAULT_BOOK_CONFIG);
      const complete = parsed.creationMode === "book-insights" ||
        parsed.book.chapters.length >= parsed.book.tableOfContents.length;
      setStatus(complete ? GenerationState.COMPLETED : GenerationState.ERROR);
      setErrorMessage(complete ? null : "Project restored. Continue from the next unfinished chapter.");
      setCurrentGeneratingChapter(null);
      setLiveChapterContent("");
      setIsSettingsOpen(false);
    } catch (error) {
      setApiKeyError(error instanceof Error ? error.message : "Unable to open this project file.");
    }
  };

  const startChapterEdit = (chapter: Chapter) => {
    setEditingChapterId(chapter.id);
    setChapterDraft(chapter.content);
  };

  const saveChapterEdit = () => {
    if (!book || !editingChapterId) return;
    setBook({
      ...book,
      chapters: book.chapters.map((chapter) => chapter.id === editingChapterId
        ? { ...chapter, content: chapterDraft }
        : chapter),
    });
    setEditingChapterId(null);
    setChapterDraft('');
  };

  const cancelChapterEdit = () => {
    setEditingChapterId(null);
    setChapterDraft('');
  };

  const saveDesktopApiKey = async () => {
    const apiKey = apiKeyDraft.trim();
    if (apiKey.length < 20) {
      setApiKeyError('Enter a valid Gemini API key.');
      return;
    }
    setApiKeyBusy(true);
    setApiKeyError(null);
    setApiKeyMessage(null);
    try {
      if (window.aetherDesktop) {
        const result = await window.aetherDesktop.saveApiKey(apiKey);
        setApiKeyConfigured(result.configured);
      } else {
        await saveGeminiApiKey(apiKey);
        setApiKeyConfigured(true);
      }
      setApiKeyDraft('');
      setApiKeyShow(false);
      setApiKeyMessage('Gemini API key saved securely on this device.');
    } catch (error) {
      setApiKeyError(error instanceof Error ? error.message : 'Unable to save the API key securely.');
    } finally {
      setApiKeyBusy(false);
    }
  };

  const clearDesktopApiKey = async () => {
    setApiKeyBusy(true);
    setApiKeyError(null);
    setApiKeyMessage(null);
    try {
      if (window.aetherDesktop) {
        await window.aetherDesktop.clearApiKey();
      } else {
        await clearSavedGeminiApiKey();
      }
      setApiKeyConfigured(false);
      setApiKeyDraft('');
      setApiKeyShow(false);
      setApiKeyMessage('Saved Gemini API key removed from this device.');
    } catch (error) {
      setApiKeyError(error instanceof Error ? error.message : 'Unable to remove the saved API key.');
    } finally {
      setApiKeyBusy(false);
    }
  };

  const testApiKeyConnection = async () => {
    setApiKeyBusy(true);
    setApiKeyError(null);
    setApiKeyMessage(null);
    try {
      const apiKey = apiKeyDraft.trim() || await getSavedGeminiApiKey();
      if (!apiKey && !window.aetherDesktop && !apiKeyConfigured) {
        throw new Error('Add your Gemini API key first, then test the connection.');
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers['X-Gemini-API-Key'] = apiKey;
      const response = await fetch('/api/provider/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      const result = await response.json().catch(() => ({})) as { ok?: boolean; message?: string; error?: string };
      if (!response.ok || !result.ok) {
        throw new Error(result.error || 'Gemini could not verify this API key. Check the key and try again.');
      }
      setApiKeyMessage(result.message || 'Gemini API connection successful.');
    } catch (error) {
      setApiKeyError(error instanceof Error ? error.message : 'Gemini API connection test failed.');
    } finally {
      setApiKeyBusy(false);
    }
  };

  const startWriting = async () => {
    if (!topic.trim()) return;
    setIsConfigOpen(false);
    stopWritingRef.current = false;
    setErrorMessage(null);
    setLiveChapterContent('');
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const activeConfig = { ...bookConfig };

    try {
      setBook(null);

      if (creationMode === 'book-insights') {
        setStatus(GenerationState.GENERATING_CONTENT);
        setCurrentGeneratingChapter('Understanding the book');
        setBook({
          title: topic.trim(),
          author: 'Identifying author…',
          genre: 'Book Insights',
          tableOfContents: ['The Book in One Minute', 'Central Message', 'Key Ideas', 'Practical Action Plan'],
          chapters: [],
          config: activeConfig,
        });

        const insights = await generateBookInsights(
          topic.trim(),
          activeConfig,
          language,
          controller.signal,
          (partial) => setLiveChapterContent(partial)
        );
        if (stopWritingRef.current) return;

        setLanguage(normalizeOutputLanguage(insights.language));
        setBook({
          title: insights.title || topic.trim(),
          author: insights.author || 'Not confidently identified',
          genre: insights.genre || 'Book Insights',
          tableOfContents: insights.tableOfContents?.length
            ? insights.tableOfContents
            : ['The Book in One Minute', 'Central Message', 'Key Ideas', 'Practical Action Plan'],
          chapters: [{
            id: Math.random().toString(36).slice(2, 11),
            title: 'The Book, Explained',
            content: insights.content,
            summary: insights.summary,
          }],
          config: activeConfig,
        });
        setLiveChapterContent('');
        setStatus(GenerationState.COMPLETED);
        setCurrentGeneratingChapter(null);
        return;
      }

      setStatus(GenerationState.GENERATING_TOC);
      const structure = await generateBookStructure(topic, activeConfig, language, controller.signal);
      if (stopWritingRef.current) return;
      setLanguage(normalizeOutputLanguage(structure.language));

      const newBook: Book = {
        title: structure.title,
        author: structure.author,
        genre: structure.genre,
        subtitle: structure.subtitle,
        bookPromise: structure.bookPromise,
        centralQuestion: structure.centralQuestion,
        chapterPlans: structure.chapterPlans,
        tableOfContents: structure.tableOfContents,
        chapters: [],
        config: activeConfig,
      };

      setBook(newBook);
      setStatus(GenerationState.GENERATING_CONTENT);

      let prevSummary = '';
      const completedChapters: Chapter[] = [];

      for (let chapterIndex = 0; chapterIndex < structure.tableOfContents.length; chapterIndex += 1) {
        if (stopWritingRef.current) break;
        const chapterTitle = structure.tableOfContents[chapterIndex];
        const nextChapterTitle = structure.tableOfContents[chapterIndex + 1];

        setCurrentGeneratingChapter(chapterTitle);
        setLiveChapterContent('');
        const { content, summary } = await generateChapterContent(
          structure.title,
          chapterTitle,
          structure.language || 'English',
          prevSummary,
          activeConfig,
          controller.signal,
          (partial) => setLiveChapterContent(partial),
          {
            genre: structure.genre,
            chapterNumber: chapterIndex + 1,
            totalChapters: structure.tableOfContents.length,
            nextChapterTitle,
            chapterPlan: structure.chapterPlans?.[chapterIndex],
          }
        );

        if (stopWritingRef.current) break;

        const newChapter: Chapter = {
          id: Math.random().toString(36).slice(2, 11),
          title: chapterTitle,
          content,
          summary,
        };

        completedChapters.push(newChapter);
        prevSummary = summary;
        setBook(prev => prev ? { ...prev, chapters: [...completedChapters] } : null);
        setLiveChapterContent('');
      }

      if (!stopWritingRef.current) {
        setStatus(GenerationState.COMPLETED);
        setCurrentGeneratingChapter(null);
      }
    } catch (error) {
      if (stopWritingRef.current || (error instanceof DOMException && error.name === 'AbortError')) {
        return;
      }
      console.error("Error during book generation:", error);
      setErrorMessage(error instanceof Error ? error.message : 'Unable to generate book content.');
      setCurrentGeneratingChapter(null);
      setStatus(GenerationState.ERROR);
    }
  };
  const continueWriting = async () => {
    if (!book || !canContinueBook) return;
    const activeBook = book;
    const activeConfig = activeBook.config ?? bookConfig;
    const completedChapters: Chapter[] = [...activeBook.chapters];
    let prevSummary = completedChapters[completedChapters.length - 1]?.summary ?? '';
    stopWritingRef.current = false;
    setErrorMessage(null);
    setLiveChapterContent('');
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setStatus(GenerationState.GENERATING_CONTENT);

    try {
      for (let chapterIndex = completedChapters.length; chapterIndex < activeBook.tableOfContents.length; chapterIndex += 1) {
        if (stopWritingRef.current) break;
        const chapterTitle = activeBook.tableOfContents[chapterIndex];
        const nextChapterTitle = activeBook.tableOfContents[chapterIndex + 1];
        setCurrentGeneratingChapter(chapterTitle);
        setLiveChapterContent('');
        const { content, summary } = await generateChapterContent(
          activeBook.title,
          chapterTitle,
          language,
          prevSummary,
          activeConfig,
          controller.signal,
          (partial) => setLiveChapterContent(partial),
          {
            genre: activeBook.genre,
            chapterNumber: chapterIndex + 1,
            totalChapters: activeBook.tableOfContents.length,
            nextChapterTitle,
            chapterPlan: activeBook.chapterPlans?.[chapterIndex],
          }
        );
        if (stopWritingRef.current) break;
        completedChapters.push({
          id: Math.random().toString(36).slice(2, 11),
          title: chapterTitle,
          content,
          summary,
        });
        prevSummary = summary;
        setBook((previous) => previous ? { ...previous, chapters: [...completedChapters] } : null);
        setLiveChapterContent('');
      }

      if (!stopWritingRef.current) {
        if (completedChapters.length >= activeBook.tableOfContents.length) {
          setStatus(GenerationState.COMPLETED);
          setErrorMessage(null);
        } else {
          setStatus(GenerationState.ERROR);
          setErrorMessage('Writing was paused. Your completed chapters are saved; continue whenever you are ready.');
        }
        setCurrentGeneratingChapter(null);
      }
    } catch (error) {
      if (stopWritingRef.current || (error instanceof DOMException && error.name === 'AbortError')) return;
      setErrorMessage(error instanceof Error ? error.message : 'Unable to continue the manuscript.');
      setCurrentGeneratingChapter(null);
      setStatus(GenerationState.ERROR);
    }
  };

  const stopWriting = () => {
    stopWritingRef.current = true;
    abortControllerRef.current?.abort();
    const hasCompletedSections = Boolean(book?.chapters.length);
    const hasUnfinishedChapters = Boolean(book && creationMode === 'full-book' && book.chapters.length < book.tableOfContents.length);
    if (hasUnfinishedChapters) {
      setErrorMessage('Writing was paused. Completed chapters are saved; continue from the next unfinished chapter.');
      setStatus(GenerationState.ERROR);
    } else if (hasCompletedSections) {
      setStatus(GenerationState.COMPLETED);
    } else {
      setErrorMessage('Writing was stopped before a complete section was finished. Start a new draft to try again.');
      setStatus(GenerationState.ERROR);
    }
    setCurrentGeneratingChapter(null);
    setLiveChapterContent('');
  };

  const handleDownloadPdf = async () => {
    if (!book || !bookRef.current || isPdfSaving) return;
    setIsPdfSaving(true);
    setPdfSaveMessage(null);

    const safeBaseName = (book.title || 'AetherScribe')
      .normalize('NFKC')
      .replace(/[<>:"/\\|?*]/g, '')
      .replace(/[\x00-\x1F]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 100) || 'AetherScribe_Manuscript';
    const fileName = safeBaseName + '_Manuscript.pdf';

    try {
      const pdfBlob = await createManuscriptPdfBlob(bookRef.current);
      if (window.aetherDesktop?.savePdf) {
        const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
        const result = await window.aetherDesktop.savePdf(fileName, bytes);
        if (!result.saved) throw new Error('The PDF could not be saved. Please try again.');
        const savedName = result.filePath?.split(/[\\/]/).pop() ?? fileName;
        setPdfSaveMessage(`PDF downloaded to Downloads: ${savedName}`);
      } else {
        const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
        let binary = '';
        const chunkSize = 0x8000;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
        }
        const base64Data = btoa(binary);
        const { FileSharer } = await import('@capgo/capacitor-file-sharer');
        let saved: { uri?: string };
        try {
          saved = await FileSharer.save({
            filename: fileName,
            contentType: 'application/pdf',
            base64Data,
            android: {
              saveDirectory: 'downloads',
              relativePath: 'Download/AetherScribe',
            },
          });
        } catch (saveError) {
          if (!Capacitor.isNativePlatform()) throw saveError;
          await FileSharer.share({
            filename: fileName,
            contentType: 'application/pdf',
            base64Data,
            title: fileName,
            text: 'AetherScribe manuscript PDF',
          });
          setPdfSaveMessage('Automatic save was unavailable. Choose Save to Files or Drive from the Android share menu.');
          return;
        }
        if (Capacitor.getPlatform() === 'ios') {
          setPdfSaveMessage('PDF is ready. Choose Save to Files in the iOS share sheet.');
        } else if (Capacitor.isNativePlatform()) {
          setPdfSaveMessage('PDF saved to Downloads/AetherScribe.');
        } else {
          setPdfSaveMessage(saved.uri ? 'PDF downloaded successfully.' : 'PDF download started.');
        }
      }
    } catch (error) {
      console.error('PDF export failed:', error);
      setPdfSaveMessage(error instanceof Error ? error.message : 'Unable to create the PDF. Please try again.');
    } finally {
      setIsPdfSaving(false);
    }
  };

  const saveAsDocx = async () => {
    if (!book || isDocxSaving) return;
    setIsDocxSaving(true);
    setDocxSaveMessage(null);
    try {
      // Build a native Word document from manuscript text, not PDF page images.
      const { blob, fileName } = await createManuscriptDocx(book, creationMode === 'book-insights');

      if (window.aetherDesktop?.saveDocx) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const result = await window.aetherDesktop.saveDocx(fileName, bytes);
        if (result.canceled) {
          setDocxSaveMessage(null);
          return;
        }
        if (!result.saved) {
          throw new Error('The Word document was not saved. Choose a location and try again.');
        }
        const savedName = result.filePath?.split(/[\\/]/).pop() ?? fileName;
        setDocxSaveMessage(`Saved editable Word document: ${savedName}`);
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setDocxSaveMessage('Editable Word document download started.');
      }
    } catch (error) {
      console.error('Editable DOCX export failed:', error);
      setDocxSaveMessage(error instanceof Error ? error.message : 'Unable to create the editable Word document.');
    } finally {
      setIsDocxSaving(false);
    }
  };

  const copyToClipboard = async () => {
    if (!book) return;
    const text = `
${book.title}
${book.subtitle ? `${book.subtitle}\n` : ''}By ${book.author}
Genre: ${book.genre}
${book.bookPromise ? `\n${book.bookPromise}\n` : ''}${book.centralQuestion ? `\n${book.centralQuestion}\n` : ''}
Table of Contents:
${book.tableOfContents.map((t, i) => `${i + 1}. ${t}`).join('\n')}

${book.chapters.map((c, i) => `\n\n${creationMode === 'book-insights' ? c.title : `Chapter ${i + 1}: ${c.title}`}\n\n${c.content}`).join('\n')}
    `;
    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
      window.setTimeout(() => setIsCopied(false), 2000);
    } catch {
      setErrorMessage('Clipboard access is unavailable in this browser. Save a Word document or an AetherScribe project backup instead.');
    }
  };

  const reset = () => {
    try { localStorage.removeItem(WORKSPACE_STORAGE_KEY); } catch { /* Storage may be unavailable. */ }
    if (status === GenerationState.GENERATING_CONTENT || status === GenerationState.GENERATING_TOC) {
      stopWritingRef.current = true;
      abortControllerRef.current?.abort();
    }
    setBook(null);
    cancelChapterEdit();
    setTopic('');
    setErrorMessage(null);
    setStatus(GenerationState.IDLE);
    setCurrentGeneratingChapter(null);
    setLiveChapterContent('');
  };

  return (
    <div className="min-h-screen flex flex-col relative">
      {isSettingsOpen && (
        <div className="no-print fixed inset-0 z-[110] flex justify-end bg-black/75 backdrop-blur-sm" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !apiKeyBusy) setIsSettingsOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="api-key-title" className="h-full w-full max-w-lg overflow-y-auto border-l border-zinc-700 bg-zinc-950 p-6 sm:p-8 shadow-2xl">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.24em] text-indigo-400">AetherScribe preferences</p>
                <h2 id="api-key-title" className="text-xl font-bold text-zinc-100">Settings</h2>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">Manage your manuscript files and Gemini connection in one place.</p>
              </div>
              <button type="button" onClick={() => setIsSettingsOpen(false)} disabled={apiKeyBusy} aria-label="Close settings" className="rounded-lg px-3 py-2 text-zinc-400 hover:bg-zinc-800 hover:text-white">✕</button>
            </div>
            <section className="mb-7 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <h3 className="text-sm font-bold text-zinc-100">Manuscript files</h3>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">Save a portable project containing your book, chapters, outline and writing settings. Open it on this or another AetherScribe installation.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={saveProjectFile} disabled={!book} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40">Save Project (.aether)</button>
                <button type="button" onClick={() => projectFileInputRef.current?.click()} className="rounded-xl border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-zinc-200 hover:bg-zinc-800">Open Project</button>
                <input ref={projectFileInputRef} type="file" accept=".aether,.json,application/json" className="hidden" onChange={importProjectFile} />
              </div>
              <p className="mt-3 text-[11px] text-zinc-500">Automatic recovery remains enabled on this device. Use Save Project for a separate backup file.</p>
            </section>
            <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 sm:p-5">
              <h3 className="mb-2 text-sm font-bold text-zinc-100">AI provider</h3>
              <p className="mb-4 text-xs leading-relaxed text-zinc-400">Connect your own Google Gemini API key.</p>
              <div className="mb-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 text-xs leading-relaxed text-zinc-400">
                {apiKeyConfigured
                  ? (window.aetherDesktop ? 'Your Gemini API key is protected with Windows secure storage.' : 'Your Gemini API key is encrypted and saved on this device.')
                  : 'No personal API key is saved on this device. Add your key below to use your own Gemini quota.'}
              </div>
              <label htmlFor="gemini-api-key" className="mb-2 block text-xs font-semibold text-zinc-300">Gemini API key</label>
              <div className="flex gap-2">
                <input id="gemini-api-key" type={apiKeyShow ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={apiKeyDraft} onChange={(event) => { setApiKeyDraft(event.target.value); setApiKeyError(null); setApiKeyMessage(null); }} placeholder="Paste your Gemini API key" className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-3 sm:px-4 py-3 text-sm text-zinc-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20" />
                <button type="button" onClick={() => setApiKeyShow(value => !value)} className="shrink-0 rounded-xl border border-zinc-700 px-3 text-xs font-semibold text-zinc-300 hover:bg-zinc-800" aria-label={apiKeyShow ? 'Hide API key' : 'Show API key'}>{apiKeyShow ? 'Hide' : 'Show'}</button>
              </div>
              {apiKeyError && <p role="alert" className="mt-3 text-xs leading-relaxed text-red-400">{apiKeyError}</p>}
              {apiKeyMessage && <p role="status" className="mt-3 text-xs leading-relaxed text-emerald-400">{apiKeyMessage}</p>}
              <p className="mt-3 text-xs leading-relaxed text-zinc-500">Create a key in <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" className="text-indigo-400 underline underline-offset-2">Google AI Studio</a>. Your key is sent over HTTPS with AI requests and is not stored in the shared server settings.</p>
              <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button type="button" onClick={testApiKeyConnection} disabled={apiKeyBusy} className="rounded-xl border border-indigo-500/40 px-4 py-2.5 text-sm font-semibold text-indigo-200 hover:bg-indigo-500/10 disabled:opacity-50">{apiKeyBusy ? 'Checking…' : 'Test connection'}</button>
                <button type="button" onClick={saveDesktopApiKey} disabled={apiKeyBusy || apiKeyDraft.trim().length < 20} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50">{apiKeyBusy ? 'Saving…' : 'Save API key'}</button>
                {apiKeyConfigured && <button type="button" onClick={clearDesktopApiKey} disabled={apiKeyBusy} className="sm:col-span-2 rounded-xl border border-red-500/30 px-4 py-2.5 text-sm font-semibold text-red-300 hover:bg-red-500/10 disabled:opacity-50">Remove saved API key</button>}
              </div>
            </section>
          </section>
        </div>
      )}

      {/* Top Header / Navigation */}
      <nav className="no-print bg-zinc-900 border-b border-zinc-800 px-3 sm:px-5 py-3 sm:py-4 flex flex-wrap items-center justify-between gap-y-3 sticky top-0 z-50 shadow-md">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3 cursor-pointer group" onClick={reset}>
          <div className="h-9 w-9 sm:h-10 sm:w-10 shrink-0 overflow-hidden rounded-xl shadow-md shadow-indigo-950/30 transition-transform group-hover:scale-[1.03]">
            <img src="/aetherscribe.svg" alt="" className="h-full w-full object-cover" />
          </div>
          <div>
            <h1 className="text-xl font-black tracking-tighter text-zinc-100">AetherScribe</h1>
            <p className="text-[10px] text-zinc-500 font-bold uppercase tracking-widest leading-none">AI Literary Studio</p>
          </div>
        </div>
        
        <div className="flex w-full sm:w-auto flex-wrap items-center justify-end gap-2 sm:gap-3">
          {(status !== GenerationState.IDLE || book) && (
            <button type="button" onClick={() => setIsAuthorSidebarOpen(true)} aria-expanded={isAuthorSidebarOpen} aria-controls="author-console-drawer" className="inline-flex lg:hidden items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-700">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
              Console
            </button>
          )}
          <Button onClick={() => { setApiKeyError(null); setIsSettingsOpen(true); }} variant="secondary" className="whitespace-nowrap">
            <span className="inline-flex items-center gap-2"><span aria-hidden="true">⚙</span> Settings</span>
          </Button>
          {(status === GenerationState.COMPLETED || status === GenerationState.GENERATING_CONTENT || (status === GenerationState.ERROR && book)) && (
            <div className="flex max-w-full flex-wrap items-center justify-end gap-2 animate-in fade-in zoom-in duration-300">
              {status === GenerationState.GENERATING_CONTENT ? (
                <Button onClick={stopWriting} variant="secondary" className="border-red-500/30 text-red-400 hover:bg-red-500/10">
                  Stop Writing
                </Button>
              ) : (
                <Button onClick={reset} variant="secondary">New</Button>
              )}
              <span className="hidden lg:inline text-[11px] text-zinc-500" role="status">{saveState === "saved" ? "Auto-saved locally" : "Local save failed"}</span>
              <Button onClick={saveProjectFile} variant="secondary" title="Save a portable AetherScribe project">Save Project</Button>
              <Button onClick={copyToClipboard} variant="secondary" title="Copy the complete manuscript">
                {isCopied ? 'Copied' : 'Copy'}
              </Button>
              <Button onClick={saveAsDocx} variant="primary" title="Save an editable Word document. Text, headings, lists and equations remain editable." isLoading={isDocxSaving}>
                {isDocxSaving ? 'Creating editable DOCX…' : 'Save Editable DOCX'}
              </Button>
              {docxSaveMessage && <span className="max-w-[220px] text-[11px] text-zinc-400" role="status">{docxSaveMessage}</span>}
              <Button onClick={handleDownloadPdf} variant="primary" className="px-6" isLoading={isPdfSaving} disabled={!book?.chapters.length}>
                {!isPdfSaving && <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M3 3a1 1 0 011-1h8a1 1 0 01.707.293l4 4A1 1 0 0117 7v10a2 2 0 01-2 2H5a2 2 0 01-2-2V3zm8 0v4h4l-4-4zM9 9a1 1 0 012 0v3.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 111.414-1.414L9 12.586V9z" clipRule="evenodd" />
                </svg>}
                {isPdfSaving ? 'Creating PDF…' : 'Download PDF'}
              </Button>
              {pdfSaveMessage && <span className="max-w-[260px] text-[11px] text-zinc-400" role="status">{pdfSaveMessage}</span>}
            </div>
          )}
          {status === GenerationState.IDLE && (
            <div className="flex items-center gap-2 sm:gap-3">
              <input 
                type="text" 
                placeholder={creationMode === 'full-book' ? 'বইয়ের বিষয় লিখুন...' : 'যে বইটির মূল কথা জানতে চান তার নাম লিখুন...'} 
                className="min-w-0 flex-1 bg-zinc-800/50 border border-zinc-700 rounded-xl px-3 sm:px-5 py-3 text-sm w-24 sm:w-64 lg:w-80 xl:w-96 focus:ring-2 focus:ring-indigo-500 outline-none text-zinc-100 placeholder:text-zinc-500 transition-all focus:bg-zinc-800"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && startWriting()}
              />
              <Button
                type="button"
                variant="secondary"
                onClick={() => setIsConfigOpen(true)}
                aria-expanded={isConfigOpen}
                aria-controls="config-drawer"
                className="px-3 sm:px-4 py-3 whitespace-nowrap shrink-0"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-zinc-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
                </svg>
                <span className="hidden sm:inline">Configure</span>
              </Button>
              <Button onClick={startWriting} isLoading={status !== GenerationState.IDLE} className="px-4 sm:px-8 shadow-indigo-500/20 shadow-xl whitespace-nowrap shrink-0">
                {creationMode === 'full-book' ? 'Create Full Book' : 'Create Book Insights'}
              </Button>
            </div>
          )}
        </div>
      </nav>

      {/* Configuration Slide-Over Drawer */}
      <ConfigDrawer
        isOpen={isConfigOpen}
        config={bookConfig}
        onChange={setBookConfig}
        onClose={() => setIsConfigOpen(false)}
      />

      {/* Main Viewport */}
      <main className="flex-1 px-3 py-5 sm:px-5 sm:py-7 md:p-12 max-w-7xl mx-auto w-full min-w-0">
        {status === GenerationState.IDLE && !book && (
          <div className="text-center py-14 sm:py-20 md:py-28 max-w-4xl mx-auto animate-in fade-in slide-in-from-bottom-8 duration-700">
            <div className="mb-10">
              <p className="text-xs font-bold uppercase tracking-[0.28em] text-indigo-400 mb-4">A smarter way to read and write</p>
              <h2 className="text-4xl sm:text-5xl md:text-6xl font-black mb-5 sm:mb-6 title-font leading-[1.08] text-zinc-100 text-balance">
                {creationMode === 'full-book' ? 'Write a book readers want to stay with.' : 'Find the ideas that make a book unforgettable.'}
              </h2>
              <p className="text-zinc-400 text-base sm:text-lg md:text-xl leading-relaxed max-w-2xl mx-auto">
                {creationMode === 'full-book'
                  ? 'From the first page to the final thought, shape a complete reading experience with narrative flow, clear teaching, examples, mathematics, and carefully handled references.'
                  : 'Enter a title and explore the book’s central message, most memorable ideas, simple examples, and real-life value—then discover why the full work may be worth reading.'}
              </p>
            </div>

            <div className="mb-7 flex flex-wrap items-center justify-center gap-3">
              <label htmlFor="book-output-language" className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Book language</label>
              <select
                id="book-output-language"
                value={language}
                onChange={(event) => setLanguage(normalizeOutputLanguage(event.target.value))}
                className="min-w-[150px] rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-zinc-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30"
              >
                <option value="Bengali">বাংলা (Bangla)</option>
                <option value="English">English</option>
              </select>
              <span className="text-[11px] text-zinc-500">Arabic quotations stay in original script when relevant.</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-left mb-8">
              <button
                type="button"
                onClick={() => setCreationMode('full-book')}
                aria-pressed={creationMode === 'full-book'}
                className={`group rounded-2xl border p-5 md:p-6 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  creationMode === 'full-book'
                    ? 'bg-indigo-500/10 border-indigo-400/70 shadow-lg shadow-indigo-950/20'
                    : 'bg-zinc-900/50 border-zinc-800 hover:border-zinc-700 hover:bg-zinc-900'
                }`}
              >
                <div className="flex items-center justify-between mb-4">
                  <span className="w-11 h-11 rounded-xl bg-indigo-500/15 text-indigo-300 flex items-center justify-center text-xl">✦</span>
                  <span className={`text-[10px] uppercase tracking-widest font-bold ${creationMode === 'full-book' ? 'text-indigo-300' : 'text-zinc-600'}`}>
                    {creationMode === 'full-book' ? 'Selected' : 'Full length'}
                  </span>
                </div>
                <h3 className="text-lg font-bold text-zinc-100 mb-2">Full Book</h3>
                <p className="text-sm text-zinc-400 leading-relaxed">প্রথম পৃষ্ঠা থেকে শেষ ভাবনা পর্যন্ত—আকর্ষণীয় ভাষা, ধারাবাহিক অধ্যায়, সহজ ব্যাখ্যা, উদাহরণ ও পেশাদার পৃষ্ঠা বিন্যাসে একটি পূর্ণাঙ্গ বই।</p>
              </button>

              <button
                type="button"
                onClick={() => setCreationMode('book-insights')}
                aria-pressed={creationMode === 'book-insights'}
                className={`group rounded-2xl border p-5 md:p-6 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  creationMode === 'book-insights'
                    ? 'bg-indigo-500/10 border-indigo-400/70 shadow-lg shadow-indigo-950/20'
                    : 'bg-zinc-900/50 border-zinc-800 hover:border-zinc-700 hover:bg-zinc-900'
                }`}
              >
                <div className="flex items-center justify-between mb-4">
                  <span className="w-11 h-11 rounded-xl bg-emerald-500/10 text-emerald-300 flex items-center justify-center text-xl">◎</span>
                  <span className={`text-[10px] uppercase tracking-widest font-bold ${creationMode === 'book-insights' ? 'text-indigo-300' : 'text-zinc-600'}`}>
                    {creationMode === 'book-insights' ? 'Selected' : 'Quick insight'}
                  </span>
                </div>
                <h3 className="text-lg font-bold text-zinc-100 mb-2">Book Insights</h3>
                <p className="text-sm text-zinc-400 leading-relaxed">বইয়ের নাম লিখুন—তার সবচেয়ে মূল্যবান ধারণাগুলো বুঝুন, মনে রাখুন, কাজে লাগান এবং পুরো বইটি পড়ার আগ্রহ খুঁজে নিন।</p>
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs text-zinc-400 mb-12 tabular-nums">
              <span>Tone: <span className="text-zinc-200 font-medium">{bookConfig.tone}</span></span>
              <span aria-hidden="true">·</span>
              <span>Audience: <span className="text-zinc-200 font-medium">{bookConfig.targetAudience}</span></span>
              <span aria-hidden="true">·</span>
              {creationMode === 'full-book' && (
                <>
                  <span><span className="text-zinc-200 font-medium">{bookConfig.chapterCount}</span> Chapters</span>
                  <span aria-hidden="true">·</span>
                  <span>Math: <span className="text-zinc-200 font-medium">{MATH_MODE_LABELS[bookConfig.mathMode]}</span></span>
                </>
              )}
              <span>Learn: <span className="text-zinc-200 font-medium">{LEARNING_MODE_LABELS[bookConfig.learningMode]}</span></span>
              <span aria-hidden="true">·</span>
              <span>Sources: <span className="text-zinc-200 font-medium">{REFERENCE_STYLE_LABELS[bookConfig.referenceStyle]}</span></span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setIsConfigOpen(true)}
                className="text-indigo-400 hover:text-indigo-300 underline underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
              >
                Adjust settings
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-left">
              {[
                { title: "Deep Prose", desc: "কোনো AI ক্লিশে নেই। মানুষের মতো গভীর ও সাহিত্যিক গদ্য।" },
                { title: "Smart Layout", desc: "পারফেক্ট মার্জিন, ড্রপ ক্যাপ এবং প্রফেশনাল সূচিপত্র।" },
                { title: "Ready to Print", desc: "এক ক্লিকে PDF তৈরি করুন এবং সরাসরি প্রিন্ট দিন।" }
              ].map((feature, i) => (
                <div key={i} className="bg-zinc-900/40 p-6 rounded-2xl border border-zinc-800 hover:border-zinc-700 transition-colors">
                  <h4 className="font-bold text-zinc-100 mb-2">{feature.title}</h4>
                  <p className="text-zinc-500 text-sm leading-relaxed">{feature.desc}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {(status !== GenerationState.IDLE || book) && (
          <div className="flex min-w-0 flex-col lg:flex-row gap-5 sm:gap-8 lg:gap-12">
            {/* Real-time Status Console */}
            <div className={`no-print ${isAuthorSidebarOpen ? "fixed inset-0 z-[100] flex lg:static lg:block" : "hidden lg:block"}`}>
              <button type="button" onClick={() => setIsAuthorSidebarOpen(false)} aria-label="Close author console" className={`absolute inset-0 bg-black/70 lg:hidden ${isAuthorSidebarOpen ? "block" : "hidden"}`} />
              <aside id="author-console-drawer" className="relative z-10 h-full w-[min(88vw,22rem)] shrink-0 overflow-y-auto lg:h-auto lg:w-80 lg:overflow-visible">
              <div className="bg-zinc-900 border border-zinc-800 rounded-none lg:rounded-3xl p-5 sm:p-6 lg:p-8 lg:sticky lg:top-28 shadow-2xl backdrop-blur-sm">
                <div className="flex items-center gap-3 mb-6">
                   <div className="flex space-x-1">
                      <div className="w-1.5 h-1.5 rounded-full bg-red-500"></div>
                      <div className="w-1.5 h-1.5 rounded-full bg-yellow-500"></div>
                      <div className="w-1.5 h-1.5 rounded-full bg-green-500"></div>
                   </div>
                   <h3 className="text-[10px] uppercase font-black tracking-[0.2em] text-zinc-500">Author Console</h3>
                    <button type="button" onClick={() => setIsAuthorSidebarOpen(false)} aria-label="Close author console" className="ml-auto rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 lg:hidden">Close</button>
                </div>

                <div className="mb-4 flex items-center gap-2 text-[11px]">
                  <span className={`h-1.5 w-1.5 rounded-full ${saveState === 'saved' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                  <span className={saveState === 'saved' ? 'text-zinc-500' : 'text-amber-300'}>
                    {saveState === 'saved' ? 'Draft saved on this device' : 'Local autosave unavailable — export a backup'}
                  </span>
                </div>
                {book && (
                  <div className="mb-6 grid grid-cols-2 gap-2">
                    <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-zinc-500">Words written</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-zinc-100">{draftWordCount.toLocaleString()}</p>
                      {status === GenerationState.GENERATING_CONTENT && (
                        <p className="mt-1 text-[10px] text-indigo-300 tabular-nums">{liveWordCount.toLocaleString()} live words</p>
                      )}
                    </div>
                    <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-zinc-500">Chapters</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-zinc-100">{book.chapters.length}<span className="ml-1 text-xs font-normal text-zinc-500">/ {book.tableOfContents.length}</span></p>
                    </div>
                  </div>
                )}
                <div className="mb-8 pb-6 border-b border-zinc-800 text-xs text-zinc-400 leading-relaxed tabular-nums">
                  <span>{(book?.config ?? bookConfig).tone}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{(book?.config ?? bookConfig).targetAudience}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{creationMode === 'book-insights' ? 'Book Insights' : displayConfig.chapterCount + ' Chapters'}</span>
                  <span aria-hidden="true"> · </span>
                  <span>Learn: {LEARNING_MODE_LABELS[displayConfig.learningMode ?? 'one-pass']}</span>
                  <span aria-hidden="true"> · </span>
                  <span>Math: {MATH_MODE_LABELS[displayConfig.mathMode ?? 'automatic']}</span>
                  <span aria-hidden="true"> · </span>
                  <span>Sources: {REFERENCE_STYLE_LABELS[displayConfig.referenceStyle ?? 'balanced']}</span>
                  <span aria-hidden="true"> · </span>
                  <span>Margins: {displayConfig.pageMargin ?? 'standard'}</span>
                </div>
                
                <div className="space-y-8">
                  <div className="relative pl-6 border-l-2 border-zinc-800">
                    <div className={`absolute -left-[5px] top-0 w-2 h-2 rounded-full ${status === GenerationState.GENERATING_TOC ? 'bg-indigo-500 ring-4 ring-indigo-500/20' : 'bg-green-500'}`}></div>
                    <p className={`text-xs font-black mb-1 ${status === GenerationState.GENERATING_TOC ? 'text-indigo-400' : 'text-zinc-400'}`}>01. ARCHITECTURE</p>
                    <p className="text-sm text-zinc-500">{creationMode === 'book-insights' ? 'Identifying the book and shaping its key ideas.' : 'Designing a clear, progressive chapter structure.'}</p>
                  </div>

                  <div className="relative pl-6 border-l-2 border-zinc-800">
                    <div className={`absolute -left-[5px] top-0 w-2 h-2 rounded-full ${status === GenerationState.GENERATING_CONTENT ? 'bg-indigo-500 ring-4 ring-indigo-500/20' : status === GenerationState.COMPLETED ? 'bg-green-500' : 'bg-zinc-800'}`}></div>
                    <p className={`text-xs font-black mb-1 ${status === GenerationState.GENERATING_CONTENT ? 'text-indigo-400' : status === GenerationState.COMPLETED ? 'text-zinc-400' : 'text-zinc-600'}`}>02. COMPOSITION</p>
                    <p className="text-sm text-zinc-500">{liveChapterContent ? 'Writing live in your manuscript preview.' : 'Preparing the next section.'}</p>
                  </div>
                </div>
                
                {currentGeneratingChapter && (
                  <div className="mt-12 p-5 bg-indigo-600/5 rounded-2xl border border-indigo-500/10">
                    <p className="text-[9px] text-indigo-400 uppercase font-black tracking-widest mb-2 flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
                      Live Writing
                    </p>
                    <p className="text-sm text-zinc-200 font-serif italic">{currentGeneratingChapter}</p>
                    <p className="text-xs text-zinc-500 mt-2">{liveChapterContent.length.toLocaleString()} characters drafted</p>
                  </div>
                )}

                {status === GenerationState.COMPLETED && (
                  <div className="mt-10 p-5 bg-green-500/5 border border-green-500/10 rounded-2xl animate-in zoom-in-95 duration-500">
                    <p className="text-green-400 text-sm font-black mb-2 flex items-center gap-2">
                       <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                       </svg>
                       Manuscript Ready
                    </p>
                    <p className="text-zinc-500 text-xs leading-relaxed">
                       আপনার বইটি সম্পূর্ণ হয়েছে। PDF ফাইল ডাউনলোড করতে "Download PDF" বাটনে ক্লিক করুন।
                    </p>
                  </div>
                )}

                {status === GenerationState.ERROR && (
                  <div className="mt-10 p-5 bg-red-500/5 border border-red-500/20 rounded-2xl animate-in zoom-in-95 duration-300">
                    <p className="text-amber-400 text-sm font-black mb-2">Generation Paused</p>
                    <p className="text-zinc-400 text-xs leading-relaxed mb-4">
                      {errorMessage || 'An error occurred while generating the book.'}
                    </p>
                    {canContinueBook && (
                      <Button onClick={continueWriting} variant="primary" className="w-full text-xs mb-2">
                        Continue from Chapter {book?.chapters.length ? book.chapters.length + 1 : 1}
                      </Button>
                    )}
                    <Button onClick={reset} variant="secondary" className="w-full text-xs">
                      Start Over
                    </Button>
                  </div>
                )}
              </div>
              </aside>
            </div>

            {/* Book Preview */}
            <div className="flex-1 w-full flex flex-col items-center">
              {status !== GenerationState.IDLE && (
                <section aria-label="Writing progress" className="no-print mb-4 w-full max-w-[1040px] rounded-2xl border border-zinc-200 bg-white px-4 py-4 text-zinc-800 shadow-sm">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Manuscript progress</p>
                      <p className="mt-1 text-sm font-medium text-zinc-700">{progressDetail}</p>
                    </div>
                    <span className={`text-sm font-semibold tabular-nums ${status === GenerationState.COMPLETED ? 'text-emerald-700' : 'text-zinc-700'}`}>
                      {status === GenerationState.COMPLETED ? 'Complete' : status === GenerationState.ERROR ? 'Paused' : `${progressPercent}%`}
                    </span>
                  </div>
                  <div
                    className="h-2 overflow-hidden rounded-full bg-zinc-100"
                    role="progressbar"
                    aria-label="Manuscript completion"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progressPercent}
                  >
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ${status === GenerationState.COMPLETED ? 'bg-emerald-600' : 'bg-zinc-700'}`}
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap justify-between gap-2 text-[11px] text-zinc-500 tabular-nums">
                    <span>{creationMode === 'book-insights' ? (status === GenerationState.COMPLETED ? '1 of 1 guide complete' : 'Guide in progress') : progressDetail}</span>
                    <span>{draftWordCount.toLocaleString()} words written{status === GenerationState.GENERATING_CONTENT && liveWordCount > 0 ? ` · ${liveWordCount.toLocaleString()} in the current chapter` : ''}</span>
                  </div>
                </section>
              )}
              {book && (
                <div className="no-print mb-4 w-full max-w-[1040px] rounded-2xl border border-zinc-800 bg-zinc-900/90 px-4 py-3 shadow-xl">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-indigo-300">Reading view</p>
                      <p className="text-xs text-zinc-500">Adjust the manuscript to your reading comfort.</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center rounded-xl border border-zinc-700 bg-zinc-950/60 p-1" aria-label="Text size">
                        <button type="button" onClick={() => setReaderFontSize(size => Math.max(14, size - 1))} disabled={readerFontSize <= 14} aria-label="Decrease text size" className="h-8 w-9 rounded-lg text-sm font-bold text-zinc-300 hover:bg-zinc-800 disabled:opacity-30">A−</button>
                        <span className="min-w-10 text-center text-[11px] tabular-nums text-zinc-500">{readerFontSize}px</span>
                        <button type="button" onClick={() => setReaderFontSize(size => Math.min(22, size + 1))} disabled={readerFontSize >= 22} aria-label="Increase text size" className="h-8 w-9 rounded-lg text-sm font-bold text-zinc-300 hover:bg-zinc-800 disabled:opacity-30">A+</button>
                      </div>
                      <div className="flex items-center rounded-xl border border-zinc-700 bg-zinc-950/60 p-1" aria-label="Reading theme">
                        {([['paper', 'Paper'], ['sepia', 'Sepia'], ['night', 'Night']] as const).map(([value, label]) => (
                          <button key={value} type="button" onClick={() => setReaderTheme(value)} aria-pressed={readerTheme === value} className={`rounded-lg px-2.5 py-2 text-[11px] font-semibold transition-colors ${readerTheme === value ? 'bg-indigo-500/20 text-indigo-200' : 'text-zinc-400 hover:text-zinc-100'}`}>{label}</button>
                        ))}
                      </div>
                      <div className="flex items-center rounded-xl border border-zinc-700 bg-zinc-950/60 p-1" aria-label="Line spacing">
                        <button type="button" onClick={() => setReaderLineHeight(1.7)} aria-pressed={readerLineHeight === 1.7} className={`rounded-lg px-2.5 py-2 text-[11px] font-semibold ${readerLineHeight === 1.7 ? 'bg-indigo-500/20 text-indigo-200' : 'text-zinc-400 hover:text-zinc-100'}`}>Compact</button>
                        <button type="button" onClick={() => setReaderLineHeight(1.95)} aria-pressed={readerLineHeight === 1.95} className={`rounded-lg px-2.5 py-2 text-[11px] font-semibold ${readerLineHeight === 1.95 ? 'bg-indigo-500/20 text-indigo-200' : 'text-zinc-400 hover:text-zinc-100'}`}>Relaxed</button>
                      </div>
                      <button type="button" onClick={() => setReaderWidth(width => width === 'comfortable' ? 'wide' : 'comfortable')} aria-pressed={readerWidth === 'wide'} className="rounded-xl border border-zinc-700 bg-zinc-950/60 px-3 py-2 text-[11px] font-semibold text-zinc-300 hover:border-indigo-500/60 hover:text-white">{readerWidth === 'wide' ? 'Wide page' : 'Comfort width'}</button>
                    </div>
                  </div>
                </div>
              )}
              <div 
                ref={bookRef}
                dir="auto"
                style={{ maxWidth: readerWidth === 'wide' ? '1040px' : '850px' }}
                className={`book-container reader-page reader-theme-${readerTheme} shadow-[0_24px_55px_-20px_rgba(0,0,0,0.4)] md:shadow-[0_50px_100px_-20px_rgba(0,0,0,0.5)] rounded-sm ${pagePaddingClass} w-full max-w-none book-font relative transition-all duration-500 min-h-[70vh] md:min-h-[1000px] break-words`}
              >
                {!book && status === GenerationState.GENERATING_TOC && (
                  <div className="flex flex-col items-center justify-center h-[60vh] text-zinc-300">
                    <div className="animate-spin rounded-full h-20 w-20 border-t-2 border-b-2 border-indigo-500 mb-8"></div>
                    <p className="italic text-xl font-serif">Curating the creative vision...</p>
                  </div>
                )}

                {!book && status === GenerationState.ERROR && (
                  <div className="flex flex-col items-center justify-center h-[60vh] text-center max-w-md mx-auto">
                    <p className="text-xl font-bold text-zinc-800 mb-3 title-font">Unable to Generate Book</p>
                    <p className="text-sm text-zinc-600 mb-6">{errorMessage || 'An unexpected error occurred. Please try again.'}</p>
                    <Button onClick={reset} variant="primary">Try Again</Button>
                  </div>
                )}

                {book && (
                  <div className="animate-in fade-in duration-1000">
                    {/* Professional Title Page */}
                    <div className="book-title-page text-center py-40 mb-40 flex flex-col items-center justify-center border-b-8 border-double border-zinc-100">
                      <h1 className="text-4xl md:text-5xl font-semibold title-font mb-6 leading-[1.12] tracking-tight">{book.title}</h1>
                      {book.subtitle && <p className="max-w-2xl text-lg md:text-2xl italic leading-relaxed text-zinc-500 mb-10">{book.subtitle}</p>}
                      <div className="w-32 h-0.5 bg-zinc-800 mb-12"></div>
                      <p className="text-3xl uppercase tracking-[0.3em] font-light italic text-zinc-500">By {book.author}</p>
                      <div className="mt-40 text-zinc-400 uppercase tracking-[0.5em] text-[10px] border border-zinc-100 px-6 py-2 rounded-full">{book.genre}</div>
                    </div>

                    {(book.bookPromise || book.centralQuestion) && (
                      <div className="book-opening-note page-break min-h-[55vh] flex flex-col justify-center py-24 mb-20 max-w-2xl mx-auto">
                        <p className="text-xs font-bold uppercase tracking-[0.28em] text-zinc-400 mb-8">A note before you begin</p>
                        {book.bookPromise && <p className="title-font text-3xl md:text-4xl leading-relaxed mb-12">{book.bookPromise}</p>}
                        {book.centralQuestion && <blockquote className="border-l-4 border-zinc-300 pl-6 text-xl md:text-2xl italic leading-relaxed text-zinc-500">{book.centralQuestion}</blockquote>}
                      </div>
                    )}

                    {/* Table of Contents */}
                    <div className="book-toc page-break py-24 mb-40">
                      <h2 className="text-3xl title-font mb-16 text-center font-semibold">Table of Contents</h2>
                      <div className="max-w-md mx-auto">
                        <ul className="space-y-8">
                          {book.tableOfContents.map((title, idx) => (
                            <li key={idx} className="flex items-end gap-4">
                              <span className="text-zinc-500 font-serif text-xl w-8 leading-none">{idx + 1}</span>
                              {creationMode === 'full-book' ? (
                                <a href={`#chapter-${idx + 1}`} className="text-base flex-1 border-b border-dotted border-zinc-200 pb-1 leading-relaxed text-zinc-800 hover:text-indigo-600 hover:border-indigo-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
                                  {title}
                                </a>
                              ) : (
                                <span className="text-base flex-1 border-b border-dotted border-zinc-200 pb-1 leading-relaxed text-zinc-800">{title}</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Chapters */}
                    {book.chapters.map((chapter, idx) => (
                      <div key={chapter.id} id={`chapter-${idx + 1}`} className="chapter-page page-break pt-24 mb-40 last:mb-0 relative">
                        <div className="chapter-title-container mb-24 text-center">
                          <p className="text-zinc-400 uppercase tracking-[0.5em] text-[10px] mb-6 font-bold">{creationMode === 'book-insights' ? 'Book Insights' : 'Chapter ' + (idx + 1)}</p>
                          <h2 className="text-3xl md:text-4xl book-font font-semibold leading-tight tracking-tight">{chapter.title}</h2>
                          {creationMode === 'full-book' && book.chapterPlans?.[idx]?.purpose && (
                            <p className="mx-auto mt-6 max-w-xl text-sm md:text-base leading-relaxed text-zinc-500">{book.chapterPlans[idx].purpose}</p>
                          )}
                          <button type="button" onClick={() => startChapterEdit(chapter)} disabled={status === GenerationState.GENERATING_CONTENT} className="no-print mt-5 inline-flex items-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-500 hover:border-indigo-300 hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40">
                            <span aria-hidden="true">✎</span> Edit chapter
                          </button>
                        </div>
                        {editingChapterId === chapter.id ? (
                          <div className="no-print space-y-3">
                            <label htmlFor={`chapter-editor-${chapter.id}`} className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">Edit chapter in Markdown</label>
                            <textarea id={`chapter-editor-${chapter.id}`} value={chapterDraft} onChange={(event) => setChapterDraft(event.target.value)} spellCheck className="min-h-[620px] w-full resize-y rounded-xl border border-zinc-300 bg-white p-5 font-mono text-sm leading-relaxed text-zinc-800 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
                            <div className="flex flex-wrap justify-end gap-2">
                              <button type="button" onClick={cancelChapterEdit} className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-semibold text-zinc-600 hover:bg-zinc-100">Cancel</button>
                              <button type="button" onClick={saveChapterEdit} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">Save chapter</button>
                            </div>
                          </div>
                        ) : (
                          <div className="chapter-body text-base book-font leading-relaxed" style={{ fontSize: `${readerFontSize}px`, lineHeight: readerLineHeight }}>
                            {renderedChapterContent.get(chapter.id) ?? []}
                          </div>
                        )}
                        
                        {/* On-screen page number for preview */}
                        <div className="no-print mt-24 pt-8 border-t border-zinc-100 text-center text-zinc-300 text-sm italic font-serif">
                          — {idx + 3} —
                        </div>
                      </div>
                    ))}

                    {status === GenerationState.GENERATING_CONTENT && currentGeneratingChapter && (
                      <div className="chapter-page live-writing-page mt-16 border-t border-dashed border-zinc-200 pt-10">
                        <div className="no-print mb-8 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-[10px] uppercase tracking-[0.24em] font-bold text-indigo-500 mb-2">Live manuscript</p>
                            <h2 className="title-font text-2xl font-bold text-zinc-800">{currentGeneratingChapter}</h2>
                          </div>
                          <span className="inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-indigo-600">
                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
                            Live
                          </span>
                        </div>
                        <div className="chapter-body text-base book-font leading-relaxed" style={{ fontSize: `${readerFontSize}px`, lineHeight: readerLineHeight }}>
                          {liveChapterContent
                            ? renderedLiveChapterContent
                            : <p className="text-zinc-400 italic">Preparing the first lines...</p>}
                          <span className="no-print inline-block ml-1 text-indigo-500 animate-pulse">▍</span>
                        </div>
                      </div>
                    )}

                    {/* One shared footer keeps print pagination clean. */}
                    <div className="hidden print:flex print-footer">
                      <div className="page-number"></div>
                    </div>

                    {/* Writing In Progress Indicator */}
                    {status === GenerationState.GENERATING_CONTENT && (
                      <div className="mt-24 p-16 bg-zinc-50/50 rounded-3xl border-2 border-dotted border-zinc-200 flex flex-col items-center justify-center gap-8 animate-pulse no-print">
                        <div className="flex gap-3">
                           <div className="w-2.5 h-2.5 rounded-full bg-indigo-500 animate-bounce"></div>
                           <div className="w-2.5 h-2.5 rounded-full bg-indigo-500 animate-bounce delay-100"></div>
                           <div className="w-2.5 h-2.5 rounded-full bg-indigo-500 animate-bounce delay-200"></div>
                        </div>
                        <p className="italic text-zinc-400 text-lg font-serif">{creationMode === 'book-insights' ? 'AetherScribe is shaping the book’s central ideas into a clear guide...' : 'AetherScribe is drafting the next chapter...'}</p>
                      </div>
                    )}

                    {/* Error Notice Mid-Book */}
                    {status === GenerationState.ERROR && (
                      <div className="mt-16 p-8 bg-red-50 rounded-2xl border border-red-200 text-center no-print">
                        <p className="text-base font-bold text-red-900 mb-2 title-font">Generation Paused</p>
                        <p className="text-sm text-red-700 mb-5">{errorMessage || 'An error occurred while generating the next chapter.'}</p>
                        <Button onClick={reset} variant="secondary" className="mx-auto">Start Over</Button>
                      </div>
                    )}

                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Footer Branding */}
      <footer className="no-print bg-zinc-900 border-t border-zinc-800 p-8 sm:p-12 md:p-16 text-center">
        <div className="max-w-4xl mx-auto flex flex-col items-center">
          <div className="mb-8 h-12 w-12 overflow-hidden rounded-2xl shadow-lg shadow-indigo-950/30">
            <img src="/aetherscribe.svg" alt="AetherScribe" className="h-full w-full object-cover" />
          </div>
          <p className="text-zinc-500 text-sm mb-6 max-w-sm leading-relaxed font-medium">
            Professional AI Authorship Suite. Designed for novelists, historians, and thinkers.
          </p>
          <div className="flex justify-center gap-10 text-zinc-600 text-[10px] uppercase tracking-[0.3em] font-black">
            <span className="hover:text-indigo-400 cursor-pointer transition-colors">Privacy Charter</span>
            <span className="hover:text-indigo-400 cursor-pointer transition-colors">Usage Policy</span>
            <span className="hover:text-indigo-400 cursor-pointer transition-colors">Studio API</span>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default App;
