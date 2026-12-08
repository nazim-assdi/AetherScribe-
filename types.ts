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

export type ManuscriptVisualType =
  | 'bar'
  | 'line'
  | 'pie'
  | 'flowchart'
  | 'timeline'
  | 'table'
  | 'diagram'
  | 'illustration';

export interface ManuscriptVisual {
  id: string;
  type: ManuscriptVisualType;
  title: string;
  subtitle?: string;
  caption?: string;
  sourceNote?: string;
  unit?: string;
  labels?: string[];
  values?: number[];
  steps?: string[];
  events?: { date: string; title: string; description?: string }[];
  columns?: string[];
  rows?: string[][];
  nodes?: { label: string; description?: string }[];
  relationships?: { from: string; to: string; label?: string }[];
}

const visualText = (value: unknown, maxLength = 160): string =>
  typeof value === 'string' ? value.trim().slice(0, maxLength) : '';

const visualTextArray = (value: unknown, maximum = 10, maxLength = 120): string[] =>
  Array.isArray(value)
    ? value.slice(0, maximum).map((item) => visualText(item, maxLength)).filter(Boolean)
    : [];

/** Validate and bound AI-generated visual data before it reaches the manuscript UI or exports. */
export const normalizeManuscriptVisuals = (value: unknown): ManuscriptVisual[] => {
  if (!Array.isArray(value)) return [];

  const result: ManuscriptVisual[] = [];
  for (const raw of value.slice(0, 4)) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const type = item.type;
    const title = visualText(item.title, 140);
    if (!title) continue;

    const subtitle = visualText(item.subtitle, 180);
    const caption = visualText(item.caption, 300);
    const sourceNote = visualText(item.sourceNote, 200);
    const base = {
      id: visualText(item.id, 64) || 'visual-' + (result.length + 1),
      title,
      ...(subtitle ? { subtitle } : {}),
      ...(caption ? { caption } : {}),
      ...(sourceNote ? { sourceNote } : {}),
    };

    if (type === 'bar' || type === 'line' || type === 'pie') {
      const labels = visualTextArray(item.labels, 10, 60);
      const values = Array.isArray(item.values)
        ? item.values.slice(0, 10).map((number) => Number(number))
        : [];
      if (labels.length < 2 || values.length !== labels.length) continue;
      if (values.some((number) => !Number.isFinite(number) || Math.abs(number) > 1e12)) continue;
      if (type === 'bar' && values.some((number) => number < 0)) continue;
      if (type === 'pie' && (values.some((number) => number < 0) || values.reduce((a, b) => a + b, 0) <= 0)) continue;
      const unit = visualText(item.unit, 24);
      result.push({ ...base, type, labels, values, ...(unit ? { unit } : {}) });
      continue;
    }

    if (type === 'flowchart') {
      const steps = visualTextArray(item.steps, 8, 120);
      if (steps.length < 2) continue;
      result.push({ ...base, type, steps });
      continue;
    }

    if (type === 'timeline') {
      const events = Array.isArray(item.events)
        ? item.events.slice(0, 10).flatMap((event) => {
            if (typeof event !== 'object' || event === null || Array.isArray(event)) return [];
            const row = event as Record<string, unknown>;
            const date = visualText(row.date, 60);
            const eventTitle = visualText(row.title, 100);
            if (!date || !eventTitle) return [];
            const description = visualText(row.description, 220);
            return [{ date, title: eventTitle, ...(description ? { description } : {}) }];
          })
        : [];
      if (events.length < 2) continue;
      result.push({ ...base, type, events });
      continue;
    }

    if (type === 'table') {
      const columns = visualTextArray(item.columns, 5, 60);
      const rows = Array.isArray(item.rows)
        ? item.rows.slice(0, 12).map((row) => visualTextArray(row, columns.length, 120))
        : [];
      if (columns.length < 2 || rows.length < 1 || rows.some((row) => row.length !== columns.length)) continue;
      result.push({ ...base, type, columns, rows });
      continue;
    }

    if (type === 'diagram' || type === 'illustration') {
      const nodes = Array.isArray(item.nodes)
        ? item.nodes.slice(0, 8).flatMap((node) => {
            if (typeof node !== 'object' || node === null || Array.isArray(node)) return [];
            const row = node as Record<string, unknown>;
            const label = visualText(row.label, 90);
            if (!label) return [];
            const description = visualText(row.description, 180);
            return [{ label, ...(description ? { description } : {}) }];
          })
        : [];
      if (nodes.length < 2) continue;

      const nodeLabels = new Set(nodes.map((node) => node.label));
      const relationships = Array.isArray(item.relationships)
        ? item.relationships.slice(0, 10).flatMap((relationship) => {
            if (typeof relationship !== 'object' || relationship === null || Array.isArray(relationship)) return [];
            const row = relationship as Record<string, unknown>;
            const from = visualText(row.from, 90);
            const to = visualText(row.to, 90);
            if (!from || !to || from === to || !nodeLabels.has(from) || !nodeLabels.has(to)) return [];
            const label = visualText(row.label, 100);
            return [{ from, to, ...(label ? { label } : {}) }];
          })
        : [];
      result.push({ ...base, type, nodes, ...(relationships.length ? { relationships } : {}) });
    }
  }

  return result;
};

export interface Chapter {
  id: string;
  title: string;
  content: string;
  summary?: string;
  visuals?: ManuscriptVisual[];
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

/** Remove private generation metadata from chapter text, including malformed visual markers. */
export const stripInternalManuscriptArtifacts = (value: string): string => {
  const text = typeof value === 'string' ? value : '';
  const markers = ['[[AETHER_VISUALS]]', '[[/AETHER_VISUALS]]', '[[AETHER_SUMMARY]]'];
  const positions = markers.map((marker) => text.indexOf(marker)).filter((index) => index >= 0);
  return (positions.length ? text.slice(0, Math.min(...positions)) : text).trimEnd();
};
