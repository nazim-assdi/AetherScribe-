
import React, { useEffect, useState, useRef, useCallback } from 'react';
import { Book, BookConfig, DEFAULT_BOOK_CONFIG, GenerationState, Chapter, normalizeManuscriptVisuals, stripInternalManuscriptArtifacts } from './types';
import ManuscriptVisuals, { manuscriptVisualsToHtml } from './components/ManuscriptVisuals';
import MathematicsContentPreview from './components/MathematicsContentPreview';
import { manuscriptContentToHtml, manuscriptMathStyles } from './utils/manuscriptMath';
import { AIProvider, AIProviderKeys, generateBookStructure, generateChapterContent, testAIProviderKey } from './services/geminiService';
import Button from './components/Button';
import ConfigDrawer from './components/ConfigDrawer';
import GeminiKeyDrawer from './components/GeminiKeyDrawer';

const WORKSPACE_KEY = 'aetherscribe.workspace.v1';
const LEGACY_GEMINI_KEY_STORAGE = 'aetherscribe.gemini.key.v1';

interface PartialChapterDraft { index: number; title: string; content: string; }
interface SecureKeyStoreBridge {
  getApiKeys: () => Promise<Partial<AIProviderKeys>>;
  setApiKey: (provider: AIProvider, key: string) => Promise<void>;
  removeApiKey: (provider: AIProvider) => Promise<void>;
}
const getSecureKeyStore = () => (window as Window & { aetherSecureStore?: SecureKeyStoreBridge }).aetherSecureStore;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeBookConfig = (value: unknown): BookConfig => {
  const raw = isRecord(value) ? value : {};
  const chapterCount = Number(raw.chapterCount);
  return {
    tone: typeof raw.tone === 'string' && raw.tone.trim() ? raw.tone.trim().slice(0, 100) : DEFAULT_BOOK_CONFIG.tone,
    targetAudience: typeof raw.targetAudience === 'string' && raw.targetAudience.trim()
      ? raw.targetAudience.trim().slice(0, 120)
      : DEFAULT_BOOK_CONFIG.targetAudience,
    chapterCount: Number.isFinite(chapterCount)
      ? Math.max(3, Math.min(12, Math.round(chapterCount)))
      : DEFAULT_BOOK_CONFIG.chapterCount,
    customNote: typeof raw.customNote === 'string' ? raw.customNote.slice(0, 300) : '',
  };
};

const createEmptyWorkspace = () => ({
  topic: '',
  book: null as Book | null,
  bookConfig: { ...DEFAULT_BOOK_CONFIG },
  language: 'Bengali',
  partialChapter: null as PartialChapterDraft | null,
  status: GenerationState.IDLE,
});

const loadWorkspace = () => {
  try {
    const raw = localStorage.getItem(WORKSPACE_KEY);
    if (!raw) return createEmptyWorkspace();

    const saved: unknown = JSON.parse(raw);
    if (!isRecord(saved)) return createEmptyWorkspace();

    let book: Book | null = null;
    if (
      isRecord(saved.book) &&
      typeof saved.book.title === 'string' &&
      Array.isArray(saved.book.tableOfContents) &&
      Array.isArray(saved.book.chapters)
    ) {
      const rawTitles = saved.book.tableOfContents as unknown[];
      const tableOfContents: string[] = rawTitles
        .flatMap((item): string[] => {
          if (typeof item !== 'string' || !item.trim()) return [];
          return [item.trim().slice(0, 300)];
        })
        .slice(0, 12);
      const chapters = saved.book.chapters
        .filter((item): item is Record<string, unknown> & { title: string; content: string } =>
          isRecord(item) && typeof item.title === 'string' && typeof item.content === 'string')
        .map((item, index): Chapter => ({
          id: typeof item.id === 'string' && item.id ? item.id : `restored-${index + 1}`,
          title: item.title.trim().slice(0, 300),
          content: stripInternalManuscriptArtifacts(item.content),
          summary: typeof item.summary === 'string' ? item.summary.slice(0, 4000) : '',
          visuals: normalizeManuscriptVisuals(item.visuals),
        }))
        .slice(0, tableOfContents.length);

      if (tableOfContents.length > 0) {
        book = {
          title: saved.book.title.trim().slice(0, 500) || 'Untitled Book',
          author: typeof saved.book.author === 'string' ? saved.book.author.slice(0, 200) : 'Author',
          genre: typeof saved.book.genre === 'string' ? saved.book.genre.slice(0, 120) : 'General',
          tableOfContents,
          chapters,
          config: normalizeBookConfig(saved.book.config ?? saved.bookConfig),
        };
      }
    }

    const config = normalizeBookConfig(saved.bookConfig ?? book?.config);
    const language = 'Bengali';
    const candidateDraft = saved.partialChapter;
    const partialChapter =
      book &&
      isRecord(candidateDraft) &&
      typeof candidateDraft.index === 'number' &&
      Number.isInteger(candidateDraft.index) &&
      candidateDraft.index === book.chapters.length &&
      candidateDraft.index >= 0 &&
      candidateDraft.index < book.tableOfContents.length &&
      candidateDraft.title === book.tableOfContents[candidateDraft.index] &&
      typeof candidateDraft.content === 'string'
        ? {
            index: candidateDraft.index as number,
            title: candidateDraft.title as string,
            content: stripInternalManuscriptArtifacts(candidateDraft.content).slice(0, 150000),
          }
        : null;

    const isComplete = Boolean(book && book.chapters.length >= book.tableOfContents.length);
    return {
      topic: typeof saved.topic === 'string' ? saved.topic.slice(0, 2000) : '',
      book,
      bookConfig: config,
      language,
      partialChapter,
      status: isComplete ? GenerationState.COMPLETED : (book ? GenerationState.STOPPED : GenerationState.IDLE),
    };
  } catch {
    return createEmptyWorkspace();
  }
};

