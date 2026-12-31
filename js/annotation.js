export class AnnotationLayer {
  constructor(canvas, pageCanvas) {
    this.canvas = canvas;
    this.pageCanvas = pageCanvas;
    this.ctx = canvas.getContext('2d');
    this.strokes = [];
    this.currentStroke = null;
    this.tool = 'pen';
    this.color = '#e11d48';
    this.textCallback = null;
    this._attach();
  }

  setTool(tool) { this.tool = tool; }
  setColor(color) { this.color = color; }
  setTextCallback(cb) { this.textCallback = cb; }

  clear() { this.strokes.length = 0; this.redraw(); }
  undo() { if (this.strokes.length) { this.strokes.pop(); this.redraw(); } }
  getStrokes() { return this.strokes; }
  setStrokes(strokes) { this.strokes = strokes; this.redraw(); }

  _attach() {
    const onDown = (e) => {
      e.preventDefault();
      try { this.canvas.setPointerCapture(e.pointerId); } catch {}
      const p = this._pos(e);
      if (this.tool === 'text') {
        if (this.textCallback) this.textCallback(p);
        return;
      }
      this.currentStroke = { tool: this.tool, color: this.color, points: [p] };
      this.redraw();
    };
    const onMove = (e) => {
      if (!this.currentStroke) return;
      e.preventDefault();
      this.currentStroke.points.push(this._pos(e));
      this.redraw();
    };
    const onUp = (e) => {
      if (!this.currentStroke) return;
      e.preventDefault();
      this.strokes.push(this.currentStroke);
      this.currentStroke = null;
      this.redraw();
    };
    this.canvas.addEventListener('pointerdown', onDown);
    this.canvas.addEventListener('pointermove', onMove);
    this.canvas.addEventListener('pointerup', onUp);
    this.canvas.addEventListener('pointercancel', onUp);
  }

  _pos(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    };
  }

  addText(text, x, y) {
    if (!text.trim()) return;
    this.strokes.push({ tool: 'text', text: text.trim(), color: this.color, points: [{ x, y }] });
    this.redraw();
  }

  redraw() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const w = this.canvas.width, h = this.canvas.height;
    for (const s of this.strokes) this._drawStroke(s, this.ctx, w, h);
    if (this.currentStroke) this._drawStroke(this.currentStroke, this.ctx, w, h);
  }

  _drawStroke(stroke, ctx, w, h) {
    if (stroke.tool === 'text') {
      const p = stroke.points[0];
      ctx.save();
      ctx.fillStyle = stroke.color;
      ctx.font = `bold ${Math.round(w * 0.035)}px system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillText(stroke.text, p.x * w, p.y * h);
      ctx.restore();
      return;
    }
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke.color;
    if (stroke.tool === 'pen') {
      ctx.lineWidth = Math.max(1, w * 0.004);
      ctx.globalAlpha = 1;
    } else {
      ctx.lineWidth = Math.max(2, w * 0.015);
      ctx.globalAlpha = 0.35;
    }
    const pts = stroke.points;
    ctx.beginPath();
    if (pts.length === 1) {
      ctx.arc(pts[0].x * w, pts[0].y * h, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fillStyle = stroke.color;
      ctx.fill();
    } else {
      ctx.moveTo(pts[0].x * w, pts[0].y * h);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x * w, pts[i].y * h);
      ctx.stroke();
    }
    ctx.restore();
  }

  composite() {
    const w = this.pageCanvas.width, h = this.pageCanvas.height;
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const octx = out.getContext('2d');
    octx.drawImage(this.pageCanvas, 0, 0);
    for (const s of this.strokes) this._drawStroke(s, octx, w, h);
    return out;
  }
}
