import React, { useState } from "react";
import { Book } from "../types";
import {
  auditManuscript,
  polishPassage,
  EditorialAuditReport,
  EditorialSeverity,
  PolishResult,
} from "../services/editorialService";

type EditorialTab = "overview" | "issues" | "continuity" | "sources" | "polish";

interface EditorialStudioProps {
  book: Book;
  language: string;
  initialPassage?: string;
  onClose: () => void;
  onUpdateChapter: (chapterId: string, content: string) => void;
}

const TABS: { id: EditorialTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "issues", label: "Editorial findings" },
  { id: "continuity", label: "Continuity" },
  { id: "sources", label: "Evidence desk" },
  { id: "polish", label: "Literary polish" },
];

const severityClass: Record<EditorialSeverity, string> = {
  high: "border-red-500/30 bg-red-500/10 text-red-300",
  medium: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  low: "border-sky-500/30 bg-sky-500/10 text-sky-300",
};

const normalizeForCompare = (value: string) =>
  value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function findRepeatedParagraphs(book: Book): number {
  const seen = new Set<string>();
  let duplicates = 0;
  book.chapters.forEach((chapter) => {
    chapter.content.split(/\n\s*\n/).forEach((paragraph) => {
      const normalized = normalizeForCompare(paragraph);
      if (normalized.length < 100) return;
      if (seen.has(normalized)) duplicates += 1;
      else seen.add(normalized);
    });
  });
  return duplicates;
}

