import { $, $$, showScreen, formatBytes, uid, loadImage } from './utils.js';
import { startCamera, stopCamera, captureFrame } from './camera.js';
import { processColor, processBlackWhite } from './image-processing.js';
import { AnnotationLayer } from './annotation.js';
import { buildA4Pdf, downloadBlob } from './pdf-export.js';

const state = {
  scanMode: 'color',
  pages: [],
  activePageId: null,
  annotationLayer: null,
  pdfBlob: null,
};

/* ---------- Mode selector ---------- */
$$('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.mode-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.scanMode = btn.dataset.mode;
  });
});

/* ---------- Camera ---------- */
$('#btn-start-camera').addEventListener('click', async () => {
  try {
    showScreen('camera-screen');
    await startCamera($('#camera-video'));
  } catch (e) {
    alert(`Camera error: ${e.message}\n\nYou can use Upload Document instead.`);
    showScreen('start-screen');
  }
});

$('#btn-cancel-camera').addEventListener('click', () => {
  stopCamera();
  showScreen('start-screen');
});

$('#btn-capture').addEventListener('click', async () => {
  try {
    const frame = captureFrame($('#camera-video'));
    stopCamera();
    await processSource(frame);
  } catch (e) {
    alert(`Capture failed: ${e.message}`);
  }
});

$('#btn-flip-camera').addEventListener('click', async () => {
  stopCamera();
  try {
    await startCamera($('#camera-video'), { facingMode: 'user' });
  } catch (e) {
    alert(`Camera flip failed: ${e.message}`);
  }
});

/* ---------- Upload ---------- */
$('#file-upload').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  for (const file of files) {
    try {
      const url = URL.createObjectURL(file);
      const img = await loadImage(url);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d').drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      await processSource(canvas);
    } catch (err) {
      console.error('Upload failed:', file.name, err);
      alert(`Could not load ${file.name}: ${err.message}`);
    }
  }
  e.target.value = '';
});

/* ---------- Processing pipeline (no edge detection) ---------- */
async function processSource(sourceCanvas) {
  showScreen('processing-screen');
  $('#processing-message').textContent =
    state.scanMode === 'color' ? 'Enhancing color...' : 'Converting to black & white...';

  // Yield to let the spinner paint before heavy work starts
  await new Promise((r) => setTimeout(r, 30));

  try {
    const processed = state.scanMode === 'color'
      ? processColor(sourceCanvas)
      : processBlackWhite(sourceCanvas);
    addPage(processed);
    showScreen('pages-screen');
    renderPagesUI();
  } catch (e) {
    console.error('Processing failed:', e);
    alert(`Processing failed:\n${e.message}`);
    showScreen('start-screen');
  }
}

/* ---------- Page list ---------- */
function addPage(masterCanvas) {
  const id = uid();
  state.pages.push({ id, masterCanvas, strokes: [], annotationLayer: null });
  state.activePageId = id;
}

function renderPagesUI() {
  if (!state.pages.length) { showScreen('start-screen'); return; }

  const active = state.pages.find((p) => p.id === state.activePageId) || state.pages[0];
  state.activePageId = active.id;

  const preview = $('#preview-canvas');
  preview.width = active.masterCanvas.width;
  preview.height = active.masterCanvas.height;
  preview.getContext('2d').drawImage(active.masterCanvas, 0, 0);

  const annCanvas = $('#annotation-canvas');
  annCanvas.width = active.masterCanvas.width;
  annCanvas.height = active.masterCanvas.height;

  if (!active.annotationLayer) {
    active.annotationLayer = new AnnotationLayer(annCanvas, active.masterCanvas);
    active.annotationLayer.setStrokes(active.strokes);
    active.annotationLayer.setTextCallback(handleTextAnnotation);
  }

  active.annotationLayer.canvas = annCanvas;
  active.annotationLayer.ctx = annCanvas.getContext('2d');
  active.annotationLayer.setTool(getActiveTool());
  active.annotationLayer.setColor($('#annotation-color').value);
  active.annotationLayer.redraw();
  state.annotationLayer = active.annotationLayer;

  renderThumbnails();
}

