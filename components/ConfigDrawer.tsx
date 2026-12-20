import React, { useEffect, useRef } from 'react';
import { BookConfig, DEFAULT_BOOK_CONFIG } from '../types';
import Button from './Button';

interface ConfigDrawerProps {
  isOpen: boolean;
  config: BookConfig;
  onChange: (next: BookConfig) => void;
  onClose: () => void;
}

const TONE_OPTIONS: { value: string; label: string; description: string }[] = [
  {
    value: 'Literary',
    label: 'Literary',
    description: 'Evocative, measured, and rich in sensory detail.',
  },
  {
    value: 'Formal',
    label: 'Formal',
    description: 'Professional, scholarly, precise, and structurally rigorous.',
  },
  {
    value: 'Conversational',
    label: 'Conversational',
    description: 'Warm, direct, and naturally engaging narration.',
  },
  {
    value: 'Dark',
    label: 'Dark',
    description: 'Atmospheric, brooding, and psychologically intense.',
  },
  {
    value: 'Whimsical',
    label: 'Whimsical',
    description: 'Playful, imaginative, and full of light-hearted wonder.',
  },
  {
    value: 'Suspenseful',
    label: 'Suspenseful',
    description: 'Brisk pacing, mystery, and sustained narrative tension.',
  },
];

const AUDIENCE_OPTIONS: string[] = [
  'General Readers',
  'Young Adult',
  'Academic & Professional',
  'Children & Middle Grade',
  'Fiction Enthusiasts',
];

const MATH_MODE_OPTIONS: { value: BookConfig['mathMode']; label: string; description: string }[] = [
  {
    value: 'automatic',
    label: 'Automatic',
    description: 'Use equations only when the subject needs them. Explain and check every important result.',
  },
  {
    value: 'step-by-step',
    label: 'Step by Step',
    description: 'Show known values, formula, substitution, every calculation step, final answer, and verification.',
  },
  {
    value: 'formula-reference',
    label: 'Formula Reference',
    description: 'Organize formulas by purpose, conditions, symbols, units, derivation, and worked examples.',
  },
  {
    value: 'minimal',
    label: 'Minimal Math',
    description: 'Avoid optional equations. Explain necessary calculations briefly without skipping essential checks.',
  },
];

const LEARNING_MODE_OPTIONS: { value: BookConfig['learningMode']; label: string; description: string }[] = [
  { value: 'one-pass', label: 'One-Pass Mastery', description: 'Build from simple to advanced with examples, memory cues, recall questions, and practical application.' },
  { value: 'deep-dive', label: 'Deep Understanding', description: 'Explore principles, reasoning, evidence, edge cases, and deeper connections in detail.' },
  { value: 'narrative', label: 'Story-Led Learning', description: 'Teach through clear stories, relatable situations, case studies, and memorable examples.' },
];

const REFERENCE_STYLE_OPTIONS: { value: BookConfig['referenceStyle']; label: string; description: string }[] = [
  { value: 'balanced', label: 'Balanced References', description: 'Reliable books, research, and trusted institutions with readable in-text citations.' },
  { value: 'academic', label: 'Academic', description: 'Prioritize primary research and scholarly sources; use consistent numbered citations and full bibliographic details when known.' },
  { value: 'beginner', label: 'Beginner-Friendly', description: 'Keep citations light and add a short, accessible further-reading list.' },
];

const PAGE_MARGIN_OPTIONS: { value: BookConfig['pageMargin']; label: string; detail: string }[] = [
  { value: 'compact', label: 'Compact', detail: 'More text per page' },
  { value: 'standard', label: 'Standard', detail: 'Balanced reading space' },
  { value: 'wide', label: 'Wide', detail: 'Roomier page edges' },
];

const MIN_CHAPTERS = 3;
const MAX_CHAPTERS = 12;