const EditorialStudio: React.FC<EditorialStudioProps> = ({
  book,
  language,
  initialPassage = "",
  onClose,
  onUpdateChapter,
}) => {
  const initialChapter = book.chapters.find((chapter) =>
    initialPassage.trim() && chapter.content.includes(initialPassage.trim())
  ) ?? book.chapters[0];

  const [activeTab, setActiveTab] = useState<EditorialTab>("overview");
  const [report, setReport] = useState<EditorialAuditReport | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditError, setAuditError] = useState("");
  const [selectedChapterId, setSelectedChapterId] = useState(initialChapter?.id ?? "");
  const [passage, setPassage] = useState(initialPassage);
  const [polishResult, setPolishResult] = useState<PolishResult | null>(null);
  const [polishBusy, setPolishBusy] = useState(false);
  const [polishError, setPolishError] = useState("");
  const [notice, setNotice] = useState("");

  const wordCount = book.chapters.reduce((sum, chapter) =>
    sum + (chapter.content.trim() ? chapter.content.trim().split(/\s+/).length : 0), 0);
  const duplicateParagraphs = findRepeatedParagraphs(book);
  const averageWords = book.chapters.length ? Math.round(wordCount / book.chapters.length) : 0;
  const selectedChapter = book.chapters.find((chapter) => chapter.id === selectedChapterId);

  const runAudit = async () => {
    setAuditBusy(true);
    setAuditError("");
    setNotice("");
    try {
      const nextReport = await auditManuscript(book);
      setReport(nextReport);
      setActiveTab("overview");
    } catch (error) {
      setAuditError(error instanceof Error ? error.message : "The manuscript audit could not be completed.");
    } finally {
      setAuditBusy(false);
    }
  };

  const runPolish = async () => {
    if (!selectedChapter || !passage.trim()) return;
    setPolishBusy(true);
    setPolishError("");
    setPolishResult(null);
    setNotice("");
    try {
      const result = await polishPassage(book.title, selectedChapter.title, language, passage.trim());
      setPolishResult(result);
    } catch (error) {
      setPolishError(error instanceof Error ? error.message : "The passage could not be polished.");
    } finally {
      setPolishBusy(false);
    }
  };

  const acceptPolish = () => {
    if (!selectedChapter || !polishResult || !passage.trim()) return;
    const targetPassage = passage.trim();
    const index = selectedChapter.content.indexOf(targetPassage);
    if (index < 0) {
      setPolishError("The original passage no longer matches this chapter. Copy the current passage into the editor and try again.");
      return;
    }
    const updated = selectedChapter.content.slice(0, index) +
      polishResult.revisedText +
      selectedChapter.content.slice(index + targetPassage.length);
    onUpdateChapter(selectedChapter.id, updated);
    setPassage(polishResult.revisedText);
    setPolishResult(null);
    setNotice("The revised passage has been applied to the chapter. Run the full audit again to refresh the report.");
  };

  const highIssues = report?.issues.filter((issue) => issue.severity === "high").length ?? 0;
  const mediumIssues = report?.issues.filter((issue) => issue.severity === "medium").length ?? 0;

  const downloadQualityReport = () => {
    if (!report) return;
    const lines = [
      "AETHERSCRIBE — FINAL MANUSCRIPT QUALITY REPORT",
      "Title: " + book.title,
      "Author: " + book.author,
      "Genre: " + book.genre,
      "Generated: " + new Date().toLocaleString(),
      "",
      "OVERALL EDITORIAL SCORE: " + report.overallScore + "/100",
      report.executiveSummary,
      "",
      "CHAPTER ASSESSMENTS",
      ...report.chapterReviews.flatMap((chapter) => [
        chapter.chapterTitle + " — " + chapter.score + "/100",
        chapter.summary,
        "Strengths: " + chapter.strengths.join("; "),
        "Concerns: " + chapter.concerns.join("; "),
        "Next step: " + chapter.nextStep,
        "",
      ]),
      "EDITORIAL FINDINGS",
      ...report.issues.flatMap((issue) => [
        "[" + issue.severity.toUpperCase() + "] " + issue.category + " — " + issue.chapterTitle,
        issue.excerpt ? "Excerpt: " + issue.excerpt : "",
        issue.explanation,
        "Suggestion: " + issue.suggestion,
        "",
      ]),
      "CONTINUITY CHECKS",
      ...report.continuityChecks.flatMap((check) => [
        "[" + check.severity.toUpperCase() + "] " + check.kind + " — " + check.subject,
        check.observations,
        check.concern ? "Potential conflict: " + check.concern : "",
        "",
      ]),
      "SOURCE & CITATION DESK",
      "External source verification was not performed by this report.",
      ...report.sourceChecks.flatMap((source) => [
        "[" + source.status + "] " + source.chapterTitle,
        "Claim: " + source.claim,
        source.citedSource ? "Cited source: " + source.citedSource : "",
        source.explanation,
        "Next step: " + source.nextStep,
        "",
      ]),
      "",
      "NOTE: AI-assisted editorial recommendations. Human review and external fact-checking remain necessary.",
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = book.title.replace(/[^a-z0-9_-]+/gi, "_").slice(0, 70) + "_Quality_Report.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="no-print fixed inset-0 z-[120] flex flex-col bg-zinc-950 text-zinc-100" role="dialog" aria-modal="true" aria-labelledby="editorial-studio-title">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 bg-zinc-900/95 px-5 py-4 md:px-8">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-xl text-indigo-300">✦</div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-indigo-400">AetherScribe</p>
            <h2 id="editorial-studio-title" className="text-lg font-bold tracking-tight">AI Editorial Studio</h2>
            <p className="max-w-[70vw] truncate text-xs text-zinc-500">{book.title} · {book.chapters.length} chapters</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={runAudit} disabled={auditBusy || book.chapters.length === 0} className="min-h-10 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50">
            {auditBusy ? "Reviewing manuscript…" : report ? "Run audit again" : "Run full manuscript audit"}
          </button>
          {report && (
            <button type="button" onClick={downloadQualityReport} className="min-h-10 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-800">
              Export quality report
            </button>
          )}
          <button type="button" onClick={onClose} className="min-h-10 rounded-xl border border-zinc-700 px-3 py-2 text-sm font-semibold text-zinc-300 transition hover:bg-zinc-800" aria-label="Close Editorial Studio">✕</button>
        </div>
      </header>

      <nav className="flex gap-1 overflow-x-auto border-b border-zinc-800 bg-zinc-900/60 px-4 md:px-8" aria-label="Editorial tools">
        {TABS.map((tab) => (
          <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} aria-pressed={activeTab === tab.id} className={"shrink-0 border-b-2 px-4 py-3 text-xs font-semibold transition " + (activeTab === tab.id ? "border-indigo-400 text-indigo-200" : "border-transparent text-zinc-500 hover:text-zinc-200")}>
            {tab.label}
          </button>
        ))}
      </nav>

      <main className="flex-1 overflow-y-auto px-4 py-6 md:px-8 md:py-8">
        <div className="mx-auto max-w-6xl space-y-6">
          {(auditError || polishError) && (
            <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
              {auditError || polishError}
            </div>
          )}
          {notice && (
            <div role="status" className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
              {notice}
            </div>
          )}

          {activeTab === "overview" && (
            <>
              {!report ? (
                <section className="rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6 md:p-10">
                  <p className="text-xs font-bold uppercase tracking-[0.22em] text-indigo-300">Editorial quality control</p>
                  <h3 className="mt-3 max-w-3xl text-3xl font-bold leading-tight">A second editorial pass before your manuscript goes to readers.</h3>
                  <p className="mt-4 max-w-3xl text-sm leading-7 text-zinc-400">Review the whole book for repetition, chapter strength, character and timeline continuity, terminology drift, unsupported claims, and reference integrity. Findings are suggestions for an editor—not automatic changes to your manuscript.</p>
                  <button type="button" onClick={runAudit} disabled={auditBusy || book.chapters.length === 0} className="mt-7 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
                    {auditBusy ? "Reading the manuscript…" : "Start editorial review"}
                  </button>
                </section>
              ) : (
                <>
                  <section className="grid gap-4 md:grid-cols-[1fr_2fr]">
                    <div className="rounded-3xl border border-indigo-500/20 bg-indigo-500/10 p-6">
                      <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-300">Editorial score</p>
                      <p className="mt-3 text-6xl font-black tabular-nums">{Math.max(0, Math.min(100, report.overallScore))}<span className="text-xl text-indigo-300">/100</span></p>
                      <p className="mt-3 text-sm leading-6 text-zinc-300">{report.executiveSummary}</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
                        <p className="text-xs text-zinc-500">High priority</p>
                        <p className="mt-2 text-3xl font-bold text-red-300">{highIssues}</p>
                        <p className="text-xs text-zinc-500">Needs attention</p>
                      </div>
                      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
                        <p className="text-xs text-zinc-500">Medium priority</p>
                        <p className="mt-2 text-3xl font-bold text-amber-300">{mediumIssues}</p>
                        <p className="text-xs text-zinc-500">Worth revising</p>
                      </div>
                      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
                        <p className="text-xs text-zinc-500">Chapter average</p>
                        <p className="mt-2 text-3xl font-bold text-zinc-100">{averageWords.toLocaleString()}</p>
                        <p className="text-xs text-zinc-500">Words per chapter</p>
                      </div>
                    </div>
                  </section>

                  <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                      <h3 className="font-bold">Chapter-by-chapter assessment</h3>
                      <span className="text-xs text-zinc-500">{wordCount.toLocaleString()} manuscript words</span>
                    </div>
                    <div className="space-y-3">
                      {report.chapterReviews.map((chapter, index) => (
                        <div key={chapter.chapterId || index} className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <p className="text-sm font-semibold text-zinc-100">{chapter.chapterTitle}</p>
                              <p className="mt-1 text-xs leading-5 text-zinc-400">{chapter.summary}</p>
                            </div>
                            <span className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm font-bold tabular-nums">{Math.max(0, Math.min(100, chapter.score))}/100</span>
                          </div>
                          {chapter.concerns?.length > 0 && <p className="mt-3 text-xs leading-5 text-amber-200/90">{chapter.concerns.join(" · ")}</p>}
                          {chapter.nextStep && <p className="mt-2 text-xs leading-5 text-indigo-200">Next: {chapter.nextStep}</p>}
                        </div>
                      ))}
                    </div>
                  </section>
                </>
              )}

              <section className="grid gap-3 md:grid-cols-3">
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
                  <p className="text-xs font-semibold text-zinc-400">Local repetition signal</p>
                  <p className="mt-2 text-2xl font-bold">{duplicateParagraphs}</p>
                  <p className="mt-1 text-xs leading-5 text-zinc-500">Exact repeated paragraphs longer than 100 characters. Intentional refrains may be valid.</p>
                </div>
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
                  <p className="text-xs font-semibold text-zinc-400">Manuscript coverage</p>
                  <p className="mt-2 text-2xl font-bold">{book.chapters.length} / {book.tableOfContents.length}</p>
                  <p className="mt-1 text-xs leading-5 text-zinc-500">Generated chapters compared with the planned contents.</p>
                </div>
                <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-5">
                  <p className="text-xs font-semibold text-amber-300">External fact-checking</p>
                  <p className="mt-2 text-sm font-bold text-zinc-100">Not yet verified</p>
                  <p className="mt-1 text-xs leading-5 text-zinc-500">The audit reviews citation structure, but does not browse the web or certify factual claims.</p>
                </div>
              </section>
            </>
          )}

          {activeTab === "issues" && (
            <section className="space-y-3">
              <div>
                <h3 className="text-xl font-bold">Editorial findings</h3>
                <p className="mt-1 text-sm text-zinc-500">Specific passages, why they may be weak, and a suggested next step.</p>
              </div>
              {!report ? (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-sm text-zinc-400">Run the full manuscript audit to populate findings.</div>
              ) : report.issues.length === 0 ? (
                <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-6 text-sm text-emerald-200">No material editorial issues were returned. A human review is still recommended.</div>
              ) : report.issues.map((issue, index) => (
                <article key={issue.id || index} className="rounded-2xl border border-zinc-800 bg-zinc-900/75 p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={"rounded-lg border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider " + (severityClass[issue.severity] || severityClass.low)}>{issue.severity} priority</span>
                    <span className="text-xs font-semibold text-indigo-300">{issue.category}</span>
                    <span className="text-xs text-zinc-500">{issue.chapterTitle}</span>
                  </div>
                  {issue.excerpt && <blockquote className="mt-3 border-l-2 border-zinc-600 pl-3 text-sm italic leading-6 text-zinc-300">{issue.excerpt}</blockquote>}
                  <p className="mt-3 text-sm leading-6 text-zinc-300">{issue.explanation}</p>
                  <p className="mt-2 text-sm leading-6 text-indigo-200">Suggestion: {issue.suggestion}</p>
                  <button type="button" onClick={() => { setActiveTab("polish"); setSelectedChapterId(issue.chapterId); setPassage(issue.excerpt); setPolishResult(null); setPolishError(""); }} disabled={!issue.excerpt || !book.chapters.some((chapter) => chapter.id === issue.chapterId)} className="mt-4 rounded-lg border border-indigo-500/30 px-3 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/10 disabled:opacity-40">Polish this passage</button>
                </article>
              ))}
            </section>
          )}

          {activeTab === "continuity" && (
            <section className="space-y-4">
              <div>
                <h3 className="text-xl font-bold">Continuity ledger</h3>
                <p className="mt-1 text-sm text-zinc-500">Character, timeline, terminology, setting, and factual consistency across chapters.</p>
              </div>
              {!report ? (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-sm text-zinc-400">Run the full manuscript audit first.</div>
              ) : report.continuityChecks.length === 0 ? (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-sm text-zinc-400">No continuity observations were returned. This is not a guarantee that every detail is consistent.</div>
              ) : report.continuityChecks.map((check, index) => (
                <article key={index} className="rounded-2xl border border-zinc-800 bg-zinc-900/75 p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={"rounded-lg border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider " + (severityClass[check.severity] || severityClass.low)}>{check.severity}</span>
                    <span className="text-xs font-semibold text-indigo-300">{check.kind}</span>
                  </div>
                  <h4 className="mt-3 font-semibold">{check.subject}</h4>
                  <p className="mt-2 text-sm leading-6 text-zinc-400">{check.observations}</p>
                  {check.concern && <p className="mt-2 text-sm leading-6 text-amber-200">Potential conflict: {check.concern}</p>}
                </article>
              ))}
            </section>
          )}

          {activeTab === "sources" && (
            <section className="space-y-4">
              <div className="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-5">
                <h3 className="font-bold text-amber-200">Reference integrity is not the same as fact verification</h3>
                <p className="mt-2 text-sm leading-6 text-zinc-400">This desk can identify claims without nearby citations, incomplete bibliographic details, and claims that need an external source check. It does not open URLs, search scholarly databases, or certify that a source supports a statement.</p>
              </div>
              {!report ? (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-sm text-zinc-400">Run the full manuscript audit to inspect claims and references.</div>
              ) : report.sourceChecks.length === 0 ? (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-sm text-zinc-400">No source-specific findings were returned. This does not mean the factual claims have been verified.</div>
              ) : report.sourceChecks.map((source, index) => (
                <article key={index} className="rounded-2xl border border-zinc-800 bg-zinc-900/75 p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-200">{source.status.replace(/-/g, " ")}</span>
                    <span className="text-xs text-zinc-500">{source.chapterTitle}</span>
                  </div>
                  <p className="mt-3 text-sm font-medium leading-6 text-zinc-100">{source.claim}</p>
                  {source.citedSource && <p className="mt-2 text-xs text-zinc-400">Cited reference: {source.citedSource}</p>}
                  <p className="mt-2 text-sm leading-6 text-zinc-400">{source.explanation}</p>
                  <p className="mt-2 text-sm leading-6 text-indigo-200">Next step: {source.nextStep}</p>
                </article>
              ))}
            </section>
          )}

          {activeTab === "polish" && (
            <section className="grid gap-5 lg:grid-cols-2">
              <div className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
                <div>
                  <h3 className="text-xl font-bold">Sentence & paragraph refinement</h3>
                  <p className="mt-1 text-sm leading-6 text-zinc-500">Select text in the reader before opening this studio, or paste a passage below. The rewrite will not be applied until you accept it.</p>
                </div>
                <label className="block text-xs font-semibold text-zinc-400" htmlFor="editorial-chapter">Chapter</label>
                <select id="editorial-chapter" value={selectedChapterId} onChange={(event) => { setSelectedChapterId(event.target.value); setPolishResult(null); setPolishError(""); }} className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-sm text-zinc-100 outline-none focus:border-indigo-500">
                  {book.chapters.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}
                </select>
                <label className="block text-xs font-semibold text-zinc-400" htmlFor="editorial-passage">Original passage</label>
                <textarea id="editorial-passage" rows={12} value={passage} onChange={(event) => { setPassage(event.target.value); setPolishResult(null); }} placeholder="Paste one sentence or paragraph from the selected chapter…" className="w-full resize-y rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm leading-7 text-zinc-100 outline-none focus:border-indigo-500" />
                <button type="button" onClick={runPolish} disabled={polishBusy || !passage.trim() || !selectedChapter} className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50">
                  {polishBusy ? "Refining passage…" : "Refine selected passage"}
                </button>
              </div>

              <div className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5">
                <div>
                  <h3 className="text-xl font-bold">Revision preview</h3>
                  <p className="mt-1 text-sm text-zinc-500">Compare the proposed revision before applying it.</p>
                </div>
                {!polishResult ? (
                  <div className="flex min-h-64 items-center justify-center rounded-xl border border-dashed border-zinc-700 px-6 text-center text-sm leading-6 text-zinc-500">Your suggested revision will appear here. Facts, names, dates, point of view, and intended meaning should remain intact.</div>
                ) : (
                  <>
                    <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/5 p-4">
                      <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-indigo-300">Suggested revision</p>
                      <p className="whitespace-pre-wrap text-sm leading-7 text-zinc-100">{polishResult.revisedText}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-zinc-300">Editorial rationale</p>
                      <p className="mt-1 text-sm leading-6 text-zinc-400">{polishResult.rationale}</p>
                    </div>
                    {polishResult.preservedDetails.length > 0 && (
                      <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-3">
                        <p className="text-xs font-semibold text-zinc-300">Details preserved</p>
                        <p className="mt-2 text-xs leading-5 text-zinc-400">{polishResult.preservedDetails.join(" · ")}</p>
                      </div>
                    )}
                    {polishResult.watchouts.length > 0 && <div className="text-xs leading-5 text-amber-200">Review carefully: {polishResult.watchouts.join(" · ")}</div>}
                    <button type="button" onClick={acceptPolish} disabled={!selectedChapter?.content.includes(passage.trim())} className="w-full rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50">Accept and update chapter</button>
                    <button type="button" onClick={() => setPolishResult(null)} className="w-full rounded-xl border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-zinc-300 hover:bg-zinc-800">Keep original</button>
                  </>
                )}
              </div>
            </section>
          )}
        </div>
      </main>

      <footer className="border-t border-zinc-800 bg-zinc-900/90 px-5 py-3 text-center text-[11px] text-zinc-500">
        Editorial findings are AI-assisted recommendations. Keep your source draft and make the final editorial decisions yourself.
      </footer>
    </div>
  );
};

export default EditorialStudio;
