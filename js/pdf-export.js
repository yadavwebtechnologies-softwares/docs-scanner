import { canvasToBlob } from './utils.js';

export async function buildA4Pdf(pageCanvases, onProgress = () => {}) {
  const { PDFDocument } = window.PDFLib;
  const pdfDoc = await PDFDocument.create();

  for (let i = 0; i < pageCanvases.length; i++) {
    onProgress({ current: i + 1, total: pageCanvases.length });

    const canvas = pageCanvases[i];
    const pngBlob = await canvasToBlob(canvas, 'image/png');
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
    const pngImage = await pdfDoc.embedPng(pngBytes);

    const isLandscape = canvas.width > canvas.height;
    const a4W = isLandscape ? 841.89 : 595.28;
    const a4H = isLandscape ? 595.28 : 841.89;

    const page = pdfDoc.addPage([a4W, a4H]);
    const imgRatio = canvas.width / canvas.height;
    const pageRatio = a4W / a4H;
    let drawW, drawH;
    if (imgRatio > pageRatio) {
      drawW = a4W; drawH = a4W / imgRatio;
    } else {
      drawH = a4H; drawW = a4H * imgRatio;
    }
    page.drawImage(pngImage, {
      x: (a4W - drawW) / 2,
      y: (a4H - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  return { blob, byteSize: blob.size };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
