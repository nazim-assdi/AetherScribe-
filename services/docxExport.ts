import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  TextRun,
} from "docx";
import type { Book, Chapter } from "../types";
import { normalizeChapterInlineText, parseChapterContent } from "./chapterContent";

function safeFileBaseName(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 100) || "AetherScribe_Manuscript";
}

function inlineRuns(
  value: string,
  style: { bold?: boolean; italics?: boolean; color?: string; size?: number } = {},
): TextRun[] {
  const normalized = normalizeChapterInlineText(value);
  const tokens = normalized
    .split(/(\*\*[^*]+?\*\*|__[^_]+__|\*[^*\n]+?\*)/g)
    .filter(Boolean);

  return tokens.map((token) => {
    const isBold = (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"));
    const isItalic = !isBold && token.startsWith("*") && token.endsWith("*");
    const text = isBold || isItalic ? token.slice(isBold ? 2 : 1, isBold ? -2 : -1) : token;

    return new TextRun({
      text,
      font: "Cambria",
      size: 24,
      ...style,
      bold: style.bold ?? isBold,
      italics: style.italics ?? isItalic,
    });
  });
}
function chapterParagraphs(chapter: Chapter): Paragraph[] {
  const paragraphs: Paragraph[] = [];

  for (const block of parseChapterContent(chapter.content)) {
    if (block.type === "heading") {
      const headingLevel = block.level <= 1
        ? HeadingLevel.HEADING_2
        : block.level === 2
          ? HeadingLevel.HEADING_3
          : HeadingLevel.HEADING_4;
      paragraphs.push(new Paragraph({
        children: [
          new TextRun({ text: "✦", font: "Aptos Display", bold: true, color: "5B5BD6", size: 28 }),
          ...inlineRuns("  " + block.text, {
            bold: true,
            color: "25253A",
            size: block.level <= 2 ? 30 : 26,
          }),
        ],
        heading: headingLevel,
        border: {
          bottom: { style: BorderStyle.SINGLE, size: 5, color: "DCE0EE", space: 7 },
        },
        spacing: { before: 300, after: 150 },
      }));
      continue;
    }

    if (block.type === "equation") {
      paragraphs.push(new Paragraph({
        children: [
          new TextRun({ text: "ƒx", font: "Cambria Math", bold: true, color: "5B5BD6", size: 22 }),
          new TextRun({ text: "   " + block.text, font: "Cambria Math", bold: true, color: "27272A", size: 25 }),
        ],
        alignment: AlignmentType.CENTER,
        shading: { type: ShadingType.CLEAR, fill: "F3F4FA", color: "auto" },
        border: {
          left: { style: BorderStyle.SINGLE, size: 18, color: "6366F1", space: 9 },
        },
        indent: { left: 220, right: 220 },
        spacing: { before: 170, after: 230 },
      }));
      continue;
    }

    if (block.type === "bullet-list") {
      for (const item of block.items) {
        paragraphs.push(new Paragraph({
          children: inlineRuns(item),
          bullet: { level: 0 },
          spacing: { after: 100 },
        }));
      }
      continue;
    }

    if (block.type === "numbered-list") {
      block.items.forEach((item, index) => {
        paragraphs.push(new Paragraph({
          children: [
            new TextRun({ text: String(index + 1) + ". ", bold: true, color: "5B5BD6" }),
            ...inlineRuns(item),
          ],
          indent: { left: 360 },
          spacing: { after: 100 },
        }));
      });
      continue;
    }

    if (block.type === "callout") {
      paragraphs.push(new Paragraph({
        children: inlineRuns(block.text),
        shading: { type: ShadingType.CLEAR, fill: "F3F4F8", color: "auto" },
        border: {
          left: { style: BorderStyle.SINGLE, size: 18, color: "6366F1", space: 9 },
        },
        indent: { left: 220, right: 180 },
        spacing: { before: 150, after: 220 },
      }));
      continue;
    }

    if (block.type === "quote") {
      paragraphs.push(new Paragraph({
        children: inlineRuns(block.text),
        indent: { left: 540, right: 360 },
        spacing: { before: 120, after: 180 },
      }));
      continue;
    }

    paragraphs.push(new Paragraph({
      children: inlineRuns(block.text),
      alignment: AlignmentType.JUSTIFIED,
      indent: block.isReferences ? { left: 300 } : { firstLine: 360 },
      spacing: { after: 180, line: 360 },
    }));
  }

  return paragraphs;
}

export function buildManuscriptDocument(book: Book, isBookInsights = false): Document {
  const children: Paragraph[] = [
    new Paragraph({
      text: book.title || "Untitled Manuscript",
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { before: 1800, after: 360 },
    }),
  ];

  if (book.subtitle) {
    children.push(new Paragraph({
      children: [new TextRun({ text: book.subtitle, font: "Cambria", italics: true, size: 28, color: "555555" })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 360 },
    }));
  }

  children.push(
    new Paragraph({
      children: [new TextRun({ text: `By ${book.author || "Unknown Author"}`, font: "Cambria", bold: true, size: 26 })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 160 },
    }),
    new Paragraph({
      children: [new TextRun({ text: book.genre || "Manuscript", color: "666666", size: 22 })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 720 },
    }),
  );

  if (book.bookPromise) {
    children.push(new Paragraph({
      children: [new TextRun({ text: "BOOK PROMISE", bold: true, size: 20, color: "334155" })],
      alignment: AlignmentType.CENTER,
      spacing: { before: 240, after: 100 },
    }));
    children.push(new Paragraph({ text: book.bookPromise, alignment: AlignmentType.CENTER, spacing: { after: 240 } }));
  }

  if (book.centralQuestion) {
    children.push(new Paragraph({
      children: [new TextRun({ text: "CENTRAL QUESTION", bold: true, size: 20, color: "334155" })],
      alignment: AlignmentType.CENTER,
      spacing: { before: 180, after: 100 },
    }));
    children.push(new Paragraph({ text: book.centralQuestion, alignment: AlignmentType.CENTER, spacing: { after: 360 } }));
  }

  if (book.tableOfContents.length > 0) {
    children.push(new Paragraph({
      text: "Contents",
      heading: HeadingLevel.HEADING_1,
      pageBreakBefore: true,
      spacing: { after: 240 },
    }));
    book.tableOfContents.forEach((title, index) => {
      children.push(new Paragraph({
        text: `${index + 1}. ${title}`,
        spacing: { after: 100 },
      }));
    });
  }

  book.chapters.forEach((chapter, index) => {
    const chapterTitle = isBookInsights
      ? chapter.title
      : `Chapter ${index + 1}: ${chapter.title}`;
    children.push(new Paragraph({
      text: chapterTitle,
      heading: HeadingLevel.HEADING_1,
      pageBreakBefore: true,
      spacing: { after: 300 },
    }));
    children.push(...chapterParagraphs(chapter));
  });

  children.push(new Paragraph({
    children: [new TextRun({ text: "Generated by AetherScribe AI", italics: true, size: 18, color: "888888" })],
    alignment: AlignmentType.CENTER,
    spacing: { before: 600 },
  }));

  return new Document({
    creator: "AetherScribe",
    title: book.title || "AetherScribe Manuscript",
    subject: "Editable manuscript exported from AetherScribe",
    description: "AetherScribe Word document export",
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838 },
          margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
        },
      },
      children,
    }],
  });
}

export async function createManuscriptDocx(book: Book, isBookInsights = false): Promise<{ blob: Blob; fileName: string }> {
  const document = buildManuscriptDocument(book, isBookInsights);
  const blob = await Packer.toBlob(document);
  return {
    blob,
    fileName: `${safeFileBaseName(book.title)}_Editable_Manuscript.docx`,
  };
}
