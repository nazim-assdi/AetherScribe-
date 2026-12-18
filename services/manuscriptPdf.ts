/**
 * Single canonical HTML-to-PDF renderer shared by PDF and exact-layout DOCX.
 * DOCX pages are rasterized from this PDF so Word's font and pagination engines
 * cannot reflow or otherwise change the exported manuscript.
 */
export async function createManuscriptPdfBlob(source: HTMLElement): Promise<Blob> {
  if (!source) throw new Error("The manuscript preview is not available.");
  if (document.fonts?.ready) await document.fonts.ready;

  const html2pdfModule = await import("html2pdf.js");
  const html2pdf = html2pdfModule.default;
  if (typeof html2pdf !== "function") {
    throw new Error("The PDF engine could not be loaded. Refresh AetherScribe and try again.");
  }

  const clone = source.cloneNode(true) as HTMLElement;
  clone.classList.remove("reader-theme-night", "reader-theme-sepia");
  clone.classList.add("reader-theme-paper", "aetherscribe-pdf-render");
  Object.assign(clone.style, {
    width: "612px", maxWidth: "612px", padding: "0", margin: "0",
    minHeight: "0", border: "0", borderRadius: "0", boxShadow: "none",
    background: "#ffffff", color: "#18181b",
  });
  clone.querySelectorAll(".no-print").forEach((element) => element.remove());

  const style = document.createElement("style");
  style.setAttribute("data-aetherscribe-canonical-export", "true");
  style.textContent = [
    ".aetherscribe-pdf-render{width:612px!important;max-width:612px!important;background:#fff!important;color:#18181b!important;overflow:visible!important}",
    ".aetherscribe-pdf-render .book-title-page{min-height:870px!important;display:flex!important;flex-direction:column!important;justify-content:center!important;padding:40px 0!important;margin:0!important;border:0!important}",
    ".aetherscribe-pdf-render .book-title-page h1{font-size:46px!important;line-height:1.12!important;overflow-wrap:anywhere}",
    ".aetherscribe-pdf-render .book-opening-note{min-height:0!important;padding:70px 0!important;margin:0!important}",
    ".aetherscribe-pdf-render .book-toc{padding:35px 0!important;margin:0!important}",
    ".aetherscribe-pdf-render .chapter-page{padding-top:28px!important;margin:0!important}",
    ".aetherscribe-pdf-render .chapter-title-container{margin-bottom:28px!important;break-after:avoid!important;page-break-after:avoid!important}",
    ".aetherscribe-pdf-render .chapter-title-container h2{font-size:34px!important;line-height:1.2!important}",
    ".aetherscribe-pdf-render .chapter-body{color:#18181b!important;font-size:15px!important;line-height:1.75!important;text-align:justify!important}",
    ".aetherscribe-pdf-render .chapter-body p{color:#18181b!important;margin-bottom:.8em!important}",
    ".aetherscribe-pdf-render .chapter-section-heading{display:flex!important;align-items:center!important;gap:10px!important;border-bottom:1px solid #dce0ee!important;color:#25253a!important;break-after:avoid!important;page-break-after:avoid!important}",
    ".aetherscribe-pdf-render .chapter-heading-mark{display:inline-grid!important;place-items:center!important;width:25px!important;height:25px!important;flex:0 0 25px!important;color:#5b5bd6!important;background:#eef0ff!important;border-radius:8px!important}",
    ".aetherscribe-pdf-render .chapter-heading-mark svg{width:15px!important;height:15px!important}",
    ".aetherscribe-pdf-render .chapter-equation{display:flex!important;align-items:center!important;justify-content:center!important;gap:12px!important;max-width:100%!important;margin:.55cm auto .65cm!important;padding:.35cm .45cm!important;border:.6pt solid #dfe2ef!important;border-left:3pt solid #6366f1!important;border-radius:8pt!important;background:#f3f4fa!important;color:#18181b!important;text-align:center!important;break-inside:avoid!important;page-break-inside:avoid!important}",
    ".aetherscribe-pdf-render .chapter-equation-symbol{display:inline-grid!important;place-items:center!important;width:30px!important;height:30px!important;flex:0 0 30px!important;border-radius:8px!important;background:#e8eaff!important;color:#4f46e5!important}",
    ".aetherscribe-pdf-render .chapter-equation-text{color:#18181b!important;font-size:15px!important;line-height:1.65!important;overflow-wrap:anywhere!important}",
    ".aetherscribe-pdf-render .page-break{break-before:page!important;page-break-before:always!important}",
    ".aetherscribe-pdf-render blockquote,.aetherscribe-pdf-render img{break-inside:avoid!important;page-break-inside:avoid!important}",
  ].join("\n");

  const wrapper = document.createElement("div");
  wrapper.style.cssText =
    "position:fixed;left:-12000px;top:0;width:612px;z-index:-1;pointer-events:none;background:#fff;overflow:visible;";
  wrapper.appendChild(clone);
  document.head.appendChild(style);
  document.body.appendChild(wrapper);

  try {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
    const pdfBlob = await html2pdf()
      .set({
        filename: "AetherScribe-Manuscript.pdf",
        margin: [22, 24, 22, 24],
        image: { type: "jpeg", quality: 0.98 },
        html2canvas: {
          scale: 1.5,
          useCORS: true,
          backgroundColor: "#ffffff",
          windowWidth: 612,
          scrollX: 0,
          scrollY: 0,
          logging: false,
        },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
      })
      .from(clone)
      .outputPdf("blob");

    if (!(pdfBlob instanceof Blob) || pdfBlob.size < 100) {
      throw new Error("A valid PDF could not be created from the manuscript.");
    }
    return pdfBlob;
  } finally {
    style.remove();
    wrapper.remove();
  }
}
