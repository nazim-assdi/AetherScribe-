
import React, { useEffect, useState, useRef } from 'react';
import { Book, BookConfig, DEFAULT_BOOK_CONFIG, GenerationState, Chapter } from './types';
import { generateBookStructure, generateChapterContent, testGeminiApiKey } from './services/geminiService';
import Button from './components/Button';
import ConfigDrawer from './components/ConfigDrawer';
import GeminiKeyDrawer from './components/GeminiKeyDrawer';

const WORKSPACE_KEY = 'aetherscribe.workspace.v1';
const GEMINI_KEY_STORAGE = 'aetherscribe.gemini.key.v1';

const loadWorkspace = () => {
  try {
    const raw = localStorage.getItem(WORKSPACE_KEY);
    if (!raw) return { topic: '', book: null as Book | null, bookConfig: { ...DEFAULT_BOOK_CONFIG }, status: GenerationState.IDLE };
    const saved = JSON.parse(raw) as { topic?: string; book?: Book; bookConfig?: BookConfig; status?: GenerationState };
    return {
      topic: typeof saved.topic === 'string' ? saved.topic : '',
      book: saved.book && typeof saved.book.title === 'string' ? saved.book : null,
      bookConfig: saved.bookConfig ? { ...DEFAULT_BOOK_CONFIG, ...saved.bookConfig } : { ...DEFAULT_BOOK_CONFIG },
      status: saved.status === GenerationState.COMPLETED ? GenerationState.COMPLETED : (saved.book ? GenerationState.STOPPED : GenerationState.IDLE),
    };
  } catch {
    return { topic: '', book: null as Book | null, bookConfig: { ...DEFAULT_BOOK_CONFIG }, status: GenerationState.IDLE };
  }
};


