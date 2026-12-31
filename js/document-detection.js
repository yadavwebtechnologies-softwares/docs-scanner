import { createCanvas } from './utils.js';

let cvReady = false;
let cvLoadingPromise = null;

export function loadOpenCV() {
  if (cvReady && window.cv) return Promise.resolve(window.cv);
  if (cvLoadingPromise) return cvLoadingPromise;

  cvLoadingPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://docs.opencv.org/4.10.0/opencv.js';
    script.async = true;
    script.onload = () => {
      const onReady = () => {
        if (cvReady) return;
        cvReady = true;
        resolve(window.cv);
      };
      if (window.cv && typeof window.cv.Mat === 'function') {
        onReady();
        return;
      }
      if (window.cv) {
        const prev = window.cv.onRuntimeInitialized;
        window.cv.onRuntimeInitialized = () => {
          if (typeof prev === 'function') { try { prev(); } catch {} }
          onReady();
        };
      }
      let attempts = 0;
      const poll = () => {
        if (cvReady) return;
        if (window.cv && typeof window.cv.Mat === 'function') { onReady(); return; }
        if (++attempts > 300) { reject(new Error('OpenCV init timeout')); return; }
        setTimeout(poll, 50);
      };
      poll();
    };
    script.onerror = () => reject(new Error('Failed to load OpenCV.js'));
    document.head.appendChild(script);
  });

  return cvLoadingPromise;
}

export function isOpenCVLoaded() {
  return cvReady;
}

export async function detectDocumentA4(sourceCanvas) {
  const cv = await loadOpenCV();

  const maxDim = 1200;
  const scale = Math.min(1, maxDim / Math.max(sourceCanvas.width, sourceCanvas.height));
  const workCanvas = createCanvas(
    Math.round(sourceCanvas.width * scale),
    Math.round(sourceCanvas.height * scale),
  );
  workCanvas.getContext('2d').drawImage(sourceCanvas, 0, 0, workCanvas.width, workCanvas.height);

  const imgData = workCanvas.getContext('2d').getImageData(0, 0, workCanvas.width, workCanvas.height);
  const src = cv.matFromImageData(imgData);
  const gray = new cv.Mat();
  const blurred = new cv.Mat();
  const edges = new cv.Mat();
  const dilated = new cv.Mat();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();

  let bestQuad = null;
  let bestScore = 0;

  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.Canny(blurred, edges, 50, 150);

    const kernel = cv.Mat.ones(3, 3, cv.CV_8U);
    cv.dilate(edges, dilated, kernel);
    kernel.delete();

    cv.findContours(dilated, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    const imgArea = workCanvas.width * workCanvas.height;
    const minArea = imgArea * 0.15;
    const maxArea = imgArea * 0.99;

    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i);
      const area = cv.contourArea(contour);
      if (area < minArea || area > maxArea) { contour.delete(); continue; }

      const peri = cv.arcLength(contour, true);
      const approx = new cv.Mat();
      cv.approxPolyDP(contour, approx, 0.02 * peri, true);

      if (approx.rows === 4 && cv.isContourConvex(approx)) {
        const pts = [];
        for (let j = 0; j < 4; j++) {
          pts.push({ x: approx.data32S[j * 2], y: approx.data32S[j * 2 + 1] });
        }
        const quad = orderQuad(pts);
        const score = scoreQuad(quad, workCanvas.width, workCanvas.height);
        if (score > bestScore) { bestScore = score; bestQuad = quad; }
      }
      approx.delete();
      contour.delete();
    }
  } finally {
    src.delete(); gray.delete(); blurred.delete(); edges.delete();
    dilated.delete(); contours.delete(); hierarchy.delete();
  }

  if (!bestQuad) {
    throw new Error('Could not detect document edges. Try better lighting or a clearer photo.');
  }

  const inv = 1 / scale;
  return {
    corners: bestQuad.map((p) => ({ x: p.x * inv, y: p.y * inv })),
    confidence: bestScore,
  };
}

function orderQuad(points) {
  const sorted = [...points].sort((a, b) => a.y - b.y);
  const top = sorted.slice(0, 2).sort((a, b) => a.x - b.x);
  const bottom = sorted.slice(2, 4).sort((a, b) => a.x - b.x);
  return [top[0], top[1], bottom[1], bottom[0]];
}

function scoreQuad(quad, imgW, imgH) {
  const [tl, tr, br, bl] = quad;
  const w = (dist(tl, tr) + dist(bl, br)) / 2;
  const h = (dist(tl, bl) + dist(tr, br)) / 2;
  const ratio = Math.min(w, h) / Math.max(w, h);
  const ratioScore = 1 - Math.abs(ratio - 0.7071);
  const areaRatio = quadArea(quad) / (imgW * imgH);
  const areaScore = Math.min(areaRatio, 1);
  return ratioScore * 0.6 + areaScore * 0.4;
}

function dist(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }

function quadArea([a, b, c, d]) {
  return Math.abs(
    (a.x * b.y - b.x * a.y) +
    (b.x * c.y - c.x * b.y) +
    (c.x * d.y - d.x * c.y) +
    (d.x * a.y - a.x * d.y),
  ) / 2;
}

export async function warpToA4(sourceCanvas, corners) {
  const cv = await loadOpenCV();
  const [tl, tr, br, bl] = corners;

  const wTop = dist(tl, tr);
  const wBot = dist(bl, br);
  const hLeft = dist(tl, bl);
  const hRight = dist(tr, br);
  const avgW = (wTop + wBot) / 2;
  const avgH = (hLeft + hRight) / 2;

  const A4_RATIO = 210 / 297;
  let outW, outH;
  if (avgW >= avgH) {
    outW = avgW;
    outH = avgW / (1 / A4_RATIO);
  } else {
    outH = avgH;
    outW = avgH * A4_RATIO;
  }
  outW = Math.max(1, Math.round(outW));
  outH = Math.max(1, Math.round(outH));

  const imgData = sourceCanvas.getContext('2d').getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
  const src = cv.matFromImageData(imgData);
  const dst = new cv.Mat();
  const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, [tl.x, tl.y, tr.x, tr.y, br.x, br.y, bl.x, bl.y]);
  const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, outW, 0, outW, outH, 0, outH]);

  const M = cv.getPerspectiveTransform(srcPts, dstPts);
  cv.warpPerspective(src, dst, M, new cv.Size(outW, outH));

  const out = createCanvas(outW, outH);
  cv.imshow(out, dst);

  src.delete(); dst.delete(); srcPts.delete(); dstPts.delete(); M.delete();
  return out;
}
