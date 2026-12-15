
import React, { useState, useRef } from 'react';
import { Book, BookConfig, DEFAULT_BOOK_CONFIG, GenerationState, Chapter } from './types';
import { generateBookStructure, generateChapterContent } from './services/geminiService';
import Button from './components/Button';
import ConfigDrawer from './components/ConfigDrawer';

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

const PAGE_PADDING_CLASSES: Record<BookConfig['pageMargin'], string> = {
  compact: 'p-8 md:p-12',
  standard: 'p-10 md:p-16',
  wide: 'p-12 md:p-20',
};

const PRINT_MARGIN_CM: Record<BookConfig['pageMargin'], string> = {
  compact: '1.6cm 1.8cm 1.8cm',
  standard: '2.2cm 2.4cm 2.2cm',
  wide: '2.7cm 2.8cm 2.7cm',
};

const formatInlineText = (value: string): React.ReactNode[] => {
  const tokens = value.split(/(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*)/g);
  return tokens.map((token, index) => {
    if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) {
      return <strong key={index} className="font-semibold text-inherit">{token.slice(2, -2)}</strong>;
    }
    if (token.startsWith('*') && token.endsWith('*')) {
      return <em key={index}>{token.slice(1, -1)}</em>;
    }
    return token;
  });
};

const renderChapterContent = (raw: string): React.ReactNode[] => {
  const blocks = raw.replace(/\r/g, '').split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
  let inReferences = false;

  return blocks.map((block, index) => {
    const headingMatch = block.match(/^#{1,3}\s+(.+)$/);
    const plainHeading = /^(references|bibliography|sources|further reading|তথ্যসূত্র|গ্রন্থপঞ্জি|সূত্রতালিকা|আরও পড়ুন)[:：]?$/i.test(block);
    if (headingMatch || plainHeading) {
      const heading = headingMatch ? headingMatch[1] : block;
      inReferences = /^(references|bibliography|sources|further reading|তথ্যসূত্র|গ্রন্থপঞ্জি|সূত্রতালিকা|আরও পড়ুন)/i.test(heading);
      return (
        <h3 key={index} className={`chapter-section-heading title-font text-2xl md:text-[1.7rem] font-bold mt-10 mb-4 pb-2 border-b border-zinc-200/80 ${inReferences ? 'references-heading' : ''}`}>
          {formatInlineText(heading.replace(/^\*\*|\*\*$/g, ''))}
        </h3>
      );
    }

    const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
    const isBulletList = lines.length > 0 && lines.every((line) => /^[-*•]\s+/.test(line));
    const isNumberedList = lines.length > 0 && lines.every((line) => /^\d+[.)]\s+/.test(line));

    if (isBulletList || isNumberedList) {
      const ListTag = isBulletList ? 'ul' : 'ol';
      return (
        <ListTag key={index} className={`chapter-list ${isNumberedList ? 'list-decimal' : 'list-disc'} pl-7 my-5 space-y-2.5 text-[0.96em]`}>
          {lines.map((line, lineIndex) => (
            <li key={lineIndex} className="pl-1">{formatInlineText(line.replace(/^([-*•]|\d+[.)])\s+/, ''))}</li>
          ))}
        </ListTag>
      );
    }

    if (/^(key idea|main idea|remember|মূল কথা|মনে রাখুন|মনে রাখবে|সারকথা)\s*[:—-]/i.test(block)) {
      return (
        <div key={index} className="chapter-key-idea my-6 rounded-xl border-l-4 border-indigo-500 bg-indigo-50/70 px-5 py-4 text-[0.96em] leading-relaxed">
          {formatInlineText(block)}
        </div>
      );
    }

    if (inReferences) {
      return <p key={index} className="reference-entry text-[0.88em] leading-relaxed pl-4 border-l-2 border-zinc-200 mb-3">{formatInlineText(block)}</p>;
    }

    if (block.startsWith('>')) {
      return <blockquote key={index} className="my-6 border-l-4 border-zinc-300 pl-5 italic text-zinc-600">{formatInlineText(block.replace(/^>\s?/, ''))}</blockquote>;
    }

    return <p key={index} className="chapter-paragraph mb-5">{lines.map((line, lineIndex) => <React.Fragment key={lineIndex}>{lineIndex > 0 && <br />}{formatInlineText(line)}</React.Fragment>)}</p>;
  });
};

