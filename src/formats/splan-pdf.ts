import { PDFDocument } from "pdf-lib";
import { renderSplanSheet, type SplanPage } from "./splan";

const pointsPerUnit = 72 / 254; // sPlan uses tenths of a millimetre.
const printPixelsPerUnit = 300 / 254;
const maxPrintDimension = 6000;

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("The browser could not encode this sheet."));
    }, "image/png");
  });
}

export async function generateSplanPdf(
  pages: readonly SplanPage[],
  title: string,
  signal: AbortSignal,
  onProgress: (completed: number) => void,
): Promise<Blob> {
  if (!pages.length) throw new Error("Select at least one sheet to export.");
  signal.throwIfAborted();
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator("Native CAD Viewer");
  for (const [index, page] of pages.entries()) {
    const sheet = page.sheet;
    const width = sheet.width * pointsPerUnit;
    const height = sheet.height * pointsPerUnit;
    const rendered = await renderSplanSheet(sheet, maxPrintDimension, signal, printPixelsPerUnit);
    try {
      const png = await canvasToPng(rendered.canvas);
      signal.throwIfAborted();
      const image = await pdf.embedPng(await png.arrayBuffer());
      const fit = Math.min(width / rendered.width, height / rendered.height);
      const imageWidth = rendered.width * fit;
      const imageHeight = rendered.height * fit;
      pdf.addPage([width, height]).drawImage(image, {
        x: (width - imageWidth) / 2,
        y: (height - imageHeight) / 2,
        width: imageWidth,
        height: imageHeight,
      });
      await image.embed();
    } finally {
      rendered.canvas.width = rendered.canvas.height = 0;
    }
    signal.throwIfAborted();
    onProgress(index + 1);
  }
  const bytes = await pdf.save();
  signal.throwIfAborted();
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}
