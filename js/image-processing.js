import { createCanvas } from './utils.js';

export function processColor(sourceCanvas) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const out = createCanvas(w, h);
  const octx = out.getContext('2d');
  octx.drawImage(sourceCanvas, 0, 0);

  const bg = estimateBackground(sourceCanvas, Math.max(w, h) / 20);
  const imgData = octx.getImageData(0, 0, w, h);
  const data = imgData.data;

  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const orig = data[i + c];
      const bgVal = bg[i + c] || 255;
      let v = (orig / Math.max(bgVal, 1)) * 255;
      v = ((v - 128) * 1.15) + 128;
      data[i + c] = clamp(v);
    }
  }
  octx.putImageData(imgData, 0, 0);
  sharpen(octx, w, h, 0.5);
  return out;
}

export function processBlackWhite(sourceCanvas) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const src = sourceCanvas.getContext('2d').getImageData(0, 0, w, h).data;

  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < src.length; i += 4, j++) {
    gray[j] = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
  }

  const radius = Math.max(4, Math.round(Math.max(w, h) / 30));
  const smallW = Math.max(1, Math.round(w / radius));
  const smallH = Math.max(1, Math.round(h / radius));
  const small = createCanvas(smallW, smallH);
  small.getContext('2d').drawImage(sourceCanvas, 0, 0, smallW, smallH);
  const smallData = small.getContext('2d').getImageData(0, 0, smallW, smallH).data;

  const smallGray = new Float32Array(smallW * smallH);
  for (let i = 0, j = 0; i < smallData.length; i += 4, j++) {
    smallGray[j] = 0.299 * smallData[i] + 0.587 * smallData[i + 1] + 0.114 * smallData[i + 2];
  }

  const out = createCanvas(w, h);
  const octx = out.getContext('2d');
  const outData = octx.createImageData(w, h);
  const od = outData.data;
  const factor = 0.85;

  for (let y = 0; y < h; y++) {
    const syi = Math.min(smallH - 1, Math.floor(y / radius));
    for (let x = 0; x < w; x++) {
      const sxi = Math.min(smallW - 1, Math.floor(x / radius));
      const threshold = smallGray[syi * smallW + sxi] * factor;
      const v = gray[y * w + x] < threshold ? 0 : 255;
      const di = (y * w + x) * 4;
      od[di] = v; od[di + 1] = v; od[di + 2] = v; od[di + 3] = 255;
    }
  }
  octx.putImageData(outData, 0, 0);
  return out;
}

function estimateBackground(canvas, radius) {
  const w = canvas.width;
  const h = canvas.height;
  const smallW = Math.max(1, Math.round(w / radius));
  const smallH = Math.max(1, Math.round(h / radius));
  const small = createCanvas(smallW, smallH);
  small.getContext('2d').drawImage(canvas, 0, 0, smallW, smallH);
  const sd = small.getContext('2d').getImageData(0, 0, smallW, smallH).data;

  const bg = new Uint8ClampedArray(w * h * 4);
  const sx = smallW / w;
  const sy = smallH / h;
  for (let y = 0; y < h; y++) {
    const syi = Math.min(smallH - 1, Math.floor(y * sy));
    for (let x = 0; x < w; x++) {
      const sxi = Math.min(smallW - 1, Math.floor(x * sx));
      const si = (syi * smallW + sxi) * 4;
      const di = (y * w + x) * 4;
      bg[di] = sd[si]; bg[di + 1] = sd[si + 1]; bg[di + 2] = sd[si + 2]; bg[di + 3] = 255;
    }
  }
  return bg;
}

function sharpen(ctx, w, h, amount) {
  const imgData = ctx.getImageData(0, 0, w, h);
  const src = new Uint8ClampedArray(imgData.data);
  const data = imgData.data;
  const k = [0, -amount, 0, -amount, 1 + 4 * amount, -amount, 0, -amount, 0];

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let ky = 0; ky < 3; ky++) {
          for (let kx = 0; kx < 3; kx++) {
            const si = ((y + ky - 1) * w + (x + kx - 1)) * 4 + c;
            sum += src[si] * k[ky * 3 + kx];
          }
        }
        data[(y * w + x) * 4 + c] = clamp(sum);
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : Math.round(v); }