const App: React.FC = () => {
  const [topic, setTopic] = useState('');
  const [status, setStatus] = useState<GenerationState>(GenerationState.IDLE);
  const [book, setBook] = useState<Book | null>(null);
  const [language, setLanguage] = useState('English');
  const [currentGeneratingChapter, setCurrentGeneratingChapter] = useState<string | null>(null);
  const [isCopied, setIsCopied] = useState(false);
  const [showPrintTip, setShowPrintTip] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bookConfig, setBookConfig] = useState<BookConfig>(DEFAULT_BOOK_CONFIG);
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const stopWritingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const bookRef = useRef<HTMLDivElement>(null);
  const displayConfig = book?.config ?? bookConfig;
  const pagePaddingClass = PAGE_PADDING_CLASSES[displayConfig.pageMargin ?? 'standard'];

  const startWriting = async () => {
    if (!topic.trim()) return;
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
      const structure = await generateBookStructure(topic, activeConfig, controller.signal);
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
        const { content, summary } = await generateChapterContent(
          structure.title, 
          chapterTitle, 
          structure.language || 'English', 
          prevSummary,
          activeConfig,
          controller.signal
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
    setStatus(GenerationState.COMPLETED);
    setCurrentGeneratingChapter(null);
  };

  const handlePrint = () => {
    setShowPrintTip(true);
    setTimeout(() => {
      setShowPrintTip(false);
      const printStyle = document.createElement('style');
      printStyle.setAttribute('data-aetherscribe-print-settings', 'true');
      const margin = PRINT_MARGIN_CM[displayConfig.pageMargin ?? 'standard'];
      printStyle.textContent = `@media print { @page { size: A4; margin: ${margin}; } }`;
      document.head.appendChild(printStyle);
      window.addEventListener('afterprint', () => printStyle.remove(), { once: true });
      window.print();
      printStyle.remove();
    }, 900);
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
        
        <div className="flex items-center gap-4">
          {(status === GenerationState.COMPLETED || ((status === GenerationState.GENERATING_CONTENT || status === GenerationState.ERROR) && book && book.chapters.length > 0)) && (
            <div className="flex items-center gap-3 animate-in fade-in zoom-in duration-300">
              {status === GenerationState.GENERATING_CONTENT ? (
                <Button onClick={stopWriting} variant="secondary" className="border-red-500/30 text-red-400 hover:bg-red-500/10">
                  Stop Writing
                </Button>
              ) : (
                <Button onClick={reset} variant="secondary">New</Button>
              )}
              <Button onClick={downloadAsText} variant="secondary" title="Download as .txt">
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
              <span>Learn: <span className="text-zinc-200 font-medium">{LEARNING_MODE_LABELS[bookConfig.learningMode]}</span></span>
              <span aria-hidden="true">·</span>
              <span>Math: <span className="text-zinc-200 font-medium">{MATH_MODE_LABELS[bookConfig.mathMode]}</span></span>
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
                  <span>{displayConfig.chapterCount} Chapters</span>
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
                       আপনার বইটি সম্পূর্ণ হয়েছে। PDF আকারে সেভ করতে "PDF / Print" বাটনে ক্লিক করুন।
                    </p>
                  </div>
                )}

                {status === GenerationState.ERROR && (
                  <div className="mt-10 p-5 bg-red-500/5 border border-red-500/20 rounded-2xl animate-in zoom-in-95 duration-300">
                    <p className="text-red-400 text-sm font-black mb-2">Generation Stopped</p>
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
                className={`book-container bg-[#fefdfa] text-zinc-900 shadow-[0_50px_100px_-20px_rgba(0,0,0,0.5)] rounded-sm ${pagePaddingClass} w-full max-w-[850px] book-font relative transition-all duration-500 min-h-[1000px]`}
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
                      <div className="w-16 h-16 bg-zinc-900 text-white rounded-full flex items-center justify-center mb-16 opacity-10">
                         <span className="text-3xl title-font font-bold">A</span>
                      </div>
                      <h1 className="text-6xl md:text-8xl font-bold title-font mb-12 leading-[1.05] tracking-tight">{book.title}</h1>
                      <div className="w-32 h-0.5 bg-zinc-800 mb-12"></div>
                      <p className="text-3xl uppercase tracking-[0.3em] font-light italic text-zinc-500">By {book.author}</p>
                      <div className="mt-40 text-zinc-400 uppercase tracking-[0.5em] text-[10px] border border-zinc-100 px-6 py-2 rounded-full">{book.genre}</div>
                    </div>

                    {/* Table of Contents */}
                    <div className="book-toc page-break py-24 mb-40">
                      <h2 className="text-4xl title-font mb-24 text-center italic font-bold">Table of Contents</h2>
                      <div className="max-w-md mx-auto">
                        <ul className="space-y-8">
                          {book.tableOfContents.map((title, idx) => (
                            <li key={idx} className="flex items-end gap-4">
                              <span className="text-zinc-200 font-serif italic text-3xl w-10 leading-none">{idx + 1}</span>
                              <span className="text-xl flex-1 border-b border-dotted border-zinc-200 pb-1 leading-relaxed text-zinc-800">
                                {title}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Chapters */}
                    {book.chapters.map((chapter, idx) => (
                      <div key={chapter.id} className="chapter-page page-break pt-24 mb-40 last:mb-0 relative">
                        <div className="chapter-title-container mb-24 text-center">
                          <p className="text-zinc-400 uppercase tracking-[0.5em] text-[10px] mb-6 font-bold">Chapter {idx + 1}</p>
                          <h2 className="text-5xl md:text-6xl title-font font-bold leading-tight tracking-tight">{chapter.title}</h2>
                          <div className="mt-8 flex justify-center">
                             <div className="w-2 h-2 rounded-full bg-zinc-100"></div>
                          </div>
                        </div>
                        <div className="chapter-body text-[16px] md:text-[17px] book-font leading-[1.95]">
                          {renderChapterContent(chapter.content)}
                        </div>
                        
                        {/* On-screen page number for preview */}
                        <div className="no-print mt-24 pt-8 border-t border-zinc-100 text-center text-zinc-300 text-sm italic font-serif">
                          — {idx + 3} —
                        </div>
                      </div>
                    ))}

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