const App: React.FC = () => {
  const [initialWorkspace] = useState(loadWorkspace);
  const [topic, setTopic] = useState(initialWorkspace.topic);
  const [status, setStatus] = useState<GenerationState>(initialWorkspace.status);
  const [book, setBook] = useState<Book | null>(initialWorkspace.book);
  const [language, setLanguage] = useState(initialWorkspace.language || 'Bengali');
  const [currentGeneratingChapter, setCurrentGeneratingChapter] = useState<string | null>(null);
  const [currentChapterChars, setCurrentChapterChars] = useState(0);
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
    const [showPrintTip, setShowPrintTip] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bookConfig, setBookConfig] = useState<BookConfig>(initialWorkspace.bookConfig);
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [isGeminiKeyOpen, setIsGeminiKeyOpen] = useState(false);
  const closeConfigDrawer = useCallback(() => setIsConfigOpen(false), []);
  const closeGeminiKeyDrawer = useCallback(() => setIsGeminiKeyOpen(false), []);
  const [apiKeys, setApiKeys] = useState<AIProviderKeys>({ deepseek: '', gemini: '', openai: '' });
  const [apiKeyReady, setApiKeyReady] = useState(false);
  const [partialChapter, setPartialChapter] = useState<PartialChapterDraft | null>(initialWorkspace.partialChapter);
  const partialChapterRef = useRef<PartialChapterDraft | null>(initialWorkspace.partialChapter);
  const activeBookRef = useRef<Book | null>(initialWorkspace.book);
  const stopWritingRef = useRef(false);
  const generationLockRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const bookRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const restoreApiKeys = async () => {
      const restored: AIProviderKeys = { deepseek: '', gemini: '', openai: '' };
      let legacyGeminiKey = '';
      try {
        try { legacyGeminiKey = localStorage.getItem(LEGACY_GEMINI_KEY_STORAGE) || ''; } catch { /* browser storage may be blocked */ }
        const secureStore = getSecureKeyStore();
        if (secureStore) {
          try {
            const saved = await secureStore.getApiKeys();
            for (const provider of ['deepseek', 'gemini', 'openai'] as AIProvider[]) {
              const value = saved?.[provider];
              if (typeof value === 'string') restored[provider] = value;
            }
            if (legacyGeminiKey && !restored.gemini) {
              await secureStore.setApiKey('gemini', legacyGeminiKey);
              restored.gemini = legacyGeminiKey;
            }
            if (legacyGeminiKey) { try { localStorage.removeItem(LEGACY_GEMINI_KEY_STORAGE); } catch { /* ignore */ } }
          } catch {
            if (legacyGeminiKey) {
              restored.gemini = legacyGeminiKey;
              try { localStorage.removeItem(LEGACY_GEMINI_KEY_STORAGE); } catch { /* ignore */ }
            }
            if (!cancelled) setErrorMessage('Windows secure API-key storage could not be read. Re-enter and save your provider keys in Settings.');
          }
        } else if (legacyGeminiKey) {
          restored.gemini = legacyGeminiKey;
          try { localStorage.removeItem(LEGACY_GEMINI_KEY_STORAGE); } catch { /* ignore */ }
        }
      } catch {
        if (!cancelled) setErrorMessage('Could not restore the saved provider keys. Add them again in Settings.');
      } finally {
        if (!cancelled) { setApiKeys(restored); setApiKeyReady(true); }
      }
    };
    void restoreApiKeys();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    partialChapterRef.current = partialChapter;
  }, [partialChapter]);

  useEffect(() => {
    activeBookRef.current = book;
  }, [book]);

  useEffect(() => {
    if (!book && !topic.trim()) {
      try { localStorage.removeItem(WORKSPACE_KEY); } catch (error) { console.warn('Workspace cleanup unavailable:', error); }
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
          topic,
          book,
          bookConfig,
          language,
          partialChapter,
          status: book ? status : GenerationState.IDLE,
          savedAt: new Date().toISOString(),
        }));
      } catch (error) {
        console.warn('Workspace autosave unavailable:', error);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [book, topic, bookConfig, language, partialChapter, status]);

  const startWriting = async () => {
    if (generationLockRef.current || (!topic.trim() && !book)) return;
    if (!apiKeyReady) {
      setErrorMessage('Checking saved API key. Please try again in a moment.');
      return;
    }
    if (![apiKeys.deepseek, apiKeys.gemini, apiKeys.openai].some((key: string) => key.trim())) {
      setIsGeminiKeyOpen(true);
      setErrorMessage('Add at least one DeepSeek, Gemini, or OpenAI API key before generating a book.');
      return;
    }
    generationLockRef.current = true;
    setIsConfigOpen(false);
    stopWritingRef.current = false;
    setErrorMessage(null);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      let activeBook = book;
      let activeLanguage = language;
      const activeConfig = { ...(activeBook?.config ?? bookConfig) };

      if (!activeBook) {
        setStatus(GenerationState.GENERATING_TOC);
        const structure = await generateBookStructure(topic.trim(), activeConfig, controller.signal, apiKeys);
        if (stopWritingRef.current) return;
        const chapterTitles = Array.isArray(structure?.tableOfContents)
          ? structure.tableOfContents.filter((item) => typeof item === 'string' && Boolean(item.trim())).map((item) => item.trim()).slice(0, 12)
          : [];
        const expectedChapterCount = activeConfig.chapterCount;
        if (
          typeof structure?.title !== 'string' || !structure.title.trim() ||
          chapterTitles.length !== expectedChapterCount
        ) {
          throw new Error('The AI returned an incomplete book outline. Your topic is saved; choose Retry Generation to try again.');
        }
        activeLanguage = 'Bengali';
        setLanguage(activeLanguage);
        activeBook = {
          title: structure.title.trim().slice(0, 500),
          author: typeof structure.author === 'string' && structure.author.trim() ? structure.author.trim().slice(0, 200) : 'Author',
          genre: typeof structure.genre === 'string' && structure.genre.trim() ? structure.genre.trim().slice(0, 120) : 'General',
          tableOfContents: chapterTitles,
          chapters: [],
          config: activeConfig
        };
        setBook(activeBook);
        activeBookRef.current = activeBook;
        try {
          localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
            topic, book: activeBook, bookConfig: activeConfig, language: activeLanguage, partialChapter: null,
            status: GenerationState.STOPPED, savedAt: new Date().toISOString()
          }));
        } catch (error) { console.warn('Workspace checkpoint unavailable:', error); }
      }

      setStatus(GenerationState.GENERATING_CONTENT);
      const completedChapters = [...activeBook.chapters];
      let prevSummary = completedChapters.length
        ? (completedChapters[completedChapters.length - 1].summary || '')
        : '';

      for (let index = completedChapters.length; index < activeBook.tableOfContents.length; index++) {
        if (stopWritingRef.current) break;
        const chapterTitle = activeBook.tableOfContents[index];
        setCurrentGeneratingChapter(chapterTitle);
        const savedDraft = partialChapterRef.current;
        const resumeText = savedDraft && savedDraft.index === index && savedDraft.title === chapterTitle
          ? stripInternalManuscriptArtifacts(savedDraft.content)
          : "";
        const initialDraft: PartialChapterDraft = { index, title: chapterTitle, content: resumeText };
        partialChapterRef.current = initialDraft;
        setPartialChapter(initialDraft);
        setCurrentChapterChars(resumeText.length);
        try {
          localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
            topic, book: activeBook, bookConfig: activeConfig, language: activeLanguage,
            partialChapter: initialDraft, status: GenerationState.STOPPED, savedAt: new Date().toISOString()
          }));
        } catch (checkpointError) { console.warn('Draft checkpoint unavailable:', checkpointError); }

        const { content, summary, visuals } = await generateChapterContent(
          activeBook.title,
          chapterTitle,
          activeLanguage || 'Bengali',
          prevSummary,
          activeConfig,
          controller.signal,
          (currentContent) => {
            const safeContent = stripInternalManuscriptArtifacts(currentContent);
            const draft: PartialChapterDraft = { index, title: chapterTitle, content: safeContent };
            partialChapterRef.current = draft;
            setPartialChapter(draft);
            setCurrentChapterChars(safeContent.length);
            // Persist live chapter text so quota/network interruptions can resume inside this chapter.
            try {
              localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
                topic, book: activeBook, bookConfig: activeConfig, language: activeLanguage,
                partialChapter: draft, status: GenerationState.STOPPED, savedAt: new Date().toISOString()
              }));
            } catch (checkpointError) { console.warn('Live draft checkpoint unavailable:', checkpointError); }
          },
          apiKeys,
          resumeText
        );

        if (stopWritingRef.current) break;
        const newChapter: Chapter = {
          id: Math.random().toString(36).substr(2, 9),
          title: chapterTitle,
          content: normalizeManuscriptText(stripInternalManuscriptArtifacts(content)),
          summary,
          visuals: normalizeManuscriptVisuals(visuals)
        };
        completedChapters.push(newChapter);
        prevSummary = summary;
        const checkpointBook = { ...activeBook, chapters: [...completedChapters] };
        activeBook = checkpointBook;
        activeBookRef.current = checkpointBook;
        setBook(checkpointBook);
        partialChapterRef.current = null;
        setPartialChapter(null);
        // Persist every completed chapter immediately, not just on the debounced autosave.
        try {
          localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
            topic, book: checkpointBook, bookConfig: activeConfig, language: activeLanguage, partialChapter: null,
            status: GenerationState.STOPPED, savedAt: new Date().toISOString()
          }));
        } catch (error) { console.warn('Chapter checkpoint unavailable:', error); }
      }

      if (!stopWritingRef.current) {
        const isComplete = completedChapters.length >= activeBook.tableOfContents.length;
        setStatus(isComplete ? GenerationState.COMPLETED : GenerationState.STOPPED);
        setCurrentGeneratingChapter(null);
      }
    } catch (error) {
      if (stopWritingRef.current || (error instanceof DOMException && error.name === 'AbortError')) return;
      const rawMessage = error instanceof Error ? error.message : 'Unable to generate book content.';
      const safeMessage = [apiKeys.deepseek, apiKeys.gemini, apiKeys.openai].reduce<string>(
        (message, key) => key ? message.split(key).join('[hidden]') : message,
        rawMessage
      ).replace(/AIza[0-9A-Za-z_-]{20,}/g, '[hidden]')
        .replace(/([?&]key=)[^&\s]+/gi, '$1[hidden]');
      console.error("Error during book generation:", safeMessage);
      setErrorMessage(safeMessage);
      setCurrentGeneratingChapter(null);
      setStatus(GenerationState.ERROR);
      // Keep the active chapter draft and completed chapters for exact in-chapter resume.
      const latestBook = activeBookRef.current ?? book;
      if (latestBook) {
        setBook(latestBook);
        try {
          localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
            topic, book: latestBook, bookConfig: latestBook.config ?? bookConfig, language,
            partialChapter: partialChapterRef.current, status: GenerationState.STOPPED, savedAt: new Date().toISOString()
          }));
        } catch (saveError) { console.warn('Error checkpoint unavailable:', saveError); }
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        generationLockRef.current = false;
      }
    }
  };

  const stopWriting = () => {
    stopWritingRef.current = true;
    abortControllerRef.current?.abort();
    setStatus(GenerationState.STOPPED);
    setCurrentGeneratingChapter(null);
  };

  const handlePrint = () => {
    setEditingChapterId(null);
    setShowPrintTip(true);
    // Give user 2 seconds to read the tip before opening print dialog
    setTimeout(() => {
      setShowPrintTip(false);
      window.print();
    }, 2000);
  };

  const normalizeManuscriptText = (value: string) => value
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n|\/n/g, '\n')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;').replace(/'/g, '&#39;');

  const downloadAsDoc = () => {
    if (!book) return;
    const paragraphs = (value: string) => manuscriptContentToHtml(normalizeManuscriptText(value));
    const toc = book.tableOfContents.map((title, index) => '<p class="toc-item">' + (index + 1) + '. ' + escapeHtml(title) + '</p>').join('');
    const chapters = book.chapters.map((chapter, index) => '<section class="chapter"><div class="kicker">CHAPTER ' + (index + 1) + '</div><h1>' + escapeHtml(chapter.title) + '</h1><div class="ornament">◆</div><div class="prose">' + paragraphs(chapter.content) + '</div>' + manuscriptVisualsToHtml(chapter.visuals) + '</section>').join('');
    const documentHtml = '<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:2.4cm 2.2cm 2.5cm 2.6cm}body{font-family:Georgia,serif;color:#222;font-size:11pt;line-height:1.75}.cover{page-break-after:always;text-align:center;padding-top:5cm}.cover h1{font-size:30pt;line-height:1.2;margin:0 0 1.2cm}.author{font-size:14pt;letter-spacing:2px;text-transform:uppercase}.genre{margin-top:4cm;color:#777;letter-spacing:3px;text-transform:uppercase}.toc{page-break-after:always;padding-top:1cm}.toc h1{text-align:center;font-size:20pt;margin-bottom:1.2cm}.toc-item{border-bottom:1px dotted #aaa;padding:5pt 0;margin:0}.chapter{page-break-before:always}.kicker{text-align:center;color:#777;font:bold 9pt Arial;letter-spacing:4px;margin-bottom:12pt}.chapter h1{text-align:center;font-size:23pt;line-height:1.25;margin:0 0 18pt;page-break-after:avoid}.ornament{text-align:center;color:#999;margin-bottom:30pt}.prose p{text-align:justify;text-indent:1.25cm;margin:0 0 9pt;orphans:3;widows:3}' + manuscriptMathStyles + '</style></head><body><section class="cover"><h1>' + escapeHtml(book.title) + '</h1><p class="author">By ' + escapeHtml(book.author) + '</p><p class="genre">' + escapeHtml(book.genre) + '</p></section><section class="toc"><h1>Contents</h1>' + toc + '</section>' + chapters + '</body></html>';
    const blob = new Blob(['\ufeff', documentHtml], { type: 'application/msword;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = (book.title.replace(/[^a-z0-9-_ ]/gi, '').replace(/\s+/g, '_') || 'Manuscript') + '.doc';
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const reset = () => {
    if ((book || topic.trim()) && !window.confirm('Start a new book? Your current saved manuscript will be cleared from this workspace.')) {
      return;
    }
    if (abortControllerRef.current) {
      stopWritingRef.current = true;
      abortControllerRef.current.abort();
    }
    setBook(null);
    setTopic('');
    setErrorMessage(null);
    setStatus(GenerationState.IDLE);
    setCurrentGeneratingChapter(null);
    partialChapterRef.current = null;
    setPartialChapter(null);
    activeBookRef.current = null;
  };

  return (
    <div className="min-h-screen flex flex-col relative">
      {/* PDF Print Tip Overlay */}
      {showPrintTip && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-zinc-900 border border-zinc-800 p-8 rounded-3xl shadow-2xl max-w-sm text-center">
            <div className="w-16 h-16 bg-indigo-600 rounded-full flex items-center justify-center mx-auto mb-6">
               <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
               </svg>
            </div>
            <h3 className="text-xl font-bold text-white mb-2">Save as PDF</h3>
            <p className="text-zinc-400 mb-6">
              In the print window that opens next, please select <strong>"Save as PDF"</strong> as the Destination to download your book.
            </p>
            <div className="flex gap-2 justify-center">
               <div className="w-1 h-1 bg-indigo-500 rounded-full animate-bounce"></div>
               <div className="w-1 h-1 bg-indigo-500 rounded-full animate-bounce delay-100"></div>
               <div className="w-1 h-1 bg-indigo-500 rounded-full animate-bounce delay-200"></div>
            </div>
          </div>
        </div>
      )}

      {/* Top Header / Navigation */}
      <nav className="no-print bg-zinc-900 border-b border-zinc-800 px-6 py-4 flex items-center justify-between sticky top-0 z-50 shadow-md">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-zinc-800 border border-zinc-700 rounded-xl flex items-center justify-center group-hover:bg-zinc-700 transition-colors">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 text-zinc-100" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-label="AetherScribe book icon">
              <path d="M12 6.5c-2.2-1.5-5.2-1.8-8-.8v12c2.8-.9 5.8-.7 8 .8 2.2-1.5 5.2-1.7 8-.8v-12c-2.8-1-5.8-.7-8 .8Z" />
              <path d="M12 6.5v12" />
              <path d="M6.5 9.4 9 10M6.5 12.4 9 13M17.5 9.4 15 10M17.5 12.4 15 13" />
            </svg>
          </div>
          <div>
            <h1 className="text-xl font-black tracking-tighter text-zinc-100">AetherScribe</h1>
            <p className="text-[10px] text-zinc-500 font-bold uppercase tracking-widest leading-none">AI Literary Studio</p>
          </div>
        </div>
        
        <div className="flex items-center gap-4">
          <button type="button" onClick={() => setIsGeminiKeyOpen(true)} title="Manage AI provider API keys" className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs font-semibold text-indigo-300 hover:bg-indigo-500/20"><span className="h-2 w-2 rounded-full bg-emerald-400"></span>{Object.values(apiKeys).filter(Boolean).length} AI provider{Object.values(apiKeys).filter(Boolean).length === 1 ? '' : 's'} connected</button>
          <a
            href="https://chat.deepseek.com/"
            target="_blank"
            rel="noopener noreferrer"
            title="Open official DeepSeek Chat — free chat service"
            aria-label="Open official DeepSeek Chat"
            className="inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/20 transition-colors"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 5.5h16v10H9l-5 4v-14Z" />
              <path d="M8 9h8M8 12h5" />
            </svg>
            <span>DeepSeek Chat</span>
            <span aria-hidden="true" className="text-[10px]">↗</span>
          </a>
          {(status === GenerationState.COMPLETED || status === GenerationState.STOPPED || status === GenerationState.GENERATING_TOC || (status === GenerationState.GENERATING_CONTENT && book) || (status === GenerationState.ERROR && book)) && (
            <div className="flex items-center gap-3 animate-in fade-in zoom-in duration-300">
              {status === GenerationState.GENERATING_CONTENT || status === GenerationState.GENERATING_TOC ? (
                <Button onClick={stopWriting} variant="secondary" className="border-red-500/30 text-red-400 hover:bg-red-500/10">
                  Stop Writing
                </Button>
              ) : (
                <>
                  {book && book.chapters.length < book.tableOfContents.length && (
                    <Button onClick={startWriting} variant="primary" className="shadow-indigo-500/20 shadow-lg">
                      Continue Writing · {book.chapters.length}/{book.tableOfContents.length}
                    </Button>
                  )}
                  <Button onClick={reset} variant="secondary">New</Button>
                </>
              )}
              {book && (
                <>
                  <Button onClick={downloadAsDoc} variant="secondary" title="Export professionally formatted Word document">Word DOC</Button>
                  <Button onClick={handlePrint} variant="primary" className="px-6">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 mr-2" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                    </svg>
                    PDF / Print
                  </Button>
                </>
              )}
            </div>
          )}
          {status === GenerationState.IDLE && (
            <div className="flex items-center gap-2 sm:gap-3">
              <input 
                type="text" 
                placeholder="বইয়ের বিষয় লিখুন..." 
                className="bg-zinc-800/50 border border-zinc-700 rounded-xl px-3 sm:px-5 py-3 text-sm w-36 sm:w-64 lg:w-80 xl:w-96 focus:ring-2 focus:ring-indigo-500 outline-none text-zinc-100 placeholder:text-zinc-500 transition-all focus:bg-zinc-800"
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
              <Button onClick={startWriting} isLoading={status !== GenerationState.IDLE || !apiKeyReady} disabled={!apiKeyReady} title={!apiKeyReady ? 'Checking saved API key…' : undefined} className="px-4 sm:px-8 shadow-indigo-500/20 shadow-xl whitespace-nowrap shrink-0">
                {apiKeyReady ? 'Begin Authorship' : 'Preparing…'}
              </Button>
            </div>
          )}
        </div>
      </nav>

      {/* Configuration Slide-Over Drawer */}
      <GeminiKeyDrawer isOpen={isGeminiKeyOpen} apiKeys={apiKeys} onSave={async (provider, value) => {
        const clean = value.trim();
        const secureStore = getSecureKeyStore();
        if (!clean) {
          try {
            if (secureStore) await secureStore.removeApiKey(provider);
            setApiKeys((current) => ({ ...current, [provider]: '' }));
            return null;
          } catch (error) { return error instanceof Error ? error.message : 'Could not remove the saved provider key.'; }
        }
        try {
          await testAIProviderKey(provider, clean);
          if (secureStore) await secureStore.setApiKey(provider, clean);
          setApiKeys((current) => ({ ...current, [provider]: clean }));
          return null;
        } catch (error) { return error instanceof Error ? error.message : 'Provider API key verification or secure save failed.'; }
      }} onClose={closeGeminiKeyDrawer} />
      <ConfigDrawer
        isOpen={isConfigOpen}
        config={bookConfig}
        onChange={setBookConfig}
        onClose={closeConfigDrawer}
      />



      {/* Main Viewport */}
      <main className="flex-1 p-6 md:p-12 max-w-7xl mx-auto w-full">
        {status === GenerationState.IDLE && !book && (
          <div className="text-center py-40 max-w-3xl mx-auto animate-in fade-in slide-in-from-bottom-8 duration-700">
            <h2 className="text-6xl font-black mb-8 title-font leading-[1.1] text-zinc-100 text-balance">The world is waiting for your story.</h2>
            <p className="text-zinc-400 text-xl leading-relaxed mb-6">
              আপনার চিন্তাকে একটি পেশাদার বইয়ে রূপান্তর করুন। আমাদের এআই মানুষের মতো সাহিত্যিক ভাষায় প্রতিটি অধ্যায় লিখবে যা সরাসরি ছাপার উপযোগী।
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs text-zinc-400 mb-12 tabular-nums">
              <span>Tone: <span className="text-zinc-200 font-medium">{bookConfig.tone}</span></span>
              <span aria-hidden="true">·</span>
              <span>Audience: <span className="text-zinc-200 font-medium">{bookConfig.targetAudience}</span></span>
              <span aria-hidden="true">·</span>
              <span><span className="text-zinc-200 font-medium">{bookConfig.chapterCount}</span> Chapters</span>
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
          <div className="flex flex-col lg:flex-row gap-12">
            {/* Real-time Status Console */}
            <aside className="no-print lg:w-80 flex-shrink-0">
              <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-8 sticky top-28 shadow-2xl backdrop-blur-sm">
                <div className="flex items-center gap-3 mb-6">
                   <div className="flex space-x-1">
                      <div className="w-1.5 h-1.5 rounded-full bg-red-500"></div>
                      <div className="w-1.5 h-1.5 rounded-full bg-yellow-500"></div>
                      <div className="w-1.5 h-1.5 rounded-full bg-green-500"></div>
                   </div>
                   <h3 className="text-[10px] uppercase font-black tracking-[0.2em] text-zinc-500">Author Console</h3>
                </div>

                <div className="mb-8 pb-6 border-b border-zinc-800 text-xs text-zinc-400 leading-relaxed tabular-nums">
                  <span>{(book?.config ?? bookConfig).tone}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{(book?.config ?? bookConfig).targetAudience}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{(book?.config ?? bookConfig).chapterCount} Chapters</span>
                </div>
                
                <div className="mb-6 flex items-center justify-between rounded-xl border border-indigo-500/20 bg-indigo-500/5 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-2 w-2">
                      {(status === GenerationState.GENERATING_TOC || status === GenerationState.GENERATING_CONTENT) && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-indigo-400 opacity-60"></span>}
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-indigo-400"></span>
                    </span>
                    <span className="text-xs font-bold text-indigo-200">AI Thinking Enabled</span>
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">High</span>
                </div>
                <div className="space-y-8">
                  <div className="relative pl-6 border-l-2 border-zinc-800">
                    <div className={`absolute -left-[5px] top-0 w-2 h-2 rounded-full ${status === GenerationState.GENERATING_TOC ? 'bg-indigo-500 ring-4 ring-indigo-500/20' : 'bg-green-500'}`}></div>
                    <p className={`text-xs font-black mb-1 ${status === GenerationState.GENERATING_TOC ? 'text-indigo-400' : 'text-zinc-400'}`}>01. ARCHITECTURE</p>
                    <p className="text-sm text-zinc-500">Thinking through the book structure and chapter plan.</p>
                  </div>

                  <div className="relative pl-6 border-l-2 border-zinc-800">
                    <div className={`absolute -left-[5px] top-0 w-2 h-2 rounded-full ${status === GenerationState.GENERATING_CONTENT ? 'bg-indigo-500 ring-4 ring-indigo-500/20' : status === GenerationState.COMPLETED ? 'bg-green-500' : 'bg-zinc-800'}`}></div>
                    <p className={`text-xs font-black mb-1 ${status === GenerationState.GENERATING_CONTENT ? 'text-indigo-400' : status === GenerationState.COMPLETED ? 'text-zinc-400' : 'text-zinc-600'}`}>02. COMPOSITION</p>
                    <p className="text-sm text-zinc-500">Thinking through and composing high-quality literary prose.</p>
                  </div>
                </div>
                
                {currentGeneratingChapter && (
                  <div className="mt-12 p-5 bg-indigo-600/5 rounded-2xl border border-indigo-500/10 animate-pulse">
                    <p className="text-[9px] text-indigo-400 uppercase font-black tracking-widest mb-2">Ink on Page</p>
                    <p className="text-sm text-zinc-200 font-serif italic truncate">"{currentGeneratingChapter}"</p>
                    <p className="text-xs text-indigo-300 mt-2 tabular-nums">Receiving model output · {currentChapterChars.toLocaleString()} chars</p>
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
                       আপনার বইটি সম্পূর্ণ হয়েছে। Word অথবা PDF হিসেবে সংরক্ষণ করুন।
                    </p>
                  </div>
                )}

                {status === GenerationState.STOPPED && (
                  <div className="mt-10 p-5 bg-amber-500/5 border border-amber-500/20 rounded-2xl">
                    <p className="text-amber-300 text-sm font-black mb-2">Writing Paused</p>
                    <p className="text-zinc-400 text-xs leading-relaxed">
                      {book?.chapters.length ?? 0} of {book?.tableOfContents.length ?? 0} chapters are complete. {partialChapter ? `Chapter ${partialChapter.index + 1} has ${partialChapter.content.length.toLocaleString()} characters safely checkpointed; Continue Writing resumes from this saved text.` : 'Your completed chapters are saved. Continue Writing will start at the next unfinished chapter.'}
                    </p>
                  </div>
                )}

                {status === GenerationState.ERROR && (
                  <div className="mt-10 p-5 bg-red-500/5 border border-red-500/20 rounded-2xl animate-in zoom-in-95 duration-300">
                    <p className="text-red-400 text-sm font-black mb-2">{status === GenerationState.STOPPED ? 'Writing Paused' : 'Generation Error'}</p>
                    <p className="text-zinc-400 text-xs leading-relaxed mb-4">
                      {errorMessage || 'An error occurred while generating the book.'}{partialChapter ? ` Saved draft: Chapter ${partialChapter.index + 1} · ${partialChapter.content.length.toLocaleString()} characters. Continue Writing resumes from here.` : ''}
                    </p>
                    <Button onClick={startWriting} variant="primary" className="w-full text-xs">
                      Continue Writing
                    </Button>
                  </div>
                )}
              </div>
            </aside>

            {/* Book Preview */}
            <div className="flex-1 w-full flex justify-center">
              <div 
                ref={bookRef}
                className="book-container bg-[#fffefa] text-zinc-900 shadow-[0_35px_90px_-25px_rgba(0,0,0,0.55)] rounded-sm px-10 py-14 md:px-24 md:py-20 w-full max-w-[850px] book-font relative transition-all duration-700 min-h-[1000px]"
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
                    <Button onClick={startWriting} variant="primary">Retry Generation</Button>
                  </div>
                )}

                {book && (
                  <div className="animate-in fade-in duration-1000">
                    {/* Professional Title Page */}
                    <div className="text-center py-40 mb-40 flex flex-col items-center justify-center border-b-8 border-double border-zinc-100">
                      <div className="w-16 h-16 bg-zinc-900 text-white rounded-full flex items-center justify-center mb-16 opacity-10">
                         <span className="text-3xl title-font font-bold">A</span>
                      </div>
                      <h1 className="text-6xl md:text-8xl font-bold title-font mb-12 leading-[1.05] tracking-tight">{book.title}</h1>
                      <div className="w-32 h-0.5 bg-zinc-800 mb-12"></div>
                      <p className="text-3xl uppercase tracking-[0.3em] font-light italic text-zinc-500">By {book.author}</p>
                      <div className="mt-40 text-zinc-400 uppercase tracking-[0.5em] text-[10px] border border-zinc-100 px-6 py-2 rounded-full">{book.genre}</div>
                    </div>

                    {/* Table of Contents */}
                    <div className="page-break py-24 mb-40">
                      <h2 className="text-4xl title-font mb-24 text-center italic font-bold">Table of Contents</h2>
                      <div className="max-w-md mx-auto">
                        <ul className="space-y-8">
                          {book.tableOfContents.map((title, idx) => (
                            <li key={idx} className="flex items-end gap-4">
                              <span className="text-zinc-200 font-serif italic text-3xl w-10 leading-none">{idx + 1}</span>
                              <span className="text-xl flex-1 border-b border-dotted border-zinc-200 pb-1 leading-relaxed text-zinc-800">
                                {title}
                              </span>
                              <span className="text-zinc-400 pb-1 font-serif italic text-lg">{idx * 12 + 1}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Chapters */}
                    {book.chapters.map((chapter, idx) => (
                      <div key={chapter.id} className="page-break pt-16 mb-24 last:mb-0 relative">
                        <div className="chapter-title-container mb-16 text-center">
                          <p className="text-zinc-400 uppercase tracking-[0.5em] text-[10px] mb-6 font-bold">Chapter {idx + 1}</p>
                          <h2 className="text-4xl md:text-5xl title-font font-bold leading-tight tracking-tight">{chapter.title}</h2>
                          <div className="mt-8 flex justify-center">
                             <div className="w-2 h-2 rounded-full bg-zinc-100"></div>
                          </div>
                        </div>
                        <div className="no-print flex justify-end mb-4">
                          <button
                            type="button"
                            aria-pressed={editingChapterId === chapter.id}
                            onClick={() => setEditingChapterId((current) => current === chapter.id ? null : chapter.id)}
                            className="rounded-full border border-zinc-200 bg-white px-4 py-2 text-xs font-bold text-zinc-600 shadow-sm transition hover:border-teal-300 hover:text-teal-700"
                          >
                            {editingChapterId === chapter.id ? "Preview formatted page" : "Edit source text"}
                          </button>
                        </div>
                        <div className="chapter-body book-font">
                          {editingChapterId === chapter.id ? (
                            <textarea
                              aria-label={`Edit chapter ${idx + 1}: ${chapter.title}`}
                              value={normalizeManuscriptText(chapter.content)}
                              rows={Math.max(20, Math.min(80, chapter.content.split('\n').length + 2))}
                              onChange={(event) => setBook((current) => current ? {
                                ...current,
                                chapters: current.chapters.map((item) => item.id === chapter.id ? { ...item, content: event.target.value } : item)
                              } : current)}
                              className="manuscript-editor w-full min-h-[720px] resize-y bg-transparent border-0 rounded-lg p-2 text-[17px] leading-[1.9] text-zinc-900 book-font whitespace-pre-wrap text-justify focus:outline-none focus:ring-1 focus:ring-indigo-200"
                            />
                          ) : (
                            <MathematicsContentPreview content={normalizeManuscriptText(chapter.content)} />
                          )}
                        </div>
                        <ManuscriptVisuals visuals={chapter.visuals} />
                        
                        {/* On-screen page number for preview */}
                        <div className="no-print mt-24 pt-8 border-t border-zinc-100 text-center text-zinc-300 text-sm italic font-serif">
                          — Chapter {idx + 1} —
                        </div>
                      </div>
                    ))}

                    {/* Writing In Progress Indicator */}
                    {status === GenerationState.GENERATING_CONTENT && (
                      <div className="mt-24 p-16 bg-zinc-50/50 rounded-3xl border-2 border-dotted border-zinc-200 flex flex-col items-center justify-center gap-8 animate-pulse no-print">
                        <div className="flex gap-3">
                           <div className="w-2.5 h-2.5 rounded-full bg-indigo-500 animate-bounce"></div>
                           <div className="w-2.5 h-2.5 rounded-full bg-indigo-500 animate-bounce delay-100"></div>
                           <div className="w-2.5 h-2.5 rounded-full bg-indigo-500 animate-bounce delay-200"></div>
                        </div>
                        <p className="italic text-zinc-400 text-lg font-serif">AetherScribe is drafting the next chapter with literary precision...</p>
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

                    {/* Automatic Print Footer (Invisible on screen) */}
                    <div className="hidden print:flex print-footer">
                      <div className="page-number"></div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Footer Branding */}
      <footer className="no-print bg-zinc-900 border-t border-zinc-800 p-16 text-center">
        <div className="max-w-4xl mx-auto flex flex-col items-center">
          <div className="w-12 h-12 bg-zinc-800 rounded-2xl flex items-center justify-center mb-8">
             <span className="text-zinc-500 font-black text-xl">A</span>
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