const App: React.FC = () => {
  const [initialWorkspace] = useState(loadWorkspace);
  const [topic, setTopic] = useState(initialWorkspace.topic);
  const [status, setStatus] = useState<GenerationState>(initialWorkspace.status);
  const [book, setBook] = useState<Book | null>(initialWorkspace.book);
  const [language, setLanguage] = useState('English');
  const [currentGeneratingChapter, setCurrentGeneratingChapter] = useState<string | null>(null);
  const [currentChapterChars, setCurrentChapterChars] = useState(0);
  const [isCopied, setIsCopied] = useState(false);
  const [showPrintTip, setShowPrintTip] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bookConfig, setBookConfig] = useState<BookConfig>(initialWorkspace.bookConfig);
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [isGeminiKeyOpen, setIsGeminiKeyOpen] = useState(false);
  const [apiKey, setApiKey] = useState(() => localStorage.getItem(GEMINI_KEY_STORAGE) || '');
  const stopWritingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const bookRef = useRef<HTMLDivElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);



  useEffect(() => {
    if (!book) {
      localStorage.removeItem(WORKSPACE_KEY);
      return;
    }
    const timer = window.setTimeout(() => {
      try { localStorage.setItem(WORKSPACE_KEY, JSON.stringify({ topic, book, bookConfig, status, savedAt: new Date().toISOString() })); }
      catch (error) { console.warn('Workspace autosave unavailable:', error); }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [book, topic, bookConfig, status]);

  const startWriting = async () => {
    if (!topic.trim()) return;
    if (!apiKey.trim()) { setIsGeminiKeyOpen(true); setErrorMessage('Add your Gemini API key before generating a book.'); return; }
    setIsConfigOpen(false);
    stopWritingRef.current = false;
    setErrorMessage(null);
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    
    try {
      setBook(null);
      setStatus(GenerationState.GENERATING_TOC);
      const activeConfig = { ...bookConfig };
      const structure = await generateBookStructure(topic, activeConfig, controller.signal, apiKey);
      if (stopWritingRef.current) return;
      setLanguage(structure.language || 'English');
      
      const newBook: Book = {
        title: structure.title,
        author: structure.author,
        genre: structure.genre,
        tableOfContents: structure.tableOfContents,
        chapters: [],
        config: activeConfig
      };
      
      setBook(newBook);
      setStatus(GenerationState.GENERATING_CONTENT);
      
      let prevSummary = '';
      const completedChapters: Chapter[] = [];

      for (const chapterTitle of structure.tableOfContents) {
        if (stopWritingRef.current) break;

        setCurrentGeneratingChapter(chapterTitle);
        setCurrentChapterChars(0);
        const { content, summary } = await generateChapterContent(
          structure.title, 
          chapterTitle, 
          structure.language || 'English', 
          prevSummary,
          activeConfig,
          controller.signal,
          (length) => setCurrentChapterChars(length),
          apiKey
        );
        
        if (stopWritingRef.current) break;

        const newChapter: Chapter = {
          id: Math.random().toString(36).substr(2, 9),
          title: chapterTitle,
          content: content,
          summary: summary
        };
        
        completedChapters.push(newChapter);
        prevSummary = summary;
        
        setBook(prev => prev ? { ...prev, chapters: [...completedChapters] } : null);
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

  const stopWriting = () => {
    stopWritingRef.current = true;
    abortControllerRef.current?.abort();
    setStatus(GenerationState.STOPPED);
    setCurrentGeneratingChapter(null);
  };

  const handlePrint = () => {
    setShowPrintTip(true);
    // Give user 2 seconds to read the tip before opening print dialog
    setTimeout(() => {
      setShowPrintTip(false);
      window.print();
    }, 2000);
  };

  const downloadAsText = () => {
    if (!book) return;
    const content = `
${book.title.toUpperCase()}
By ${book.author}
Genre: ${book.genre}

TABLE OF CONTENTS
${book.tableOfContents.map((t, i) => `${i + 1}. ${t}`).join('\n')}

${book.chapters.map((c, i) => `\n\nCHAPTER ${i + 1}: ${c.title}\n\n${c.content}`).join('\n')}

---
Generated by AetherScribe AI
    `;
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${book.title.replace(/\s+/g, '_')}_Manuscript.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const copyToClipboard = () => {
    if (!book) return;
    const text = `
${book.title}
By ${book.author}
Genre: ${book.genre}

Table of Contents:
${book.tableOfContents.map((t, i) => `${i + 1}. ${t}`).join('\n')}

${book.chapters.map((c, i) => `\n\nChapter ${i + 1}: ${c.title}\n\n${c.content}`).join('\n')}
    `;
    navigator.clipboard.writeText(text).then(() => {
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    });
  };

  const downloadFile = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const saveProject = () => {
    if (!book) return;
    const project = { format: 'AetherScribeProject', version: 1, exportedAt: new Date().toISOString(), topic, bookConfig, status, book };
    downloadFile(JSON.stringify(project, null, 2), `${book.title.replace(/[^a-z0-9-_ ]/gi, '').replace(/\s+/g, '_') || 'AetherScribe'}_Project.aetherscribe.json`, 'application/json');
  };

  const openProject = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      stopWritingRef.current = true;
      abortControllerRef.current?.abort();
      const imported = JSON.parse(await file.text()) as {
        format?: string;
        version?: number;
        topic?: string;
        bookConfig?: BookConfig;
        status?: GenerationState;
        book?: Book;
      };
      if (imported.format !== 'AetherScribeProject' || !imported.book ||
          !Array.isArray(imported.book.tableOfContents) || !Array.isArray(imported.book.chapters)) {
        throw new Error('This file is not a valid AetherScribe project.');
      }
      setTopic(imported.topic || imported.book.title);
      setBookConfig({ ...DEFAULT_BOOK_CONFIG, ...(imported.bookConfig || {}) });
      setBook(imported.book);
      setStatus(imported.status === GenerationState.COMPLETED ? GenerationState.COMPLETED : GenerationState.STOPPED);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to open this project file.');
      setStatus(GenerationState.ERROR);
    } finally {
      event.target.value = '';
    }
  };

  const exportMarkdown = () => {
    if (!book) return;
    const markdown = `# ${book.title}\n\n**By ${book.author}**  \n*Genre: ${book.genre}*\n\n## Table of Contents\n\n${book.tableOfContents.map((title, i) => `${i + 1}. ${title}`).join('\n')}\n\n${book.chapters.map((chapter, i) => `## Chapter ${i + 1}: ${chapter.title}\n\n${chapter.content}`).join('\n\n')}\n\n---\n*Created with AetherScribe*\n`;
    downloadFile(markdown, `${book.title.replace(/[^a-z0-9-_ ]/gi, '').replace(/\s+/g, '_') || 'Manuscript'}.md`, 'text/markdown;charset=utf-8');
  };

  const reset = () => {
    if (status === GenerationState.GENERATING_CONTENT || status === GenerationState.GENERATING_TOC) {
      stopWritingRef.current = true;
      abortControllerRef.current?.abort();
    }
    setBook(null);
    setTopic('');
    setErrorMessage(null);
    setStatus(GenerationState.IDLE);
    setCurrentGeneratingChapter(null);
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
        <div className="flex items-center gap-3 cursor-pointer group" onClick={reset}>
          <div className="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center group-hover:bg-indigo-500 transition-colors">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
            </svg>
          </div>
          <div>
            <h1 className="text-xl font-black tracking-tighter text-zinc-100">AetherScribe</h1>
            <p className="text-[10px] text-zinc-500 font-bold uppercase tracking-widest leading-none">AI Literary Studio</p>
          </div>
        </div>
        
        <input
          ref={projectInputRef}
          type="file"
          accept=".json,application/json"
          onChange={openProject}
          className="hidden"
          aria-label="Open AetherScribe project"
        />
        <div className="flex items-center gap-4">
          <button type="button" onClick={() => setIsGeminiKeyOpen(true)} title="Manage your Gemini API key" className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs font-semibold text-indigo-300 hover:bg-indigo-500/20"><span className="h-2 w-2 rounded-full bg-emerald-400"></span>{apiKey ? "Gemini API ••••••••" : "Add Gemini API Key"}</button>
          {(status === GenerationState.COMPLETED || status === GenerationState.STOPPED || ((status === GenerationState.GENERATING_CONTENT || status === GenerationState.ERROR) && book && book.chapters.length > 0)) && (
            <div className="flex items-center gap-3 animate-in fade-in zoom-in duration-300">
              {status === GenerationState.GENERATING_CONTENT ? (
                <Button onClick={stopWriting} variant="secondary" className="border-red-500/30 text-red-400 hover:bg-red-500/10">
                  Stop Writing
                </Button>
              ) : (
                <Button onClick={reset} variant="secondary">New</Button>
              )}
              <Button onClick={() => projectInputRef.current?.click()} variant="secondary" title="Open an AetherScribe project">Open Project</Button>
              <Button onClick={saveProject} variant="secondary" title="Save editable project file">Save Project</Button>\n              <Button onClick={exportMarkdown} variant="secondary" title="Export manuscript as Markdown">Markdown</Button>\n              <Button onClick={downloadAsText} variant="secondary" title="Download as .txt">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
                Text
              </Button>
              <Button onClick={handlePrint} variant="primary" className="px-6">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 mr-2" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
                PDF / Print
              </Button>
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
              <Button onClick={startWriting} isLoading={status !== GenerationState.IDLE} className="px-4 sm:px-8 shadow-indigo-500/20 shadow-xl whitespace-nowrap shrink-0">
                Begin Authorship
              </Button>
            </div>
          )}
        </div>
      </nav>

      {/* Configuration Slide-Over Drawer */}
      <GeminiKeyDrawer isOpen={isGeminiKeyOpen} apiKey={apiKey} onSave={async (value) => { const clean = value.trim(); if (!clean) { setApiKey(''); localStorage.removeItem(GEMINI_KEY_STORAGE); return null; } try { await testGeminiApiKey(clean); setApiKey(clean); localStorage.setItem(GEMINI_KEY_STORAGE, clean); return null; } catch (error) { return error instanceof Error ? error.message : 'Gemini API key verification failed.'; } }} onClose={() => setIsGeminiKeyOpen(false)} />
      <ConfigDrawer
        isOpen={isConfigOpen}
        config={bookConfig}
        onChange={setBookConfig}
        onClose={() => setIsConfigOpen(false)}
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
                
                <div className="space-y-8">
                  <div className="relative pl-6 border-l-2 border-zinc-800">
                    <div className={`absolute -left-[5px] top-0 w-2 h-2 rounded-full ${status === GenerationState.GENERATING_TOC ? 'bg-indigo-500 ring-4 ring-indigo-500/20' : 'bg-green-500'}`}></div>
                    <p className={`text-xs font-black mb-1 ${status === GenerationState.GENERATING_TOC ? 'text-indigo-400' : 'text-zinc-400'}`}>01. ARCHITECTURE</p>
                    <p className="text-sm text-zinc-500">Generating chapters and structure.</p>
                  </div>

                  <div className="relative pl-6 border-l-2 border-zinc-800">
                    <div className={`absolute -left-[5px] top-0 w-2 h-2 rounded-full ${status === GenerationState.GENERATING_CONTENT ? 'bg-indigo-500 ring-4 ring-indigo-500/20' : status === GenerationState.COMPLETED ? 'bg-green-500' : 'bg-zinc-800'}`}></div>
                    <p className={`text-xs font-black mb-1 ${status === GenerationState.GENERATING_CONTENT ? 'text-indigo-400' : status === GenerationState.COMPLETED ? 'text-zinc-400' : 'text-zinc-600'}`}>02. COMPOSITION</p>
                    <p className="text-sm text-zinc-500">Drafting high-quality literary prose.</p>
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
                       আপনার বইটি সম্পূর্ণ হয়েছে। Project, Markdown, Text অথবা PDF হিসেবে সংরক্ষণ করুন।
                    </p>
                  </div>
                )}

                {status === GenerationState.STOPPED && (
                  <div className="mt-10 p-5 bg-amber-500/5 border border-amber-500/20 rounded-2xl">
                    <p className="text-amber-300 text-sm font-black mb-2">Writing Paused</p>
                    <p className="text-zinc-400 text-xs leading-relaxed">
                      {book?.chapters.length ?? 0} of {book?.tableOfContents.length ?? 0} chapters are saved. Export the current draft or start a new manuscript.
                    </p>
                  </div>
                )}

                {status === GenerationState.ERROR && (
                  <div className="mt-10 p-5 bg-red-500/5 border border-red-500/20 rounded-2xl animate-in zoom-in-95 duration-300">
                    <p className="text-red-400 text-sm font-black mb-2">{status === GenerationState.STOPPED ? 'Writing Paused' : 'Generation Error'}</p>
                    <p className="text-zinc-400 text-xs leading-relaxed mb-4">
                      {errorMessage || 'An error occurred while generating the book.'}
                    </p>
                    <Button onClick={reset} variant="secondary" className="w-full text-xs">
                      Start Over
                    </Button>
                  </div>
                )}
              </div>
            </aside>

            {/* Book Preview */}
            <div className="flex-1 w-full flex justify-center">
              <div 
                ref={bookRef}
                className="book-container bg-[#fefdfa] text-zinc-900 shadow-[0_50px_100px_-20px_rgba(0,0,0,0.5)] rounded-sm p-12 md:p-24 w-full max-w-[850px] book-font relative transition-all duration-700 min-h-[1000px]"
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
                      <div key={chapter.id} className="page-break pt-24 mb-40 last:mb-0 relative">
                        <div className="chapter-title-container mb-24 text-center">
                          <p className="text-zinc-400 uppercase tracking-[0.5em] text-[10px] mb-6 font-bold">Chapter {idx + 1}</p>
                          <h2 className="text-5xl md:text-6xl title-font font-bold leading-tight tracking-tight">{chapter.title}</h2>
                          <div className="mt-8 flex justify-center">
                             <div className="w-2 h-2 rounded-full bg-zinc-100"></div>
                          </div>
                        </div>
                        <div className="chapter-body space-y-10 leading-[2.1] text-xl book-font whitespace-pre-wrap">
                          <textarea
                            aria-label={`Edit chapter ${idx + 1}: ${chapter.title}`}
                            value={chapter.content}
                            rows={Math.max(20, Math.min(80, chapter.content.split('\n').length + 2))}
                            onChange={(event) => setBook((current) => current ? {
                              ...current,
                              chapters: current.chapters.map((item) => item.id === chapter.id ? { ...item, content: event.target.value } : item)
                            } : current)}
                            className="w-full min-h-[720px] resize-y bg-transparent border-0 rounded-lg p-2 text-xl leading-[2.1] text-zinc-900 book-font whitespace-pre-wrap focus:outline-none focus:ring-1 focus:ring-indigo-200"
                          />
                        </div>
                        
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
