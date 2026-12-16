import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import type { Book, Chapter } from "../types";

function safeFileBaseName(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 100) || "AetherScribe_Manuscript";
}

function inlineRuns(value: string): TextRun[] {
  const tokens = value.split(/(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*)/g).filter(Boolean);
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
  const blocks = chapter.content
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);

  const paragraphs: Paragraph[] = [];
  let inReferences = false;

  for (const block of blocks) {
    const heading = block.match(/^#{1,3}\s+(.+)$/);
    const plainHeading = /^(references|bibliography|sources|further reading|তথ্যসূত্র|গ্রন্থপঞ্জি|সূত্রতালিকা|আরও পড়ুন)[:：]?$/i.test(block);
    if (heading || plainHeading) {
      const title = heading ? heading[1] : block;
      inReferences = /^(references|bibliography|sources|further reading|তথ্যসূত্র|গ্রন্থপঞ্জি|সূত্রতালিকা|আরও পড়ুন)/i.test(title);
      const level = heading?.[0].match(/^#+/)?.[0].length ?? 2;
      paragraphs.push(new Paragraph({
        children: inlineRuns(title.replace(/^\*\*|\*\*$/g, "")),
        heading: level <= 1 ? HeadingLevel.HEADING_2 : level === 2 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_4,
        spacing: { before: 260, after: 120 },
      }));
      continue;
    }

    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    const isBullets = lines.length > 0 && lines.every((line) => /^[-*•]\s+/.test(line));
    const isNumbered = lines.length > 0 && lines.every((line) => /^\d+[.)]\s+/.test(line));

    if (isBullets) {
      for (const line of lines) {
        paragraphs.push(new Paragraph({
          children: inlineRuns(line.replace(/^[-*•]\s+/, "")),
          bullet: { level: 0 },
          spacing: { after: 90 },
        }));
      }
      continue;
    }

    if (isNumbered) {
      for (const line of lines) {
        paragraphs.push(new Paragraph({
          children: inlineRuns(line),
          indent: { left: 360 },
          spacing: { after: 90 },
        }));
      }
      continue;
    }

    if (block.startsWith(">")) {
      paragraphs.push(new Paragraph({
        children: inlineRuns(block.replace(/^>\s?/, "")),
        indent: { left: 540, right: 360 },
        spacing: { before: 120, after: 180 },
      }));
      continue;
    }

    paragraphs.push(new Paragraph({
      children: inlineRuns(lines.join(" ")),
      alignment: AlignmentType.JUSTIFIED,
      indent: inReferences ? { left: 300 } : { firstLine: 360 },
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

export async function createManuscriptDocx(book: Book, isBookInsights = false): Promise<{ blob: Blob; fileName: string }> {
  const document = buildManuscriptDocument(book, isBookInsights);
  const blob = await Packer.toBlob(document);
  return {
    blob,
    fileName: `${safeFileBaseName(book.title)}_Manuscript.docx`,
  };
}