const ConfigDrawer: React.FC<ConfigDrawerProps> = ({
  isOpen,
  config,
  onChange,
  onClose,
}) => {
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    closeButtonRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const updateChapters = (value: number) => {
    const clamped = Math.max(MIN_CHAPTERS, Math.min(MAX_CHAPTERS, Math.round(value)));
    onChange({ ...config, chapterCount: clamped });
  };

  const resetDefaults = () => {
    onChange({ ...DEFAULT_BOOK_CONFIG });
  };

  return (
    <div
      className={`no-print fixed inset-0 z-[90] transition-opacity duration-200 ${
        isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
      aria-hidden={!isOpen}
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/65 backdrop-blur-xs"
        onClick={onClose}
      />

      {/* Slide-over Panel */}
      <aside
        id="config-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="config-drawer-title"
        className={`absolute top-0 right-0 h-full w-full max-w-md bg-zinc-900 border-l border-zinc-800 shadow-2xl flex flex-col transition-transform duration-200 ease-out motion-reduce:transition-none ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-zinc-800 flex items-center justify-between gap-4">
          <div>
            <h2 id="config-drawer-title" className="text-lg font-bold text-zinc-100 tracking-tight">
              Editorial Configuration
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Applies to both the book outline and every chapter.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close configuration drawer"
            className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                clipRule="evenodd"
              />
            </svg>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-8">
          {/* Writing Tone */}
          <section aria-labelledby="tone-section-label">
            <div className="mb-3">
              <h3 id="tone-section-label" className="text-sm font-semibold text-zinc-100">
                Writing Tone
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Choose the narrative voice and emotional register.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {TONE_OPTIONS.map((option) => {
                const isSelected = config.tone === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => onChange({ ...config, tone: option.value })}
                    aria-pressed={isSelected}
                    className={`text-left p-3.5 rounded-xl border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isSelected
                        ? 'bg-indigo-600/15 border-indigo-500 text-zinc-100'
                        : 'bg-zinc-950/40 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/40'
                    }`}
                  >
                    <div className="text-sm font-semibold whitespace-nowrap">{option.label}</div>
                    <p className="text-xs text-zinc-400 mt-1 leading-snug">
                      {option.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="border-t border-zinc-800" />

          {/* Target Audience */}
          <section aria-labelledby="audience-section-label">
            <div className="mb-3">
              <h3 id="audience-section-label" className="text-sm font-semibold text-zinc-100">
                Target Audience
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Guides vocabulary depth, pacing, and thematic complexity.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {AUDIENCE_OPTIONS.map((audience) => {
                const isSelected = config.targetAudience === audience;
                return (
                  <button
                    key={audience}
                    type="button"
                    onClick={() => onChange({ ...config, targetAudience: audience })}
                    aria-pressed={isSelected}
                    className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isSelected
                        ? 'bg-indigo-600/15 border-indigo-500 text-zinc-100'
                        : 'bg-zinc-950/40 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/40'
                    }`}
                  >
                    {audience}
                  </button>
                );
              })}
            </div>
          </section>

          <div className="border-t border-zinc-800" />

          {/* Learning Framework */}
          <section aria-labelledby="learning-section-label">
            <div className="mb-3">
              <h3 id="learning-section-label" className="text-sm font-semibold text-zinc-100">Learning Framework</h3>
              <p className="text-xs text-zinc-400 mt-0.5">Designed to make ideas easier to understand, remember, and apply after one focused read.</p>
            </div>
            <div className="space-y-2">
              {LEARNING_MODE_OPTIONS.map((option) => {
                const isSelected = (config.learningMode ?? 'one-pass') === option.value;
                return (
                  <button key={option.value} type="button"
                    onClick={() => onChange({ ...config, learningMode: option.value })}
                    aria-pressed={isSelected}
                    className={`w-full text-left p-3.5 rounded-xl border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isSelected ? 'bg-indigo-600/15 border-indigo-500 text-zinc-100' : 'bg-zinc-950/40 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/40'
                    }`}>
                    <div className="text-sm font-semibold">{option.label}</div>
                    <p className="text-xs text-zinc-400 mt-1 leading-snug">{option.description}</p>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="border-t border-zinc-800" />

          {/* Math Rules */}
          <section aria-labelledby="math-section-label">
            <div className="mb-3">
              <h3 id="math-section-label" className="text-sm font-semibold text-zinc-100">
                Math & Equation Rules
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Controls how mathematical ideas, formulas, examples, and answers are explained in the outline and chapters.
              </p>
            </div>
            <div className="space-y-2">
              {MATH_MODE_OPTIONS.map((option) => {
                const isSelected = (config.mathMode ?? 'automatic') === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => onChange({ ...config, mathMode: option.value })}
                    aria-pressed={isSelected}
                    className={`w-full text-left p-3.5 rounded-xl border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isSelected
                        ? 'bg-indigo-600/15 border-indigo-500 text-zinc-100'
                        : 'bg-zinc-950/40 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/40'
                    }`}
                  >
                    <div className="text-sm font-semibold">{option.label}</div>
                    <p className="text-xs text-zinc-400 mt-1 leading-snug">
                      {option.description}
                    </p>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-zinc-500 mt-3 leading-relaxed">
              Equations use readable text and standard symbols in the current preview and print layout; raw LaTeX is avoided.
            </p>
          </section>

          <div className="border-t border-zinc-800" />

          {/* Reference Style */}
          <section aria-labelledby="reference-section-label">
            <div className="mb-3">
              <h3 id="reference-section-label" className="text-sm font-semibold text-zinc-100">References & Citations</h3>
              <p className="text-xs text-zinc-400 mt-0.5">Choose source depth and citation style. The model does not live-check sources, so verify bibliographic details before formal publication.</p>
            </div>
            <div className="space-y-2">
              {REFERENCE_STYLE_OPTIONS.map((option) => {
                const isSelected = (config.referenceStyle ?? 'balanced') === option.value;
                return (
                  <button key={option.value} type="button"
                    onClick={() => onChange({ ...config, referenceStyle: option.value })}
                    aria-pressed={isSelected}
                    className={`w-full text-left p-3.5 rounded-xl border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isSelected ? 'bg-indigo-600/15 border-indigo-500 text-zinc-100' : 'bg-zinc-950/40 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/40'
                    }`}>
                    <div className="text-sm font-semibold">{option.label}</div>
                    <p className="text-xs text-zinc-400 mt-1 leading-snug">{option.description}</p>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="border-t border-zinc-800" />

          {/* Page Layout */}
          <section aria-labelledby="page-margin-section-label">
            <div className="mb-3">
              <h3 id="page-margin-section-label" className="text-sm font-semibold text-zinc-100">Page Layout & Margins</h3>
              <p className="text-xs text-zinc-400 mt-0.5">Controls manuscript preview spacing and A4 print margins.</p>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {PAGE_MARGIN_OPTIONS.map((option) => {
                const isSelected = (config.pageMargin ?? 'standard') === option.value;
                return (
                  <button key={option.value} type="button"
                    onClick={() => onChange({ ...config, pageMargin: option.value })}
                    aria-pressed={isSelected}
                    className={`rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isSelected ? 'bg-indigo-600/15 border-indigo-500 text-zinc-100' : 'bg-zinc-950/40 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                    }`}>
                    <div className="text-sm font-semibold">{option.label}</div>
                    <p className="text-[10px] text-zinc-400 mt-1 leading-snug">{option.detail}</p>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="border-t border-zinc-800" />

          {/* Chapter Count */}
          <section aria-labelledby="chapters-section-label">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 id="chapters-section-label" className="text-sm font-semibold text-zinc-100">
                  Chapter Count
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Sets the exact number of chapters in the outline.
                </p>
              </div>
              <span className="text-sm font-semibold text-indigo-400 tabular-nums whitespace-nowrap">
                {config.chapterCount} Chapters
              </span>
            </div>

            <div className="flex items-center gap-3 bg-zinc-950/40 border border-zinc-800 rounded-xl p-3">
              <button
                type="button"
                onClick={() => updateChapters(config.chapterCount - 1)}
                disabled={config.chapterCount <= MIN_CHAPTERS}
                aria-label="Decrease chapter count"
                className="min-w-[40px] min-h-[40px] rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-100 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                −
              </button>
              <input
                type="range"
                min={MIN_CHAPTERS}
                max={MAX_CHAPTERS}
                step={1}
                value={config.chapterCount}
                onChange={(e) => updateChapters(Number(e.target.value))}
                aria-label="Chapter count"
                className="flex-1 accent-indigo-500 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => updateChapters(config.chapterCount + 1)}
                disabled={config.chapterCount >= MAX_CHAPTERS}
                aria-label="Increase chapter count"
                className="min-w-[40px] min-h-[40px] rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-100 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                +
              </button>
            </div>
            <div className="flex justify-between text-[11px] text-zinc-500 mt-1.5 px-1 tabular-nums">
              <span>{MIN_CHAPTERS} (Short)</span>
              <span>5 (Standard)</span>
              <span>{MAX_CHAPTERS} (Epic)</span>
            </div>
          </section>

          <div className="border-t border-zinc-800" />

          {/* Optional Custom Style Note */}
          <section aria-labelledby="note-section-label">
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="custom-style-note" id="note-section-label" className="text-sm font-semibold text-zinc-100">
                Additional Style Direction
              </label>
              <span className="text-[11px] text-zinc-500 tabular-nums">
                {config.customNote.length}/300
              </span>
            </div>
            <p className="text-xs text-zinc-400 mb-3">
              Default: professional, formal, academically rigorous storytelling, adapted to the book's subject.
            </p>
            <textarea
              id="custom-style-note"
              rows={3}
              maxLength={300}
              value={config.customNote}
              onChange={(e) => onChange({ ...config, customNote: e.target.value })}
              placeholder="Professional formal academic narrative..."
              className="w-full rounded-xl bg-zinc-950/60 border border-zinc-800 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 resize-none"
            />
          </section>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-zinc-800 bg-zinc-900 flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={resetDefaults}
            className="min-h-[44px] whitespace-nowrap shrink-0 text-sm"
          >
            Reset Defaults
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={onClose}
            className="min-h-[44px] whitespace-nowrap shrink-0 text-sm"
          >
            Apply Settings
          </Button>
        </div>
      </aside>
    </div>
  );
};

export default ConfigDrawer;
