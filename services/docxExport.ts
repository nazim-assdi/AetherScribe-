import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  TextRun,
} from "docx";
import type { Book, Chapter } from "../types";
import { normalizeChapterInlineText, parseChapterContent } from "./chapterContent";
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

function safeFileBaseName(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 100) || "AetherScribe_Manuscript";
}

function inlineRuns(value: string): TextRun[] {
  const normalized = normalizeChapterInlineText(value);
  const tokens = normalized.split(/(\\*\\*[^*]+\\*\\*|__[^_]+__|\\*[^*\\n]+\\*)/g).filter(Boolean);
  return tokens.map((token) => {
    if ((token.startsWith("**") && token.endsWith("**")) ||
        (token.startsWith("__") && token.endsWith("__"))) {
      return new TextRun({ text: token.slice(2, -2), bold: true });
    }
    if (token.startsWith("*") && token.endsWith("*")) {
      return new TextRun({ text: token.slice(1, -1), italics: true });
    }
    return new TextRun({ text: token });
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
          new TextRun({ text: "✦", bold: true, color: "5B5BD6", size: 28 }),
          new TextRun({ text: "  " + block.text, bold: true, color: "25253A", size: block.level <= 2 ? 30 : 26 }),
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
          new TextRun({ text: "ƒx", bold: true, color: "5B5BD6", size: 22 }),
          new TextRun({ text: "   " + block.text, bold: true, color: "27272A", size: 25 }),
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
      children: [new TextRun({ text: book.subtitle, italics: true, size: 28, color: "555555" })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 360 },
    }));
  }

  children.push(
    new Paragraph({
      children: [new TextRun({ text: `By ${book.author || "Unknown Author"}`, bold: true, size: 26 })],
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

/**
 * Creates a page-faithful Word file by placing each rendered PDF page as a
 * full-page image. The visible pages therefore match the source PDF instead
 * of being reflowed by Word's independent layout engine.
 */
export async function createManuscriptDocxFromPdf(
  pdfBytes: Uint8Array,
  book: Book
): Promise<{ blob: Blob; fileName: string }> {
  if (!(pdfBytes instanceof Uint8Array) || pdfBytes.length < 100) {
    throw new Error("The source PDF is empty or invalid.");
  }

  GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const loadingTask = getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: true,
  });
  const pdf = await loadingTask.promise;

  try {
    if (pdf.numPages < 1 || pdf.numPages > 500) {
      throw new Error("The PDF page count is outside the supported Word export range.");
    }

    const pageParagraphs: Paragraph[] = [];
    const imageWidth = 793.7; // A4 width in CSS pixels at 96 DPI.
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);

      const context = canvas.getContext("2d", { alpha: false });
      if (!context) {
        throw new Error("The page renderer could not allocate a canvas.");
      }
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvas,
        viewport,
        background: "#ffffff",
      }).promise;

      const imageBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("A Word page image could not be created."));
        }, "image/png");
      });
      const imageBytes = new Uint8Array(await imageBlob.arrayBuffer());
      const imageHeight = imageWidth * (viewport.height / viewport.width);

      pageParagraphs.push(new Paragraph({
        children: [
          new ImageRun({
            type: "png",
            data: imageBytes,
            transformation: { width: imageWidth, height: imageHeight },
          }),
        ],
        pageBreakBefore: pageNumber > 1,
        alignment: AlignmentType.CENTER,
        indent: { left: 0, right: 0 },
        spacing: { before: 0, after: 0, line: 240 },
      }));

      page.cleanup();
      canvas.width = 0;
      canvas.height = 0;
    }

    const wordDocument = new Document({
      creator: "AetherScribe",
      title: book.title || "AetherScribe Manuscript",
      subject: "Page-identical Word copy of the AetherScribe PDF export",
      description: "Each Word page is rendered from the matching AetherScribe PDF page.",
      sections: [{
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
        children: pageParagraphs,
      }],
    });

    const blob = await Packer.toBlob(wordDocument);
    return {
      blob,
      fileName: `${safeFileBaseName(book.title)}_Manuscript_Exact_Layout.docx`,
    };
  } finally {
    await loadingTask.destroy();
  }
}

export async function createManuscriptDocx(book: Book, isBookInsights = false): Promise<{ blob: Blob; fileName: string }> {
  const document = buildManuscriptDocument(book, isBookInsights);
  const blob = await Packer.toBlob(document);
  return {
    blob,
    fileName: `${safeFileBaseName(book.title)}_Manuscript.docx`,
  };
}