function renderThumbnails() {
  const container = $('#page-thumbnails');
  container.innerHTML = '';
  state.pages.forEach((page) => {
    const thumb = document.createElement('div');
    thumb.className = 'thumbnail' + (page.id === state.activePageId ? ' active' : '');

    const img = document.createElement('img');
    img.alt = 'Page';
    img.src = page.masterCanvas.toDataURL('image/jpeg', 0.5);
    thumb.appendChild(img);

    if (state.pages.length > 1) {
      const rm = document.createElement('button');
      rm.className = 'thumbnail-remove';
      rm.textContent = '×';
      rm.title = 'Remove page';
      rm.onclick = (e) => { e.stopPropagation(); removePage(page.id); };
      thumb.appendChild(rm);
    }

    thumb.onclick = () => { state.activePageId = page.id; renderPagesUI(); };
    container.appendChild(thumb);
  });
}

function removePage(id) {
  const idx = state.pages.findIndex((p) => p.id === id);
  if (idx < 0) return;
  state.pages.splice(idx, 1);
  if (state.activePageId === id) state.activePageId = state.pages[0]?.id || null;
  renderPagesUI();
}

/* ---------- Annotation controls ---------- */
function getActiveTool() {
  return $('.tool-btn.active')?.dataset.tool || 'pen';
}

$$('.tool-btn[data-tool]').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.tool-btn[data-tool]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    if (state.annotationLayer) state.annotationLayer.setTool(btn.dataset.tool);
  });
});

$('#annotation-color').addEventListener('input', (e) => {
  if (state.annotationLayer) state.annotationLayer.setColor(e.target.value);
});

$('#btn-undo-annotation').addEventListener('click', () => {
  if (state.annotationLayer) state.annotationLayer.undo();
});

$('#btn-clear-annotation').addEventListener('click', () => {
  if (state.annotationLayer) state.annotationLayer.clear();
});

/* ---------- Text modal ---------- */
let pendingTextPos = null;

function handleTextAnnotation({ x, y }) {
  pendingTextPos = { x, y };
  $('#text-input').value = '';
  $('#text-modal').hidden = false;
  $('#text-input').focus();
}

$('#btn-text-ok').addEventListener('click', () => {
  const text = $('#text-input').value;
  if (text.trim() && state.annotationLayer && pendingTextPos) {
    state.annotationLayer.addText(text, pendingTextPos.x, pendingTextPos.y);
  }
  $('#text-modal').hidden = true;
  pendingTextPos = null;
});

$('#btn-text-cancel').addEventListener('click', () => {
  $('#text-modal').hidden = true;
  pendingTextPos = null;
});

$('#text-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#btn-text-ok').click();
  if (e.key === 'Escape') $('#btn-text-cancel').click();
});

/* ---------- Navigation ---------- */
$('#btn-add-page').addEventListener('click', () => {
  showScreen('start-screen');
});

/* ---------- PDF export ---------- */
$('#btn-export-pdf').addEventListener('click', async () => {
  showScreen('processing-screen');
  $('#processing-message').textContent = 'Generating PDF...';

  try {
    const canvases = state.pages.map((p) => {
      if (p.annotationLayer && p.strokes.length) return p.annotationLayer.composite();
      return p.masterCanvas;
    });
    const { blob, byteSize } = await buildA4Pdf(canvases, ({ current, total }) => {
      $('#processing-message').textContent = `Building page ${current} of ${total}...`;
    });
    state.pdfBlob = blob;
    $('#export-page-count').textContent = String(state.pages.length);
    $('#export-pdf-size').textContent = formatBytes(byteSize);
    showScreen('export-screen');
  } catch (e) {
    console.error('PDF export failed:', e);
    alert(`PDF export failed:\n${e.message}`);
    showScreen('pages-screen');
  }
});

$('#btn-download-pdf').addEventListener('click', () => {
  if (!state.pdfBlob) return;
  downloadBlob(state.pdfBlob, `scan-${new Date().toISOString().slice(0, 10)}.pdf`);
});

$('#btn-new-session').addEventListener('click', () => {
  if (!confirm('Start a new session? All scanned pages will be discarded.')) return;
  state.pages = [];
  state.activePageId = null;
  state.annotationLayer = null;
  state.pdfBlob = null;
  stopCamera();
  showScreen('start-screen');
});

/* ---------- Keyboard shortcuts ---------- */
document.addEventListener('keydown', (e) => {
  if ($('#pages-screen').classList.contains('active')) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
      e.preventDefault();
      $('#btn-undo-annotation').click();
    }
  }
});
