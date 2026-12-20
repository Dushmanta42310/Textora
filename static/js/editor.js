/**
 * editor.js
 * Manages the Fabric.js canvas: image loading, zoom, layers, selection,
 * text editing, adjustments, history (undo/redo), and export.
 */
(function () {
  'use strict';

  const Editor = {
    canvas: null,
    backgroundImage: null,
    originalImageSrc: null,
    originalImageData: null, // {width,height}
    currentFileName: 'image',
    zoom: 1,
    minZoom: 0.1,
    maxZoom: 4,
    history: [],
    historyIndex: -1,
    historyLock: false,
    maxHistory: 60,
    activeTool: 'select',
    isComparing: false,
    imageLoaded: false,
    _replaceStart: null,
    _replaceRect: null,
    glyphAtlas: [],
    detectedWords: [],
    stampEdit: null,
    // base (unscaled) canvas dimensions matching the image
    baseWidth: 0,
    baseHeight: 0,
    // filter state
    adjustments: { brightness: 0, contrast: 0, saturation: 0, blur: 0 },

    init(canvasId) {
      this.canvas = new fabric.Canvas(canvasId, {
        preserveObjectStacking: true,
        selection: true,
        backgroundColor: '#ffffff'
      });

      this._bindCanvasEvents();
      this._bindKeyboard();
      this._bindStampEvents();
      this.setZoom(1);
    },

    /* ---------- Image loading ---------- */
    loadImageFromFile(file) {
      if (!file) return;
      const valid = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
      if (!valid.includes(file.type)) {
        AppUI.toast('Unsupported file type. Use JPG, PNG, or WEBP.', 'error');
        return;
      }
      const maxBytes = 20 * 1024 * 1024;
      if (file.size > maxBytes) {
        AppUI.toast('Image is too large (max 20 MB).', 'error');
        return;
      }
      AppUI.showLoading('Loading image...');
      const reader = new FileReader();
      reader.onerror = () => {
        AppUI.hideLoading();
        AppUI.toast('Could not read the file.', 'error');
      };
      reader.onload = (e) => {
        this.loadImageFromSrc(e.target.result, file.name);
      };
      reader.readAsDataURL(file);
    },

    loadImageFromSrc(src, fileName) {
      this.currentFileName = (fileName || 'image').replace(/\.[^.]+$/, '');
      fabric.Image.fromURL(src, (img) => {
        if (!img) {
          AppUI.hideLoading();
          AppUI.toast('Failed to load image.', 'error');
          return;
        }
        this._resetCanvas();

        const maxW = 1600;
        const maxH = 1600;
        let w = img.width;
        let h = img.height;
        const scale = Math.min(1, maxW / w, maxH / h);
        w = Math.round(w * scale);
        h = Math.round(h * scale);

        this.baseWidth = w;
        this.baseHeight = h;
        this.originalImageSrc = src;
        this.originalImageData = { width: w, height: h, naturalWidth: img.width, naturalHeight: img.height };
        this.imageLoaded = true;

        img.set({
          left: 0,
          top: 0,
          scaleX: w / img.width,
          scaleY: h / img.height,
          selectable: false,
          evented: false,
          hoverCursor: 'default',
          name: 'baseImage'
        });
        this.backgroundImage = img;
        this.canvas.setBackgroundImage(img, () => {
          this.canvas.setWidth(w);
          this.canvas.setHeight(h);
          this.canvas.renderAll();
          this._applyZoom();
          this.resetAdjustments(true);
          this.history = [];
          this.historyIndex = -1;
          this.pushHistory();
          AppUI.hideLoading();
          AppUI.onImageLoaded({ width: w, height: h, naturalWidth: img.width, naturalHeight: img.height, name: this.currentFileName });
          AppUI.toast('Image loaded. You can now edit text.', 'success');
        });
      }, { crossOrigin: 'anonymous' });
    },

    _resetCanvas() {
      this.stampEdit = null;
      const overlay = document.getElementById('stampEditOverlay');
      if (overlay) overlay.hidden = true;
      this.glyphAtlas = [];
      this.detectedWords = [];
      this.canvas.clear();
      this.canvas.setBackgroundImage(null, this.canvas.renderAll.bind(this.canvas));
      this.backgroundImage = null;
      this.adjustments = { brightness: 0, contrast: 0, saturation: 0, blur: 0 };
      this.isComparing = false;
    },

    /* ---------- Zoom ---------- */
    setZoom(z) {
      this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, z));
      this._applyZoom();
      if (this.stampEdit && this.stampEdit.dom && this.stampEdit.dom.overlay) {
        this.stampEdit.dom.overlay.style.transform = 'scale(' + this.zoom + ')';
      }
      AppUI.onZoomChanged(this.zoom);
    },
    zoomIn() { this.setZoom(this.zoom + 0.1); },
    zoomOut() { this.setZoom(this.zoom - 0.1); },
    zoomFit() {
      if (!this.imageLoaded) { this.setZoom(1); return; }
      const viewport = document.getElementById('canvasViewport');
      if (!viewport) return;
      const pad = 64;
      const availW = viewport.clientWidth - pad;
      const availH = viewport.clientHeight - pad;
      const z = Math.min(availW / this.baseWidth, availH / this.baseHeight, 1);
      this.setZoom(Math.max(this.minZoom, z));
    },
    _applyZoom() {
      const el = document.getElementById('canvasStage');
      if (!el) return;
      // Use CSS transform on the stage for crisp zoom without re-rendering fabric objects weirdly.
      // Also resize the stage wrapper so scrollbars behave.
      const w = this.baseWidth || 800;
      const h = this.baseHeight || 600;
      el.style.width = Math.round(w * this.zoom) + 'px';
      el.style.height = Math.round(h * this.zoom) + 'px';
      // Fabric's lower/upper canvas elements are sized to base dimensions; scale them via CSS.
      const upper = this.canvas.upperCanvasEl;
      const lower = this.canvas.lowerCanvasEl;
      const wrapper = this.canvas.wrapperEl;
      [upper, lower].forEach(c => {
        c.style.width = Math.round(w * this.zoom) + 'px';
        c.style.height = Math.round(h * this.zoom) + 'px';
      });
      wrapper.style.width = Math.round(w * this.zoom) + 'px';
      wrapper.style.height = Math.round(h * this.zoom) + 'px';
      const stampOverlay = document.getElementById('stampEditOverlay');
      if (stampOverlay) {
        stampOverlay.style.width = w + 'px';
        stampOverlay.style.height = h + 'px';
        stampOverlay.style.transform = 'scale(' + this.zoom + ')';
      }
    },
    /* ---------- Tool mode ---------- */
    setTool(tool) {
      this.activeTool = tool;
      if (!this.canvas) return;
      const isDraw = tool === 'remove-text';
      this.canvas.isDrawingMode = false; // remove uses a selection rect, not free draw (phase 6 will extend)
      this.canvas.selection = !isDraw;
      this.canvas.defaultCursor = tool === 'add-text' ? 'crosshair' : (tool === 'edit-text' ? 'crosshair' : 'default');
      this.canvas.forEachObject(obj => {
        const isHit = obj.name && String(obj.name).startsWith('ocr-hit-');
        obj.selectable = isHit ? true : (tool === 'select' || tool === 'edit-text');
        obj.evented = isHit ? true : (tool === 'select' || tool === 'edit-text');
      });
      this.canvas.discardActiveObject();
      this.canvas.requestRenderAll();
      AppUI.onToolChanged(tool);
    },

    /* ---------- Text creation ---------- */
    addText(options) {
      if (!this.imageLoaded) { AppUI.toast('Open an image first.', 'error'); return null; }
      const defaults = {
        left: (this.baseWidth || 400) / 2,
        top: (this.baseHeight || 300) / 2,
        originX: 'center',
        originY: 'center',
        fontFamily: 'DM Sans',
        fontSize: 36,
        fill: '#222222',
        fontWeight: 'normal',
        fontStyle: 'normal',
        underline: false,
        textAlign: 'left',
        editable: true,
        cursorColor: '#C88E9C',
        selectionColor: 'rgba(216, 174, 184, 0.25)',
        padding: 4,
        name: 'text-' + Date.now()
      };
      const t = new fabric.IText(options && options.text ? options.text : 'New text', Object.assign(defaults, options || {}));
      t.setControlsVisibility({ mt: false, mb: false }); // simpler scaling via corners
      this.canvas.add(t);
      this.canvas.setActiveObject(t);
      t.enterEditing();
      const end = String(t.text || '').length;
      t.setSelectionStart(end);
      t.setSelectionEnd(end);
      if (t.hiddenTextarea) t.hiddenTextarea.focus();
      this.canvas.requestRenderAll();
      this.pushHistory();
      AppUI.onSelectionChanged(t);
      AppUI.refreshDetectedList();
      return t;
    },

    /* ---------- Text from OCR box ---------- */
    addDetectedText(item) {
      return this.createDetectedTexts([item]);
    },

    createDetectedTexts(items, options) {
      if (!this.imageLoaded || !items || !items.length) return;
      this.clearDetectedTexts();
      this.clearDetectedHits();
      const silent = !!(options && options.silent);
      this.detectedWords = items.slice();
      this._buildGlyphAtlas(items);
      let count = 0;

      items.forEach((item, idx) => {
        const text = String(item.text || '').trim();
        if (!text) return;
        const left = Math.max(0, Number(item.left || 0));
        const top = Math.max(0, Number(item.top || 0));
        const width = Math.max(6, Number(item.width || 30));
        const height = Math.max(6, Number(item.height || 20));
        const hit = new fabric.Rect({
          left: left - 1,
          top: top - 1,
          width: width + 2,
          height: height + 2,
          fill: 'rgba(216, 174, 184, 0.14)',
          stroke: '#C88E9C',
          strokeWidth: 1,
          selectable: true,
          evented: true,
          lockMovementX: true,
          lockMovementY: true,
          hasControls: false,
          hasBorders: false,
          hoverCursor: 'text',
          name: 'ocr-hit-' + Date.now() + '-' + idx,
          ocrHit: true,
          excludeFromExport: true,
          ocrWord: { text, left, top, width, height, confidence: item.confidence || null },
          ocrWordData: item
        });
        this.canvas.add(hit);
        count++;
      });

      if (!count) { AppUI.toast('No usable text detected.', 'error'); return; }
      this.canvas.discardActiveObject();
      this.canvas.requestRenderAll();
      AppUI.refreshDetectedList();
      AppUI.setOcrNote('Detected ' + count + ' word(s). Click a word, place the caret, then Backspace or type.');
      if (!silent) AppUI.toast('Detected ' + count + ' word(s). Click a word to edit.', 'success');
    },

    _estimateBackgroundForRegion(canvasEl, x, y, w, h) {
      const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
      const ix = Math.max(0, Math.floor(x));
      const iy = Math.max(0, Math.floor(y));
      const ix1 = Math.min(canvasEl.width, Math.ceil(x + w));
      const iy1 = Math.min(canvasEl.height, Math.ceil(y + h));
      const rw = Math.max(1, ix1 - ix);
      const rh = Math.max(1, iy1 - iy);
      const region = ctx.getImageData(ix, iy, rw, rh);
      const data = region.data;
      const top = ctx.getImageData(ix, iy, rw, 1).data;
      const bottom = ctx.getImageData(ix, iy1 - 1, rw, 1).data;
      const left = ctx.getImageData(ix, iy, 1, rh).data;
      const right = ctx.getImageData(ix1 - 1, iy, 1, rh).data;
      const est = new Float32Array(rw * rh * 3);
      for (let py = 0; py < rh; py++) {
        const fy = rh > 1 ? py / (rh - 1) : 0;
        const lx = left[py * 4], ly = left[py * 4 + 1], lz = left[py * 4 + 2];
        const rx = right[py * 4], ry = right[py * 4 + 1], rz = right[py * 4 + 2];
        for (let px = 0; px < rw; px++) {
          const fx = rw > 1 ? px / (rw - 1) : 0;
          const ei = (py * rw + px) * 3;
          const ti = px * 4;
          const vw = rw >= rh ? 0.78 : 0.55;
          est[ei] = (top[ti] * (1 - fy) + bottom[ti] * fy) * vw + (lx * (1 - fx) + rx * fx) * (1 - vw);
          est[ei + 1] = (top[ti + 1] * (1 - fy) + bottom[ti + 1] * fy) * vw + (ly * (1 - fx) + ry * fx) * (1 - vw);
          est[ei + 2] = (top[ti + 2] * (1 - fy) + bottom[ti + 2] * fy) * vw + (lz * (1 - fx) + rz * fx) * (1 - vw);
        }
      }
      return { ix, iy, rw, rh, region, data, est };
    },

    _symbolsForWord(word) {
      if (word.symbols && word.symbols.length) return word.symbols;
      const chars = Array.from(String(word.text || '')).filter(ch => ch.trim());
      if (!chars.length) return [];
      const ctx = document.createElement('canvas').getContext('2d');
      const font = (word.italic ? 'italic ' : '') + (word.bold ? 'bold ' : '') +
        (word.fontSize || word.height || 16) + 'px ' + (word.fontName || 'Arial');
      ctx.font = font;
      const widths = chars.map(ch => Math.max(1, ctx.measureText(ch).width));
      const sum = widths.reduce((a, b) => a + b, 0) || 1;
      let x = word.left;
      return chars.map((ch, i) => {
        const w = Math.max(2, word.width * widths[i] / sum);
        const sym = {
          text: ch,
          left: x,
          top: word.top,
          width: w,
          height: word.height,
          baseline: word.baseline,
          confidence: word.confidence || 0
        };
        x += w;
        return sym;
      });
    },

    _wordTracking(word, symbols) {
      if (symbols.length < 2) return 0;
      const gaps = [];
      for (let i = 0; i < symbols.length - 1; i++) {
        gaps.push(symbols[i + 1].left - (symbols[i].left + symbols[i].width));
      }
      gaps.sort((a, b) => a - b);
      const median = gaps[Math.floor(gaps.length / 2)];
      return Math.max(-3, Math.min(6, isFinite(median) ? median : 0));
    },

    _restoreLeadingSymbol(sourceCanvas, word, colors) {
      try {
        const raw = String(word.text || '');
        const hasRupee = /^[\u20B9\u20A8?]/.test(raw);
        const looksNumeric = /[0-9]/.test(raw);
        // capture when OCR already saw rupee OR when number likely had a currency symbol just before it
        if (!hasRupee && !looksNumeric) return;
        // If a rupee glyph was already captured, don't add another.
        if (Array.isArray(word.glyphs) && word.glyphs.some(g => g && (g.char === '\u20B9' || g.char === '?' || g.char === '\u20A8'))) return;

        // Look at a small strip left of the first detected symbol/word box.
        const first = (word.symbols && word.symbols[0]) ? word.symbols[0] : { left: word.left, top: word.top, width: Math.max(2, word.width * 0.2), height: word.height };
        const lookW = Math.max(8, Math.round((Number(word.height) || 16) * (hasRupee ? 1.0 : 0.9)));
        const sx = Math.max(0, Math.floor((Number(first.left) || word.left) - lookW));
        const sy = Math.max(0, Math.floor((Number(word.top) || 0) - 2));
        const sw = Math.max(4, Math.floor((Number(first.left) || word.left) - sx + 2));
        const sh = Math.max(4, Math.floor((Number(word.height) || 16) + 4));
        if (sw < 4 || sh < 4) return;
        const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
        const img = ctx.getImageData(sx, sy, sw, sh);
        const d = img.data;
        const bg = this._parseRgb(colors && colors.bgColor) || [255,255,255];
        let minX=sw, minY=sh, maxX=-1, maxY=-1, solid=0;
        for (let y=0; y<sh; y++) {
          for (let x=0; x<sw; x++) {
            const i=(y*sw+x)*4;
            const dr=d[i]-bg[0], dg=d[i+1]-bg[1], db=d[i+2]-bg[2];
            const dist = Math.sqrt(dr*dr+dg*dg+db*db);
            if (dist > 24) {
              solid++;
              if (x<minX) minX=x; if (x>maxX) maxX=x;
              if (y<minY) minY=y; if (y>maxY) maxY=y;
            }
          }
        }
        if (maxX < 0) return;
        const pad = 1;
        minX = Math.max(0, minX-pad); minY = Math.max(0, minY-pad);
        maxX = Math.min(sw-1, maxX+pad); maxY = Math.min(sh-1, maxY+pad);
        const pw = maxX-minX+1, ph = maxY-minY+1;
        const area = pw * ph;
        const fillRatio = solid / Math.max(1, area);
        // Heuristic: symbol-like blob (not empty, not a full border/noise)
        const plausibleSymbol = pw >= 3 && ph >= Math.max(6, sh * 0.35) && pw <= Math.max(10, sw * 0.95) && solid >= 10 && fillRatio < 0.75;
        if (!hasRupee && !plausibleSymbol) return;
        if (hasRupee && solid < 8) return;
        if (pw < 3 || ph < 3) return;

        const patch = document.createElement('canvas');
        patch.width = pw; patch.height = ph;
        const pctx = patch.getContext('2d');
        const out = pctx.createImageData(pw, ph);
        for (let y=0; y<ph; y++) {
          for (let x=0; x<pw; x++) {
            const si=((minY+y)*sw + (minX+x))*4;
            const di=(y*pw+x)*4;
            const r=d[si], g=d[si+1], b=d[si+2];
            const dr=r-bg[0], dg=g-bg[1], db=b-bg[2];
            const dist=Math.sqrt(dr*dr+dg*dg+db*db);
            const alpha = Math.max(0, Math.min(1, (dist - 18) / 35));
            out.data[di]=r; out.data[di+1]=g; out.data[di+2]=b; out.data[di+3]=Math.round(alpha*255);
          }
        }
        pctx.putImageData(out,0,0);
        const entry = {
          char: '\u20B9',
          patch,
          originX: 0,
          originY: 0,
          baselineY: (Number(word.baseline) - (sy + minY)) || ph,
          advance: pw + 1,
          height: ph,
          fontKey: word.fontKey || '|',
          color: colors.textColor || '#222222',
          score: 95,
          capturedLeading: true
        };
        word.glyphs = Array.isArray(word.glyphs) ? word.glyphs : [];
        word.glyphs.unshift(entry);
        // also adjust word left/width so we don't erase symbol area unexpectedly when editing
        const symLeft = sx + minX;
        if (symLeft < word.left) {
          const diff = word.left - symLeft;
          word.left = symLeft;
          word.width = (Number(word.width)||0) + diff;
          if (Array.isArray(word.symbols)) {
            word.symbols.unshift({ text:'\u20B9', left:symLeft, top:sy+minY, width:pw, height:ph, baseline: word.baseline, confidence: 95 });
          }
          word.text = '\u20B9' + String(word.text || '').replace(/^[\u20B9\u20A8?\s]+/,'');
        } else if (!hasRupee) {
          // keep text consistent so stamp edit shows the symbol
          if (Array.isArray(word.symbols)) {
            word.symbols.unshift({ text:'\u20B9', left:symLeft, top:sy+minY, width:pw, height:ph, baseline: word.baseline, confidence: 95 });
          }
          word.text = '\u20B9' + String(word.text || '');
        }
      } catch (e) {}
    },

    _buildGlyphAtlas(items) {
      this.glyphAtlas = [];
      const src = this._getBackgroundCanvas();
      if (!src || !items || !items.length) return;
      const byChar = {};

      items.forEach(word => {
        const symbols = this._symbolsForWord(word);
        word.tracking = this._wordTracking(word, symbols);
        const colors = this._sampleRegionColors(src, word.left, word.top, word.width, word.height);
        word.textColor = colors.textColor;
        const bgRgb = this._parseRgb(colors.bgColor) || [255, 255, 255];
        const textRgb = this._parseRgb(colors.textColor) || [25, 25, 25];
        const dirR = textRgb[0] - bgRgb[0];
        const dirG = textRgb[1] - bgRgb[1];
        const dirB = textRgb[2] - bgRgb[2];
        const dirLen = Math.sqrt(dirR * dirR + dirG * dirG + dirB * dirB) || 1;

        const wordPad = Math.max(4, Math.round(Math.max(word.height, word.fontSize || 0) * 0.25));
        const bg = this._estimateBackgroundForRegion(
          src,
          word.left - wordPad,
          word.top - wordPad,
          word.width + wordPad * 2,
          word.height + wordPad * 2
        );

        word.glyphs = [];
        symbols.forEach((sym, symIndex) => {
          const ch = sym.text;
          if (!ch) return;
          const pad = Math.max(2, Math.round(sym.height * 0.06));
          const x0 = Math.max(bg.ix, Math.floor(sym.left - pad));
          const y0 = Math.max(bg.iy, Math.floor(sym.top - pad));
          const x1 = Math.min(bg.ix + bg.rw, Math.ceil(sym.left + sym.width + pad));
          const y1 = Math.min(bg.iy + bg.rh, Math.ceil(sym.top + sym.height + pad));
          const rw = x1 - x0;
          const rh = y1 - y0;
          if (rw < 1 || rh < 1) return;
          const patch = document.createElement('canvas');
          patch.width = rw;
          patch.height = rh;
          const pctx = patch.getContext('2d');
          const out = pctx.createImageData(rw, rh);
          let solid = 0;
            for (let py = 0; py < rh; py++) {
              for (let px = 0; px < rw; px++) {
                const si = ((y0 + py - bg.iy) * bg.rw + (x0 + px - bg.ix)) * 4;
                const ei = ((y0 + py - bg.iy) * bg.rw + (x0 + px - bg.ix)) * 3;
                const di = (py * rw + px) * 4;
                const sr = bg.data[si], sg = bg.data[si + 1], sb = bg.data[si + 2];
                const er = bg.est[ei], eg = bg.est[ei + 1], eb = bg.est[ei + 2];
                const dr = sr - er;
                const dg = sg - eg;
                const db = sb - eb;
                const diff = Math.sqrt(dr * dr + dg * dg + db * db);
                const proj = (dr * dirR + dg * dirG + db * dirB) / dirLen;
                const towardText = Math.max(0, Math.min(1, proj / 12));
                const alpha = proj > 2 ? Math.max(0, Math.min(1, (diff - 3) / 13)) * towardText : 0;
                // Store decontaminated text color so edges blend over new background cleanly.
                let rr = sr, rg = sg, rb = sb;
                if (alpha > 0.08 && alpha < 0.98) {
                  const a = alpha;
                  rr = (sr - er * (1 - a)) / a;
                  rg = (sg - eg * (1 - a)) / a;
                  rb = (sb - eb * (1 - a)) / a;
                } else if (alpha >= 0.98) {
                  rr = sr; rg = sg; rb = sb;
                } else {
                  rr = textRgb[0]; rg = textRgb[1]; rb = textRgb[2];
                }
                out.data[di] = Math.max(0, Math.min(255, Math.round(rr)));
                out.data[di + 1] = Math.max(0, Math.min(255, Math.round(rg)));
                out.data[di + 2] = Math.max(0, Math.min(255, Math.round(rb)));
                out.data[di + 3] = Math.round(alpha * 255);
                if (alpha > 0.35) solid++;
              }
            }
          if (solid < 3) return;
          pctx.putImageData(out, 0, 0);
          const baselineY = sym.baseline != null ? sym.baseline : sym.top + sym.height - 2;
          const entry = {
            char: ch,
            patch: patch,
            originX: sym.left - x0,
            originY: sym.top - y0,
            baselineY: baselineY - y0,
            advance: Math.max(2, sym.width),
            height: sym.height,
            fontKey: word.fontKey || '|',
            color: colors.textColor,
            score: sym.confidence || word.confidence || 0
          };
          (byChar[ch] = byChar[ch] || []).push(entry);
          word.glyphs.push(entry);
        });
      });

      Object.keys(byChar).forEach(ch => {
        byChar[ch].sort((a, b) => b.score - a.score);
        this.glyphAtlas = this.glyphAtlas.concat(byChar[ch].slice(0, 16));
      });
    },

    _parseColorDistance(color, hint) {
      const a = this._parseRgb(color) || [0, 0, 0];
      const b = this._parseRgb(hint) || [255, 255, 255];
      return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    },

    _findGlyph(ch, fontKey, colorHint) {
      let best = null;
      let bestScore = Infinity;
      this.glyphAtlas.forEach(g => {
        if (g.char !== ch) return;
        let score = g.fontKey === fontKey ? 0 : 100;
        score += this._parseColorDistance(g.color, colorHint) * 0.08;
        score += Math.max(0, 60 - (g.score || 0)) * 0.2;
        if (score < bestScore) { bestScore = score; best = g; }
      });
      // Recolor the copied glyph to the target text color while keeping its alpha/texture.
      if (best && colorHint) {
        const target = this._parseRgb(colorHint);
        const srcColor = this._parseRgb(best.color);
        if (target && srcColor && this._parseColorDistance(best.color, colorHint) > 12) {
          const p = document.createElement('canvas');
          p.width = best.patch.width; p.height = best.patch.height;
          const ctx = p.getContext('2d');
          ctx.drawImage(best.patch, 0, 0);
          try {
            const img = ctx.getImageData(0, 0, p.width, p.height);
            const d = img.data;
            for (let i = 0; i < d.length; i += 4) {
              const a = d[i + 3]; if (!a) continue;
              // preserve per-pixel luminance variation from original glyph
              const lum = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
              const srcLum = (srcColor[0] * 0.299 + srcColor[1] * 0.587 + srcColor[2] * 0.114) || 1;
              const ratio = lum / srcLum;
              d[i] = Math.max(0, Math.min(255, Math.round(target[0] * ratio)));
              d[i + 1] = Math.max(0, Math.min(255, Math.round(target[1] * ratio)));
              d[i + 2] = Math.max(0, Math.min(255, Math.round(target[2] * ratio)));
            }
            ctx.putImageData(img, 0, 0);
            return Object.assign({}, best, { patch: p, color: colorHint, recolored: true });
          } catch (e) { return best; }
        }
      }
      return best;
    },

    _synthesizeGlyph(ch, word, colorHint) {
      const targetH = Math.max(8, Number(word.height) || Number(word.fontSize) || 16);
      const size = Math.max(8, Number(word.fontSize) || Math.round(targetH * 0.85));
      const families = [word.fontName, word.serif ? 'Georgia, "Times New Roman", serif' : 'Arial, Helvetica, sans-serif', 'Arial', 'sans-serif'].filter(Boolean);
      const familyStr = families.map(f => f.indexOf(',') >= 0 ? f : '"' + f + '"').join(', ');
      const font = [word.italic ? 'italic' : '', word.bold ? '700' : '400', size + 'px', familyStr].filter(Boolean).join(' ');
      const pad = Math.max(3, Math.round(size * 0.2));
      const probe = document.createElement('canvas').getContext('2d');
      probe.font = font;
      const m = probe.measureText(ch);
      const width = Math.max(2, Math.ceil(m.width));
      const ascent = Math.max(size * 0.75, Math.ceil((m.actualBoundingBoxAscent || size * 0.8)));
      const descent = Math.max(1, Math.ceil((m.actualBoundingBoxDescent || size * 0.2)));
      const patch = document.createElement('canvas');
      patch.width = Math.max(1, Math.ceil(width + pad * 2));
      patch.height = Math.max(1, Math.ceil(ascent + descent + pad * 2));
      const ctx = patch.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.font = font;
      ctx.fillStyle = colorHint || word.textColor || '#222222';
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillText(ch, pad, pad + ascent);
      return {
        char: ch,
        patch: patch,
        originX: pad,
        originY: pad,
        baselineY: pad + ascent,
        advance: width,
        height: targetH,
        fontKey: word.fontKey || '|',
        color: colorHint,
        score: 0,
        synthesized: true
      };
    },

    _spaceWidth(word) {
      const size = Math.max(6, word.fontSize || word.height || 16);
      return Math.max(3, size * 0.3);
    },

    activateDetectedWord(hit, pointerEvent) {
      if (!hit || !hit.ocrWord || !this.imageLoaded) return;
      if (hit._ocrActivating) return;
      if (this.stampEdit) this.commitStampEdit();
      hit._ocrActivating = true;
      const word = hit.ocrWordData || Object.assign({
        baseline: (hit.ocrWord.top || 0) + (hit.ocrWord.height || 16) - 2,
        fontKey: '|',
        fontSize: hit.ocrWord.height || 16,
        tracking: 0
      }, hit.ocrWord);
      const source = this._getBackgroundCanvas();
      if (!source) { hit._ocrActivating = false; return; }
      const colors = this._sampleRegionColors(source, word.left, word.top, word.width, word.height);
      word.textColor = colors.textColor;
      word.bgColor = colors.bgColor;
      if (!word.fontSize) word.fontSize = Math.max(8, Number(word.height) || 16);
      if (typeof word.tracking !== 'number') {
        word.tracking = this._wordTracking(word, this._symbolsForWord(word));
      }
      this._restoreLeadingSymbol(source, word, colors);
      const padPx = 3;
      const rx = Math.max(0, Math.round(word.left - padPx));
      const ry = Math.max(0, Math.round(word.top - padPx));
      const rw = Math.min(this.baseWidth - rx, Math.round(word.width + padPx * 2));
      const rh = Math.min(this.baseHeight - ry, Math.round(word.height + padPx * 2));

      // Save original pixels so cancel can restore.
      const originalPatch = document.createElement('canvas');
      originalPatch.width = rw; originalPatch.height = rh;
      originalPatch.getContext('2d').drawImage(source, rx, ry, rw, rh, 0, 0, rw, rh);

      (async () => {
        let off = await this._inpaintRegions([{ left: rx, top: ry, width: rw, height: rh }], 1);
        const uniform = this._isRegionUniform(source, { left: rx, top: ry, width: rw, height: rh }, colors.bgColor);
        if (!off || uniform) {
          if (!off) {
            off = document.createElement('canvas');
            off.width = source.width; off.height = source.height;
            off.getContext('2d').drawImage(source, 0, 0);
          }
          // For screenshots/forms (uniform bg) prefer exact solid fill to avoid blur/smear.
          const ctx = off.getContext('2d');
          ctx.save();
          ctx.fillStyle = colors.bgColor || '#ffffff';
          ctx.fillRect(rx, ry, rw, rh);
          ctx.restore();
        }
        // push history after we know edit will start (so undo returns to pre-edit)
        this.pushHistory();
        this.canvas.remove(hit);
        this._setBackgroundFromCanvas(off, () => {
          this._startStampEdit(word, pointerEvent, { patch: originalPatch, x: rx, y: ry, w: rw, h: rh });
          hit._ocrActivating = false;
        });
      })();
    },

    _stampDom() {
      let overlay = document.getElementById('stampEditOverlay');
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'stampEditOverlay';
        overlay.className = 'stamp-edit-overlay';
        overlay.hidden = true;
        overlay.innerHTML = '<canvas id="stampEditCanvas"></canvas>' +
          '<div class="stamp-caret" id="stampCaret"></div>' +
          '<button type="button" class="stamp-rupee-btn" id="stampRupeeBtn" title="Insert ?">?</button>' +
          '<textarea id="stampInput" aria-label="Edit text" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>';
        document.getElementById('canvasStage').appendChild(overlay);
      }
      return {
        overlay: overlay,
        canvas: document.getElementById('stampEditCanvas'),
        caret: document.getElementById('stampCaret'),
        input: document.getElementById('stampInput'),
        rupeeBtn: document.getElementById('stampRupeeBtn')
      };
    },

    _startStampEdit(word, pointerEvent, restore) {
      const dom = this._stampDom();
      dom.overlay.hidden = false;
      dom.overlay.style.width = this.baseWidth + 'px';
      dom.overlay.style.height = this.baseHeight + 'px';
      dom.overlay.style.transform = 'scale(' + this.zoom + ')';
      const initialText = String(word.text || '');
      const session = {
        word: word,
        originalText: initialText,
        text: initialText,
        caret: Array.from(initialText).length,
        dom: dom,
        canvas: null,
        positions: [],
        displayLeft: 0,
        displayTop: 0,
        baselineY: 0,
        pad: 0,
        restore: restore || null
      };
      this.stampEdit = session;
      this._renderStampEdit();

      if (pointerEvent && session.positions.length) {
        const rect = dom.canvas.getBoundingClientRect();
        const localX = (pointerEvent.clientX - rect.left) / Math.max(0.01, this.zoom);
        let best = 0;
        let bestDist = Infinity;
        session.positions.forEach((px, i) => {
          const d = Math.abs(px - localX);
          if (d < bestDist) { bestDist = d; best = i; }
        });
        session.caret = best;
        this._renderStampEdit();
      }
      dom.input.value = '';
      dom.input.focus();
    },

    _renderStampEdit() {
      const s = this.stampEdit;
      if (!s) return;
      const text = String(s.text || '');
      const chars = Array.from(text);
      const targetH = Math.max(8, Number(s.word.height) || 16);
      let fontPx = Math.max(8, Math.round(Number(s.word.fontSize) || (targetH * 0.82)));
      const families = ['Arial', 'Helvetica', '"Segoe UI"', '"Nirmala UI"', '"Noto Sans"', '"Arial Unicode MS"', 'sans-serif'];
      if (s.word.fontName) families.unshift(s.word.fontName);
      if (s.word.serif) families.unshift('Georgia', '"Times New Roman"', 'serif');
      const familyStr = families.map(f => (f.indexOf(',') >= 0 || f.indexOf('"') >= 0) ? f : '"' + f + '"').join(', ');
      const makeFont = (px) => [s.word.italic ? 'italic' : 'normal', s.word.bold ? '700' : '400', px + 'px', familyStr].join(' ');

      const padX = Math.max(4, Math.round(targetH * 0.2));
      const padY = Math.max(4, Math.round(targetH * 0.2));
      const measure = document.createElement('canvas').getContext('2d');
      const fitProbe = (px) => {
        measure.font = makeFont(px);
        const mm = measure.measureText(text || 'Mg0123456789');
        const asc = Math.max(px * 0.7, mm.actualBoundingBoxAscent || px * 0.8);
        const desc = Math.max(0, mm.actualBoundingBoxDescent || px * 0.2);
        return { asc, desc, h: asc + desc };
      };
      let box = fitProbe(fontPx);
      if (box.h > 0) {
        const scale = Math.max(0.72, Math.min(1.15, (targetH * 0.9) / box.h));
        if (Math.abs(scale - 1) > 0.03) { fontPx = Math.max(6, Math.round(fontPx * scale)); box = fitProbe(fontPx); }
      }
      const font = makeFont(fontPx);
      measure.font = font;
      measure.textBaseline = 'alphabetic';
      const fallbackFont = [s.word.italic ? 'italic' : 'normal', s.word.bold ? '700' : '400', fontPx + 'px', '"Nirmala UI","Segoe UI Symbol","Noto Sans Devanagari","Mangal","Arial Unicode MS","Segoe UI","Arial",sans-serif'].join(' ');
      const fallbackMeasure = document.createElement('canvas').getContext('2d');
      fallbackMeasure.font = fallbackFont;
      fallbackMeasure.textBaseline = 'alphabetic';

      const isRupee = (ch) => {
        if (!ch) return false;
        if (ch === '?' || ch === '?') return true;
        const cp = ch.codePointAt(0);
        return cp === 0x20B9 || cp === 0x20A8;
      };
      const normalizeChar = (ch) => {
        if (!ch) return ch;
        if (ch === '?' || ch === '?') return '\u20B9';
        const cp = ch.codePointAt(0);
        if (cp === 0x20B9 || cp === 0x20A8) return '\u20B9';
        // keep chars as-is; only map obvious replacement box when surrounded by digits
        if (cp === 0xFFFD || cp === 0x25A1 || cp === 0x2610 || cp === 0x25A0) {
          return /[0-9]/.test(text) ? '\u20B9' : ch;
        }
        // some OCR outputs Rs/INR prefix as separate chars; keep normal
        return ch;
      };
      const forceFallback = (ch) => isRupee(ch) || /[\u20AC\u00A3\u00A5]/.test(ch);
      const fontForChar = (ch) => {
        const c = normalizeChar(ch);
        if (!c) return font;
        if (forceFallback(c)) return fallbackFont;
        const w = measure.measureText(c).width;
        if ((!isFinite(w) || w < 0.05) && String(c).trim()) return fallbackFont;
        return font;
      };
      const getGlyphPatch = (ch) => {
        const c = normalizeChar(ch);
        if (!c || c === ' ') return null;
        // prefer exact patch from this word's captured glyphs
        if (Array.isArray(s.word.glyphs)) {
          const local = s.word.glyphs.find(g => g && (g.char === c || (isRupee(c) && isRupee(g.char))) && g.patch);
          if (local) return local;
        }
        const found = this._findGlyph(c, s.word.fontKey, s.word.textColor);
        if (found) return found;
        if (isRupee(c)) return this._findGlyph('\u20B9', s.word.fontKey, s.word.textColor) || this._findGlyph('?', s.word.fontKey, s.word.textColor);
        return null;
      };
      const widthForChar = (ch) => {
        const c = normalizeChar(ch);
        if (c === ' ') {
          const sw = measure.measureText(' ').width;
          return Math.max(fontPx * 0.28, sw || fontPx * 0.32);
        }
        if (isRupee(c)) return Math.max(fontPx * 0.62, 8);
        const patch = getGlyphPatch(c);
        if (patch && patch.patch) {
          // scale patch width to target height proportionally
          const ph = Number(patch.height) || patch.patch.height || targetH;
          const scale = targetH / Math.max(1, ph);
          return Math.max(2, (Number(patch.advance) || patch.patch.width) * scale);
        }
        const use = fontForChar(c);
        const mctx = (use === font) ? measure : fallbackMeasure;
        const w = mctx.measureText(c).width;
        if ((!isFinite(w) || w < 0.05) && String(c).trim()) return Math.max(fontPx * 0.6, 8);
        return Math.max(1, w);
      };

      const positions = [padX];
      let x = padX;
      for (let i = 0; i < chars.length; i++) {
        x += widthForChar(chars[i]);
        positions.push(x);
      }
      const total = Math.max(1, x - padX);

      // Left-anchor to original word start. User can add leading space / backspace to nudge.
      const wordLeft = Number(s.word.left) || 0;
      const textStartX = wordLeft;
      const cw = Math.max(8, Math.ceil(total + padX * 2));
      const chh = Math.max(8, Math.ceil(targetH + padY * 2));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = chh;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      const _bg = this._parseRgb(s.word.bgColor) || [255,255,255];
      const _tx = this._parseRgb(s.word.textColor) || [34,34,34];
      const _lumBg = 0.299*_bg[0]+0.587*_bg[1]+0.114*_bg[2];
      const _lumTx = 0.299*_tx[0]+0.587*_tx[1]+0.114*_tx[2];
      const drawColor = Math.abs(_lumBg-_lumTx) < 35 ? (_lumBg > 140 ? '#111111' : '#f5f5f5') : (s.word.textColor || '#222222');
      s.word.textColor = drawColor;
      ctx.fillStyle = drawColor;
      ctx.strokeStyle = drawColor;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';

      const m = measure.measureText(text || 'Mg0123456789');
      const ascent = Math.max(fontPx * 0.7, m.actualBoundingBoxAscent || fontPx * 0.8);
      const descent = Math.max(0, m.actualBoundingBoxDescent || fontPx * 0.2);
      const textH = ascent + descent;
      const baselineFromTop = Number(s.word.baseline) - Number(s.word.top);
      const baselineY = (isFinite(baselineFromTop) && baselineFromTop > targetH * 0.25 && baselineFromTop < targetH * 1.8)
        ? padY + Math.round(baselineFromTop)
        : padY + Math.round((targetH - textH) / 2 + ascent);

      for (let i = 0; i < chars.length; i++) {
        const raw = chars[i];
        const ch = normalizeChar(raw);
        const px = positions[i];
        if (isRupee(ch)) {
          // Prefer original captured rupee patch (keeps original look) if available.
          const rupeePatch = getGlyphPatch(ch);
          if (rupeePatch && rupeePatch.patch) {
            const ph = Number(rupeePatch.height) || rupeePatch.patch.height || targetH;
            const scale = targetH / Math.max(1, ph);
            const dw = Math.max(1, Math.round(rupeePatch.patch.width * scale));
            const dh = Math.max(1, Math.round(rupeePatch.patch.height * scale));
            const dx = Math.round(px - ((rupeePatch.originX || 0) * scale));
            const dy = Math.round(baselineY - ((rupeePatch.baselineY || ph) * scale));
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(rupeePatch.patch, dx, dy, dw, dh);
            continue;
          }
          const rx = px;
          const ry = baselineY;
          const top = ry - fontPx * 0.78;
          const mid = ry - fontPx * 0.42;
          const right = rx + Math.max(fontPx * 0.56, 6);
          const stroke = Math.max(1, fontPx * 0.085);
          ctx.save();
          ctx.strokeStyle = s.word.textColor || '#222222';
          ctx.lineWidth = stroke;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(rx, top); ctx.lineTo(right, top);
          ctx.moveTo(rx, mid); ctx.lineTo(right, mid);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(rx + fontPx * 0.02, top);
          ctx.bezierCurveTo(rx + fontPx * 0.58, top + fontPx * 0.02, rx + fontPx * 0.58, mid - fontPx * 0.02, rx + fontPx * 0.2, mid);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(rx + fontPx * 0.2, mid);
          ctx.lineTo(right, ry);
          ctx.stroke();
          ctx.restore();
          continue;
        }

        const patch = getGlyphPatch(ch);
        if (patch && patch.patch) {
          const ph = Number(patch.height) || patch.patch.height || targetH;
          const scale = targetH / Math.max(1, ph);
          const dw = Math.max(1, Math.round(patch.patch.width * scale));
          const dh = Math.max(1, Math.round(patch.patch.height * scale));
          const dx = Math.round(px - ((patch.originX || 0) * scale));
          const dy = Math.round(baselineY - ((patch.baselineY || ph) * scale));
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(patch.patch, dx, dy, dw, dh);
          continue;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.font = fontForChar(ch);
        ctx.fillText(ch, px, baselineY);
      }

      s.canvas = canvas;
      s.positions = positions;
      s.pad = padX;
      s.padX = padX; s.padY = padY;
      s.baselineY = baselineY;
      s.displayLeft = Math.round(textStartX - padX);
      s.displayTop = Math.round((Number(s.word.top) || 0) - padY);

      const el = s.dom.canvas;
      el.width = cw; el.height = chh;
      el.style.left = s.displayLeft + 'px';
      el.style.top = s.displayTop + 'px';
      el.style.width = cw + 'px';
      el.style.height = chh + 'px';
      const ctxEl = el.getContext('2d');
      ctxEl.clearRect(0, 0, cw, chh);
      ctxEl.drawImage(canvas, 0, 0);

      const caretX = positions[Math.min(s.caret, positions.length - 1)] || padX;
      const caret = s.dom.caret;
      caret.style.left = (s.displayLeft + caretX) + 'px';
      caret.style.top = (s.displayTop + padY) + 'px';
      caret.style.height = Math.max(12, targetH) + 'px';
      s.dom.input.style.left = (s.displayLeft + caretX) + 'px';
      s.dom.input.style.top = (s.displayTop + padY) + 'px';
      if (s.dom.rupeeBtn) {
        s.dom.rupeeBtn.style.left = (s.displayLeft + total + padX + 8) + 'px';
        s.dom.rupeeBtn.style.top = (s.displayTop - 28) + 'px';
      }
    },

    _moveStampCaret(delta) {
      if (!this.stampEdit) return;
      const s = this.stampEdit;
      s.caret = Math.max(0, Math.min(Array.from(s.text).length, s.caret + delta));
      this._renderStampEdit();
    },

    _commitStampEdit(cancel) {
      if (!this.stampEdit) return;
      const s = this.stampEdit;
      this.stampEdit = null;
      s.dom.overlay.hidden = true;

      const changed = String(s.text) !== String(s.originalText || '');
      if (!cancel && changed && s.canvas) {
        (async () => {
          let off = this._getBackgroundCanvas();
          if (!off) return;
          // Clean original word area + new stamp area (prevents overlap/ghost edges).
          const orig = s.restore ? { left: s.restore.x, top: s.restore.y, width: s.restore.w, height: s.restore.h }
            : { left: Math.floor(s.word.left - 2), top: Math.floor(s.word.top - 2), width: Math.ceil(s.word.width + 4), height: Math.ceil(s.word.height + 4) };
          const destLeft = Math.floor(Math.min(orig.left, s.displayLeft));
          const destRight = Math.ceil(Math.max(orig.left + orig.width, s.displayLeft + s.canvas.width));
          // Keep vertical bounds tight to original word to avoid wiping neighboring lines/fields.
          const cleanTop = Math.max(0, Math.floor(orig.top - 1));
          const cleanBottom = Math.min(this.baseHeight, Math.ceil(orig.top + orig.height + 1));
          const cleanRect = {
            left: Math.max(0, destLeft - 1),
            top: cleanTop,
            width: Math.min(this.baseWidth - Math.max(0, destLeft - 1), Math.max(1, destRight - destLeft + 2)),
            height: Math.max(1, cleanBottom - cleanTop)
          };
          const uniform = this._isRegionUniform(off, cleanRect, s.word.bgColor || '#ffffff');
          let inpainted = null;
          if (!uniform) inpainted = await this._inpaintRegions([cleanRect], 1);
          if (inpainted) {
            off = inpainted;
          } else {
            const ctx = off.getContext('2d');
            ctx.save();
            ctx.fillStyle = s.word.bgColor || '#ffffff';
            ctx.fillRect(cleanRect.left, cleanRect.top, cleanRect.width, cleanRect.height);
            ctx.restore();
          }
          off.getContext('2d').drawImage(s.canvas, s.displayLeft, s.displayTop);
          this._setBackgroundFromCanvas(off, () => {
            this.canvas.requestRenderAll();
            this.pushHistory();
            AppUI.onSelectionChanged(null);
            AppUI.refreshDetectedList();
            if (window.OCR && OCR.detectText) OCR.detectText({ auto: true });
          });
        })();
        return;
      }

      // Cancel or no change: restore original pixels and hit box
      if (s.restore) {
        const off = this._getBackgroundCanvas();
        if (off) {
          off.getContext('2d').drawImage(s.restore.patch, s.restore.x, s.restore.y);
          this._setBackgroundFromCanvas(off, () => {
            // restore the word hit
            this._reAddWordHit(s.word);
            this.canvas.requestRenderAll();
            // drop the pre-edit history entry we pushed on activation
            if (this.historyIndex > 0 && this.history.length > this.historyIndex) {
              this.history.pop();
              this.historyIndex = this.history.length - 1;
              AppUI.updateHistoryButtons(this.canUndo(), this.canRedo());
            }
            AppUI.refreshDetectedList();
          });
          return;
        }
      }
      AppUI.onSelectionChanged(null);
      AppUI.refreshDetectedList();
    },

    _reAddWordHit(word) {
      if (!word) return;
      const idx = Date.now();
      const hit = new fabric.Rect({
        left: word.left - 1, top: word.top - 1, width: word.width + 2, height: word.height + 2,
        fill: 'rgba(216, 174, 184, 0.14)', stroke: '#C88E9C', strokeWidth: 1,
        selectable: true, evented: true, lockMovementX: true, lockMovementY: true,
        hasControls: false, hasBorders: false, hoverCursor: 'text',
        name: 'ocr-hit-' + idx, ocrHit: true, excludeFromExport: true,
        ocrWord: { text: word.text, left: word.left, top: word.top, width: word.width, height: word.height, confidence: word.confidence || null },
        ocrWordData: word
      });
      this.canvas.add(hit);
    },

    cancelStampEdit() { this._commitStampEdit(true); },
    commitStampEdit() { this._commitStampEdit(false); },

    _caretIndexFor(textObject, fraction) {
      const text = String(textObject.text || '');
      if (!text.length) return 0;
      const ctx = document.createElement('canvas').getContext('2d');
      const font = [
        textObject.fontStyle && textObject.fontStyle !== 'normal' ? textObject.fontStyle : '',
        textObject.fontWeight && textObject.fontWeight !== 'normal' ? textObject.fontWeight : '',
        (textObject.fontSize || 16) + 'px',
        textObject.fontFamily || 'Arial'
      ].filter(Boolean).join(' ');
      ctx.font = font;
      const total = Math.max(1, ctx.measureText(text).width);
      const target = Math.max(0, Math.min(1, fraction)) * total;
      let best = text.length;
      let bestDist = Infinity;
      for (let i = 0; i <= text.length; i++) {
        const w = ctx.measureText(text.slice(0, i)).width;
        const d = Math.abs(w - target);
        if (d < bestDist) { bestDist = d; best = i; }
      }
      return best;
    },

    _fitTextToBox(textObj, box) {
      if (!textObj || !box) return;
      const measure = (obj, done) => {
        obj.clone((clone) => {
          clone.set({
            left: 6,
            top: 6,
            originX: 'left',
            originY: 'top',
            angle: 0,
            scaleX: 1,
            scaleY: 1,
            shadow: null,
            opacity: 1
          });
          const w = Math.max(16, Math.ceil(box.width) + 12);
          const h = Math.max(16, Math.ceil(box.height) + 12);
          const tmp = new fabric.StaticCanvas(null, {
            width: w,
            height: h,
            enableRetinaScaling: false,
            backgroundColor: 'transparent'
          });
          tmp.add(clone);
          tmp.renderAll();
          const data = tmp.lowerCanvasEl.getContext('2d').getImageData(0, 0, w, h).data;
          let minX = w, minY = h, maxX = -1, maxY = -1;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              if (data[(y * w + x) * 4 + 3] <= 24) continue;
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
          if (tmp.dispose) tmp.dispose();
          done(maxX >= 0 ? { left: minX - 6, top: minY - 6, width: maxX - minX + 1, height: maxY - minY + 1 } : null);
        }, ['name']);
      };

      measure(textObj, (m) => {
        if (!m) return;
        const wr = box.width > 0 ? box.width / Math.max(1, m.width) : 1;
        const hr = box.height > 0 ? box.height / Math.max(1, m.height) : 1;
        const ratio = wr * 0.75 + hr * 0.25;
        if (Math.abs(ratio - 1) > 0.04 && ratio > 0.6 && ratio < 1.5) {
          textObj.set('fontSize', Math.max(6, Math.round(textObj.fontSize * ratio * 10) / 10));
          if (textObj.initDimensions) textObj.initDimensions();
          measure(textObj, (m2) => {
            if (m2) textObj.set({ left: box.left - m2.left, top: box.top - m2.top });
          });
          return;
        }
        textObj.set({ left: box.left - m.left, top: box.top - m.top });
      });
    },

    clearDetectedHits() {
      const hits = this.canvas.getObjects().filter(o => o.name && String(o.name).startsWith('ocr-hit-'));
      hits.forEach(o => this.canvas.remove(o));
    },

    _newReplacementText(data) {
      const t = new fabric.IText(data.text || 'Text', {
        left: data.left || 0,
        top: data.top || 0,
        originX: 'left',
        originY: 'top',
        fontFamily: data.fontFamily || 'Arial',
        fontSize: data.fontSize || 16,
        fill: data.fill || '#222222',
        fontWeight: data.fontWeight || (data.bold ? '700' : 'normal'),
        fontStyle: 'normal',
        underline: false,
        textAlign: 'left',
        editable: true,
        cursorColor: '#C88E9C',
        selectionColor: 'rgba(216, 174, 184, 0.20)',
        padding: 0,
        charSpacing: 0,
        lineHeight: 1,
        name: data.name || ('replace-' + Date.now()),
        ocrBox: { left: data.left, top: data.top, width: data.width, height: data.height },
        ocrConfidence: data.confidence || null,
        autoCommit: true
      });
      t.setControlsVisibility({ tl: false, tr: false, bl: false, br: false, ml: false, mr: false, mt: false, mb: false });
      return t;
    },

    clearDetectedTexts() {
      const toRemove = this.canvas.getObjects().filter(o => (o.type === 'i-text' && o.name && String(o.name).startsWith('ocr-')) || (o.name && String(o.name).startsWith('ocr-hit-')));
      toRemove.forEach(o => this.canvas.remove(o));
      this.canvas.discardActiveObject();
      this.canvas.requestRenderAll();
      AppUI.refreshDetectedList();
    },

    /* ---------- Selection / properties ---------- */
    getActiveText() {
      const obj = this.canvas.getActiveObject();
      if (obj && (obj.type === 'i-text' || obj.type === 'textbox' || obj.type === 'text')) return obj;
      return null;
    },

    updateActiveTextProp(prop, value) {
      const obj = this.getActiveText();
      if (!obj) return;
      obj.set(prop, value);
      // keep origin for alignment changes nice
      this.canvas.requestRenderAll();
      this.pushHistoryDebounced();
      AppUI.onSelectionChanged(obj);
    },

    deleteActive() {
      const obj = this.canvas.getActiveObject();
      if (!obj) return;
      if (obj.type === 'activeSelection') {
        obj.getObjects().forEach(o => this.canvas.remove(o));
        this.canvas.discardActiveObject();
      } else {
        this.canvas.remove(obj);
      }
      this.canvas.requestRenderAll();
      this.pushHistory();
      AppUI.onSelectionChanged(null);
      AppUI.refreshDetectedList();
    },

    duplicateActive() {
      const obj = this.canvas.getActiveObject();
      if (!obj) return;
      obj.clone((cloned) => {
        cloned.set({ left: (obj.left || 0) + 20, top: (obj.top || 0) + 20, name: (obj.name || 'obj') + '-copy' });
        if (cloned.type === 'activeSelection') {
          cloned.canvas = this.canvas;
          cloned.forEachObject(o => this.canvas.add(o));
          cloned.setCoords();
        } else {
          this.canvas.add(cloned);
        }
        this.canvas.setActiveObject(cloned);
        this.canvas.requestRenderAll();
        this.pushHistory();
        AppUI.refreshDetectedList();
      });
    },

    selectObjectByName(name) {
      const obj = this.canvas.getObjects().find(o => o.name === name);
      if (obj) {
        this.canvas.setActiveObject(obj);
        if (obj.autoCommit && obj.type === 'i-text' && !obj.isEditing) {
          obj.enterEditing();
          const end = String(obj.text || '').length;
          obj.setSelectionStart(end);
          obj.setSelectionEnd(end);
          if (obj.hiddenTextarea) obj.hiddenTextarea.focus();
        }
        this.canvas.requestRenderAll();
        AppUI.onSelectionChanged(obj);
      }
    },
    /* ---------- Adjustments (filters on background image) ---------- */
    resetAdjustments(skipHistory) {
      this.adjustments = { brightness: 0, contrast: 0, saturation: 0, blur: 0 };
      this._applyAdjustments(skipHistory);
      AppUI.syncAdjustmentUI(this.adjustments);
    },

    setAdjustment(key, value) {
      if (!(key in this.adjustments)) return;
      this.adjustments[key] = value;
      this._applyAdjustments();
    },

    _applyAdjustments(skipHistory) {
      const img = this.backgroundImage;
      if (!img) return;
      const filters = [];
      const b = this.adjustments.brightness / 100;
      const c = this.adjustments.contrast / 100;
      const s = this.adjustments.saturation / 100;
      const blur = this.adjustments.blur / 100; // 0..1

      if (b !== 0) filters.push(new fabric.Image.filters.Brightness({ brightness: b }));
      if (c !== 0) filters.push(new fabric.Image.filters.Contrast({ contrast: c }));
      if (s !== 0) filters.push(new fabric.Image.filters.Saturation({ saturation: s }));
      if (blur > 0) filters.push(new fabric.Image.filters.Blur({ blur: Math.min(blur, 1) }));

      img.filters = filters;
      img.applyFilters();
      this.canvas.requestRenderAll();
      // don't push history for every slider tick; caller handles
    },

    commitAdjustments() {
      this.pushHistory();
    },

    /* ---------- Crop / rotate image ---------- */
    // Phase 2: simple canvas-level crop via a crop rect; rotate is 90-degree
    rotateImage90() {
      if (!this.imageLoaded) return;
      // Rotate the whole composition by exporting, rotating, reloading.
      // Simpler and preserves text layers accurately by rotating objects.
      const cx = this.baseWidth / 2;
      const cy = this.baseHeight / 2;
      const radians = Math.PI / 2;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);

      this.canvas.getObjects().forEach(obj => {
        const dx = (obj.left || 0) - cx;
        const dy = (obj.top || 0) - cy;
        const newLeft = cos * dx - sin * dy + cy; // new cx = old cy
        const newTop = sin * dx + cos * dy + cx;  // new cy = old cx
        obj.set({
          left: newLeft,
          top: newTop,
          angle: ((obj.angle || 0) + 90) % 360
        });
        obj.setCoords();
      });

      // capture the current background before swapping dimensions
      const src = this._getBackgroundDataURL();
      if (!src) return;
      const oldW = this.baseWidth;
      const oldH = this.baseHeight;
      this.baseWidth = oldH;
      this.baseHeight = oldW;

      // rebuild background image from a rotated offscreen canvas
      fabric.Image.fromURL(src, (img) => {
        const off = document.createElement('canvas');
        off.width = img.width; off.height = img.height;
        const ctx = off.getContext('2d');
        ctx.translate(off.width / 2, off.height / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(img.getElement(), -img.width / 2, -img.height / 2);
        // now the rotated result has swapped dims
        const off2 = document.createElement('canvas');
        off2.width = off.height;
        off2.height = off.width;
        const ctx2 = off2.getContext('2d');
        ctx2.translate(off2.width / 2, off2.height / 2);
        ctx2.drawImage(off, -off.width / 2, -off.height / 2);
        const rotatedSrc = off2.toDataURL('image/png');
        fabric.Image.fromURL(rotatedSrc, (newImg) => {
          newImg.set({
            left: 0, top: 0,
            scaleX: this.baseWidth / newImg.width,
            scaleY: this.baseHeight / newImg.height,
            selectable: false, evented: false, name: 'baseImage'
          });
          this.backgroundImage = newImg;
          this.canvas.setWidth(this.baseWidth);
          this.canvas.setHeight(this.baseHeight);
          this.canvas.setBackgroundImage(newImg, () => {
            this.canvas.renderAll();
            this._applyZoom();
            this.pushHistory();
            AppUI.onImageLoaded({ width: this.baseWidth, height: this.baseHeight, name: this.currentFileName, rotated: true });
          });
        });
      });
    },

    _getBackgroundDataURL() {
      const off = this._getBackgroundCanvas();
      return off ? off.toDataURL('image/png') : null;
    },

    cropToSelection() {
      // Simple crop: if a rect is selected, crop to it; else prompt user.
      const obj = this.canvas.getActiveObject();
      if (!obj || obj.type !== 'rect') {
        AppUI.toast('Draw/select a rectangle to crop (crop tool coming with full shape tools). For now, use an external crop before upload or wait for Phase 6.', 'error');
        return;
      }
      // basic crop implementation
      const bound = obj.getBoundingRect(true, true);
      const left = Math.max(0, Math.round(bound.left));
      const top = Math.max(0, Math.round(bound.top));
      const width = Math.min(this.baseWidth - left, Math.round(bound.width));
      const height = Math.min(this.baseHeight - top, Math.round(bound.height));
      if (width < 10 || height < 10) { AppUI.toast('Crop area is too small.', 'error'); return; }

      // Export current flattened image, crop it, reload
      const dataUrl = this._canvasImageDataUrl({ format: 'png', left: left, top: top, width: width, height: height, multiplier: 1 });
      this.loadImageFromSrc(dataUrl, this.currentFileName + '-cropped');
    },
    /* ---------- History (undo/redo) ---------- */
    pushHistory() {
      if (this.historyLock || !this.canvas) return;
      // Serialize canvas including background image and custom props
      const json = this.canvas.toJSON(['name', 'selectable', 'evented', 'ocrBox', 'ocrConfidence', 'ocrHit', 'autoCommit', 'hoverCursor']);
      if (Array.isArray(json.objects)) json.objects = json.objects.filter(o => !o.ocrHit);
      // Store background as dataURL for reliable restore (includes filters)
      const bg = this.backgroundImage ? this._getBackgroundDataURL() : null;
      const entry = {
        json: JSON.stringify(json),
        bg: bg,
        baseWidth: this.baseWidth,
        baseHeight: this.baseHeight,
        adjustments: Object.assign({}, this.adjustments)
      };
      // drop redo states
      if (this.historyIndex < this.history.length - 1) {
        this.history = this.history.slice(0, this.historyIndex + 1);
      }
      this.history.push(entry);
      if (this.history.length > this.maxHistory) {
        this.history.shift();
      } else {
        this.historyIndex++;
      }
      AppUI.updateHistoryButtons(this.canUndo(), this.canRedo());
    },

    pushHistoryDebounced: (function () {
      let t = null;
      return function () {
        clearTimeout(t);
        t = setTimeout(() => { Editor.pushHistory(); }, 400);
      };
    })(),

    canUndo() { return this.historyIndex > 0; },
    canRedo() { return this.historyIndex < this.history.length - 1; },

    undo() {
      if (!this.canUndo()) return;
      this.historyIndex--;
      this._restoreHistory(this.history[this.historyIndex]);
    },
    redo() {
      if (!this.canRedo()) return;
      this.historyIndex++;
      this._restoreHistory(this.history[this.historyIndex]);
    },

    _restoreHistory(entry) {
      if (!entry) return;
      this.historyLock = true;
      const self = this;
      this.canvas.loadFromJSON(entry.json, () => {
        self.baseWidth = entry.baseWidth;
        self.baseHeight = entry.baseHeight;
        self.adjustments = Object.assign({}, entry.adjustments || { brightness: 0, contrast: 0, saturation: 0, blur: 0 });
        self.canvas.setWidth(self.baseWidth);
        self.canvas.setHeight(self.baseHeight);

        const finish = () => {
          self.canvas.renderAll();
          self._applyZoom();
          self.historyLock = false;
          AppUI.updateHistoryButtons(self.canUndo(), self.canRedo());
          AppUI.onSelectionChanged(null);
          AppUI.refreshDetectedList();
          AppUI.syncAdjustmentUI(self.adjustments);
        };

        if (entry.bg) {
          fabric.Image.fromURL(entry.bg, (img) => {
            img.set({
              left: 0, top: 0,
              scaleX: self.baseWidth / img.width,
              scaleY: self.baseHeight / img.height,
              selectable: false, evented: false, name: 'baseImage'
            });
            // reapply filters from adjustments to keep filter state consistent
            self.backgroundImage = img;
            self.canvas.setBackgroundImage(img, finish);
            // ensure filters are reflected on the image object (they're baked in bg but keep state)
          });
        } else {
          self.backgroundImage = null;
          self.canvas.setBackgroundImage(null, finish);
        }
      });
    },

    /* ---------- Compare ---------- */
    toggleCompare(active) {
      if (!this.imageLoaded || !this.originalImageSrc) return;
      this.isComparing = !!active;
      const stage = document.getElementById('canvasStage');
      const badge = document.getElementById('compareBadge');
      if (this.isComparing) {
        // show original: hide overlay objects and show original unfiltered bg
        this._compareSnapshot = this._canvasImageDataUrl({ format: 'png', multiplier: 1 });
        this.canvas.getObjects().forEach(o => { o._prevVisible = o.visible; o.visible = false; });
        // swap background to original source
        const self = this;
        fabric.Image.fromURL(this.originalImageSrc, (img) => {
          img.set({
            left: 0, top: 0,
            scaleX: self.baseWidth / img.width,
            scaleY: self.baseHeight / img.height,
            selectable: false, evented: false
          });
          self.canvas.setBackgroundImage(img, () => { self.canvas.requestRenderAll(); });
        });
        badge.classList.add('visible');
      } else {
        // restore
        this.canvas.getObjects().forEach(o => { o.visible = o._prevVisible !== false; });
        const self = this;
        // restore background from history's current entry bg
        const entry = this.history[this.historyIndex];
        if (entry && entry.bg) {
          fabric.Image.fromURL(entry.bg, (img) => {
            img.set({
              left: 0, top: 0,
              scaleX: self.baseWidth / img.width,
              scaleY: self.baseHeight / img.height,
              selectable: false, evented: false, name: 'baseImage'
            });
            self.backgroundImage = img;
            self.canvas.setBackgroundImage(img, () => { self.canvas.requestRenderAll(); });
          });
        } else {
          this.canvas.requestRenderAll();
        }
        badge.classList.remove('visible');
      }
    },

    /* ---------- Export ---------- */
    _canvasImageDataUrl(options) {
      const hits = this.canvas.getObjects().filter(o => o.ocrHit);
      const visibility = hits.map(h => h.visible);
      hits.forEach(h => { h.visible = false; });
      try {
        return this.canvas.toDataURL(options);
      } finally {
        hits.forEach((h, i) => { h.visible = visibility[i]; });
        this.canvas.requestRenderAll();
      }
    },

    exportImage(format, quality) {
      if (!this.imageLoaded) { AppUI.toast('No image to download.', 'error'); return; }
      const fmt = (format === 'jpeg' || format === 'jpg') ? 'jpeg' : 'png';
      const q = typeof quality === 'number' ? quality : 0.92;
      // export at base resolution (multiplier 1 relative to base canvas)
      const multiplier = 1;
      const dataUrl = this._canvasImageDataUrl({
        format: fmt,
        quality: q,
        multiplier: multiplier
      });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = (this.currentFileName || 'edited-image') + '-edited.' + (fmt === 'jpeg' ? 'jpg' : 'png');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      AppUI.toast('Image downloaded.', 'success');
    },
    bakeTextObject(obj) {
      if (!obj || !this.imageLoaded || obj._baking) return;
      obj._baking = true;
      const off = this._getBackgroundCanvas();
      if (!off) { obj._baking = false; return; }
      const self = this;
      obj.clone((clone) => {
        clone.set({
          left: obj.left,
          top: obj.top,
          originX: obj.originX || 'left',
          originY: obj.originY || 'top',
          scaleX: obj.scaleX || 1,
          scaleY: obj.scaleY || 1,
          angle: obj.angle || 0,
          visible: true,
          opacity: 1,
          shadow: null
        });
        if (clone.setSelectionStart) {
          clone.setSelectionStart(0);
          clone.setSelectionEnd(0);
        }
        const tmp = new fabric.StaticCanvas(null, {
          width: self.baseWidth,
          height: self.baseHeight,
          enableRetinaScaling: false
        });
        tmp.add(clone);
        tmp.renderAll();
        off.getContext('2d', { willReadFrequently: true }).drawImage(tmp.lowerCanvasEl, 0, 0, self.baseWidth, self.baseHeight);
        if (tmp.dispose) tmp.dispose();

        self.canvas.remove(obj);
        self.canvas.discardActiveObject();
        self._setBackgroundFromCanvas(off, () => {
          self.canvas.requestRenderAll();
          self.pushHistory();
          AppUI.onSelectionChanged(null);
          AppUI.refreshDetectedList();
          obj._baking = false;
        });
      }, ['name', 'autoCommit', 'ocrBox', 'ocrConfidence']);
    },

    bakeActiveText() {
      const obj = this.getActiveText();
      if (!obj) { AppUI.toast('Select a text layer first.', 'error'); return; }
      this.bakeTextObject(obj);
      AppUI.toast('Text applied to image.', 'success');
    },

    replaceTextInRegion(bounds) {
      if (!this.imageLoaded) { AppUI.toast('Open an image first.', 'error'); return; }
      const left = Math.max(0, Math.round(bounds.left));
      const top = Math.max(0, Math.round(bounds.top));
      const width = Math.min(this.baseWidth - left, Math.round(bounds.width));
      const height = Math.min(this.baseHeight - top, Math.round(bounds.height));
      if (width < 12 || height < 12) { AppUI.toast('Drag a larger box over the text.', 'error'); return; }

      const source = this._getBackgroundCanvas();
      if (!source) { AppUI.toast('Could not read the image background.', 'error'); return; }
      AppUI.showLoading('Detecting text...');

      const crop = document.createElement('canvas');
      crop.width = width;
      crop.height = height;
      crop.getContext('2d').drawImage(source, left, top, width, height, 0, 0, width, height);

      (async () => {
        let detected = '';
        try {
          if (window.Tesseract) {
            const res = await Tesseract.recognize(crop.toDataURL('image/png'), 'eng');
            detected = (res && res.data && res.data.text ? res.data.text : '').trim().replace(/\s+/g, ' ');
          }
        } catch (e) { detected = ''; }

        const colors = this._sampleRegionColors(source, left, top, width, height);
        const rx = Math.max(0, left - 2);
        const ry = Math.max(0, top - 2);
        const rx1 = Math.min(this.baseWidth, left + width + 2);
        const ry1 = Math.min(this.baseHeight, top + height + 2);
        let off = await this._inpaintRegions([{ left: rx, top: ry, width: rx1 - rx, height: ry1 - ry }], 1);
        if (!off) {
          off = source;
          this._removeTextFromRegion(off, rx, ry, rx1 - rx, ry1 - ry, colors);
        }
        const style = this._estimateTextStyle(source, detected || 'Edit this text', width, height, colors);
        this._setBackgroundFromCanvas(off, () => {
          const t = this._newReplacementText({
            text: detected || 'Edit this text',
            left: left,
            top: top,
            width: width,
            height: height,
            fill: colors.textColor,
            fontFamily: style.fontFamily,
            fontWeight: style.fontWeight,
            fontSize: style.fontSize,
            name: 'replace-' + Date.now()
          });
          this._fitTextToBox(t, { left: left, top: top, width: width, height: height });
          this.canvas.add(t);
          this.canvas.setActiveObject(t);
          t.enterEditing();
          const end = String(t.text || '').length;
          t.setSelectionStart(end);
          t.setSelectionEnd(end);
          if (t.hiddenTextarea) t.hiddenTextarea.focus();
          this.canvas.requestRenderAll();
          this.pushHistory();
          AppUI.hideLoading();
          AppUI.onSelectionChanged(t);
          AppUI.refreshDetectedList();
          AppUI.toast(detected ? 'Text detected. Edit it directly.' : 'Edit the text directly.', 'success');
        });
      })();
    },

    _getBackgroundCanvas() {
      const img = this.backgroundImage;
      if (!img || !img.getElement) return null;
      const el = img.getElement();
      const off = document.createElement('canvas');
      off.width = this.baseWidth;
      off.height = this.baseHeight;
      const ctx = off.getContext('2d', { willReadFrequently: true });
      if (img.filters && img.filters.length) {
        const tmp = new fabric.StaticCanvas(null, {
          width: this.baseWidth,
          height: this.baseHeight,
          enableRetinaScaling: false
        });
        const clone = new fabric.Image(el, {
          left: 0,
          top: 0,
          scaleX: this.baseWidth / (el.width || this.baseWidth),
          scaleY: this.baseHeight / (el.height || this.baseHeight),
          filters: img.filters.slice()
        });
        clone.applyFilters();
        tmp.setBackgroundImage(clone, () => {});
        tmp.renderAll();
        ctx.drawImage(tmp.lowerCanvasEl, 0, 0, this.baseWidth, this.baseHeight);
        if (tmp.dispose) tmp.dispose();
      } else {
        ctx.drawImage(el, 0, 0, this.baseWidth, this.baseHeight);
      }
      return off;
    },

    _setBackgroundFromCanvas(canvasEl, callback) {
      const img = new fabric.Image(canvasEl, {
        left: 0,
        top: 0,
        scaleX: 1,
        scaleY: 1,
        selectable: false,
        evented: false,
        hoverCursor: 'default',
        name: 'baseImage'
      });
      this.backgroundImage = img;
      this.adjustments = { brightness: 0, contrast: 0, saturation: 0, blur: 0 };
      AppUI.syncAdjustmentUI(this.adjustments);
      this.canvas.setBackgroundImage(img, () => {
        this.canvas.requestRenderAll();
        if (callback) callback();
      });
    },

    _isRegionUniform(canvasEl, rect, bgColor) {
      try {
        const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
        const pad = 4;
        const x = Math.max(0, Math.floor(rect.left - pad));
        const y = Math.max(0, Math.floor(rect.top - pad));
        const w = Math.max(1, Math.min(canvasEl.width - x, Math.ceil(rect.width + pad * 2)));
        const h = Math.max(1, Math.min(canvasEl.height - y, Math.ceil(rect.height + pad * 2)));
        const ix0 = Math.max(0, Math.floor(rect.left));
        const iy0 = Math.max(0, Math.floor(rect.top));
        const ix1 = Math.min(canvasEl.width, Math.ceil(rect.left + rect.width));
        const iy1 = Math.min(canvasEl.height, Math.ceil(rect.top + rect.height));
        const d = ctx.getImageData(x, y, w, h).data;
        const bg = this._parseRgb(bgColor) || [255,255,255];
        let variance = 0, n = 0;
        for (let py = 0; py < h; py += 2) {
          for (let px = 0; px < w; px += 2) {
            const ax = x + px, ay = y + py;
            if (ax >= ix0 && ax < ix1 && ay >= iy0 && ay < iy1) continue; // skip text interior
            const i = (py * w + px) * 4;
            const dr = d[i] - bg[0], dg = d[i + 1] - bg[1], db = d[i + 2] - bg[2];
            variance += dr * dr + dg * dg + db * db;
            n++;
          }
        }
        return n ? (variance / n) < 1200 : false;
      } catch (e) { return false; }
    },

    async _inpaintRegions(regions, pad) {
      const src = this._getBackgroundDataURL();
      if (!src) return null;
      try {
        const res = await fetch('/api/image/remove-text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: src, regions: regions, pad: typeof pad === 'number' ? pad : 2, radius: 3, dilate: 2 })
        });
        if (!res.ok) return null;
        const data = await res.json();
        if (!data || !data.image) return null;
        const img = await new Promise((resolve) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => resolve(null);
          im.src = data.image;
        });
        if (!img) return null;
        const off = document.createElement('canvas');
        off.width = this.baseWidth;
        off.height = this.baseHeight;
        off.getContext('2d').drawImage(img, 0, 0, this.baseWidth, this.baseHeight);
        return off;
      } catch (e) {
        return null;
      }
    },

    _parseRgb(value) {
      const str = String(value || '');
      const rgb = str.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
      if (rgb) return [parseInt(rgb[1], 10), parseInt(rgb[2], 10), parseInt(rgb[3], 10)];
      const hex = str.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
      if (!hex) return null;
      const h = hex[1].length === 3 ? hex[1].split('').map(c => c + c).join('') : hex[1];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    },

    _estimateTextStyle(canvasEl, text, width, height, colors) {
      const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
      const families = ['Arial', 'Arial Black', 'Verdana', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'Impact'];
      const weights = ['normal', 'bold'];
      const sample = String(text || 'Text');
      let best = { fontFamily: 'Arial', fontSize: Math.max(8, height), fontWeight: colors && colors.bold ? 'bold' : 'normal' };
      let bestScore = Infinity;

      families.forEach((family) => {
        weights.forEach((weight) => {
          ctx.font = weight + ' 100px ' + family;
          const base = ctx.measureText(sample);
          const baseW = Math.max(1, base.width || 1);
          const baseH = Math.max(1, (base.actualBoundingBoxAscent || 72) + (base.actualBoundingBoxDescent || 20));
          const size = Math.min(300, Math.max(6, 100 * width / baseW * 0.7 + 100 * height / baseH * 0.3));
          ctx.font = weight + ' ' + size + 'px ' + family;
          const measured = ctx.measureText(sample);
          const mw = measured.width || 1;
          const mh = Math.max(1, (measured.actualBoundingBoxAscent || size * 0.72) + (measured.actualBoundingBoxDescent || size * 0.2));
          let score = Math.abs(mw - width) * 1.2 + Math.abs(mh - height) * 1.5;
          if (family === 'Arial') score -= 2;
          if (score < bestScore) {
            bestScore = score;
            best = { fontFamily: family, fontSize: Math.round(size * 10) / 10, fontWeight: weight };
          }
        });
      });
      return best;
    },

    _removeTextFromRegion(canvasEl, x, y, w, h, colors) {
      const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
      const ix = Math.max(0, Math.floor(x));
      const iy = Math.max(0, Math.floor(y));
      const ix1 = Math.min(canvasEl.width, Math.ceil(x + w));
      const iy1 = Math.min(canvasEl.height, Math.ceil(y + h));
      const rw = Math.max(1, ix1 - ix);
      const rh = Math.max(1, iy1 - iy);
      if (rw < 4 || rh < 4) return;

      const region = ctx.getImageData(ix, iy, rw, rh);
      const data = region.data;
      const bg = this._parseRgb(colors && colors.bgColor) || [255, 255, 255];
      const text = this._parseRgb(colors && colors.textColor) || [25, 25, 25];
      const dr = text[0] - bg[0];
      const dg = text[1] - bg[1];
      const db = text[2] - bg[2];
      const dirLen = Math.sqrt(dr * dr + dg * dg + db * db) || 1;
      const top = ctx.getImageData(ix, iy, rw, 1).data;
      const bottom = ctx.getImageData(ix, iy1 - 1, rw, 1).data;
      const left = ctx.getImageData(ix, iy, 1, rh).data;
      const right = ctx.getImageData(ix1 - 1, iy, 1, rh).data;
      const est = new Float32Array(rw * rh * 3);

      for (let py = 0; py < rh; py++) {
        const fy = rh > 1 ? py / (rh - 1) : 0;
        const lx = left[py * 4], ly = left[py * 4 + 1], lz = left[py * 4 + 2];
        const rx = right[py * 4], ry = right[py * 4 + 1], rz = right[py * 4 + 2];
        for (let px = 0; px < rw; px++) {
          const fx = rw > 1 ? px / (rw - 1) : 0;
          const ei = (py * rw + px) * 3;
          const ti = px * 4;
          const vr = top[ti] * (1 - fy) + bottom[ti] * fy;
          const vg = top[ti + 1] * (1 - fy) + bottom[ti + 1] * fy;
          const vb = top[ti + 2] * (1 - fy) + bottom[ti + 2] * fy;
          const hr = lx * (1 - fx) + rx * fx;
          const hg = ly * (1 - fx) + ry * fx;
          const hb = lz * (1 - fx) + rz * fx;
          const vw = rw >= rh ? 0.78 : 0.55;
          est[ei] = vr * vw + hr * (1 - vw);
          est[ei + 1] = vg * vw + hg * (1 - vw);
          est[ei + 2] = vb * vw + hb * (1 - vw);
        }
      }

      const mask = new Uint8Array(rw * rh);
      for (let py = 0; py < rh; py++) {
        for (let px = 0; px < rw; px++) {
          const mi = py * rw + px;
          const di = mi * 4;
          const ei = mi * 3;
          const er = est[ei], eg = est[ei + 1], eb = est[ei + 2];
          const proj = ((data[di] - er) * dr + (data[di + 1] - eg) * dg + (data[di + 2] - eb) * db) / dirLen;
          const strength = proj / dirLen;
          const dist = Math.sqrt(
            Math.pow(data[di] - er, 2) +
            Math.pow(data[di + 1] - eg, 2) +
            Math.pow(data[di + 2] - eb, 2)
          );
          const lum = 0.299 * data[di] + 0.587 * data[di + 1] + 0.114 * data[di + 2];
          const elum = 0.299 * er + 0.587 * eg + 0.114 * eb;
          const contrast = Math.abs(lum - elum);
          if (strength > 0.12 && (dist > 10 || contrast > 12)) mask[mi] = 1;
          else if (contrast > 26 && strength > 0.05) mask[mi] = 1;
        }
      }

      const expanded = new Uint8Array(mask);
      const dilate = Math.max(1, Math.min(2, Math.round(rh / 18)));
      for (let py = 0; py < rh; py++) {
        for (let px = 0; px < rw; px++) {
          if (!mask[py * rw + px]) continue;
          for (let dy = -dilate; dy <= dilate; dy++) {
            for (let dx = -dilate; dx <= dilate; dx++) {
              const nx = px + dx;
              const ny = py + dy;
              if (nx >= 0 && ny >= 0 && nx < rw && ny < rh) expanded[ny * rw + nx] = 1;
            }
          }
        }
      }

      const filled = new Uint8ClampedArray(data);
      for (let py = 0; py < rh; py++) {
        for (let px = 0; px < rw; px++) {
          const mi = py * rw + px;
          if (!expanded[mi]) continue;
          const ei = mi * 3;
          let rr = 0, rg = 0, rb = 0, count = 0;
          for (let radius = 1; radius <= 8 && !count; radius++) {
            for (let dy = -radius; dy <= radius; dy++) {
              for (let dx = -radius; dx <= radius; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
                const nx = px + dx;
                const ny = py + dy;
                if (nx < 0 || ny < 0 || nx >= rw || ny >= rh) continue;
                const ni = ny * rw + nx;
                if (expanded[ni]) continue;
                const ndi = ni * 4;
                const nei = ni * 3;
                rr += data[ndi] - est[nei];
                rg += data[ndi + 1] - est[nei + 1];
                rb += data[ndi + 2] - est[nei + 2];
                count++;
              }
            }
          }
          const di = mi * 4;
          const detail = count ? 0.45 / count : 0;
          filled[di] = est[ei] + rr * detail;
          filled[di + 1] = est[ei + 1] + rg * detail;
          filled[di + 2] = est[ei + 2] + rb * detail;
          filled[di + 3] = data[di + 3];
        }
      }

      for (let i = 0; i < data.length; i++) data[i] = filled[i];
      ctx.putImageData(region, ix, iy);
    },

    _fillRegionUsingBorders(canvasEl, x, y, w, h) {
      const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
      const ix = Math.max(0, Math.floor(x));
      const iy = Math.max(0, Math.floor(y));
      const ix1 = Math.min(canvasEl.width, Math.ceil(x + w));
      const iy1 = Math.min(canvasEl.height, Math.ceil(y + h));
      const rw = Math.max(1, ix1 - ix);
      const rh = Math.max(1, iy1 - iy);
      const candidates = [
        { x: ix, y: iy - rh - 4 },
        { x: ix, y: iy1 + 4 },
        { x: ix - rw - 4, y: iy },
        { x: ix1 + 4, y: iy }
      ];
      let best = null;
      let bestScore = Infinity;
      for (const c of candidates) {
        if (c.x < 0 || c.y < 0 || c.x + rw > canvasEl.width || c.y + rh > canvasEl.height) continue;
        const d = ctx.getImageData(c.x, c.y, rw, rh).data;
        let sum = 0;
        let sum2 = 0;
        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          sum += lum;
          sum2 += lum * lum;
        }
        const n = rw * rh;
        const variance = sum2 / n - Math.pow(sum / n, 2);
        if (variance < bestScore) { bestScore = variance; best = c; }
      }
      if (best) {
        const src = ctx.getImageData(best.x, best.y, rw, rh);
        const dst = ctx.getImageData(ix, iy, rw, rh);
        const sd = src.data;
        const dd = dst.data;
        const feather = Math.min(4, Math.floor(Math.min(rw, rh) / 3));
        for (let py = 0; py < rh; py++) {
          for (let px = 0; px < rw; px++) {
            const i = (py * rw + px) * 4;
            const edge = Math.min(px, py, rw - 1 - px, rh - 1 - py);
            const a = feather > 0 ? Math.min(1, edge / feather) : 1;
            dd[i] = dd[i] * (1 - a) + sd[i] * a;
            dd[i + 1] = dd[i + 1] * (1 - a) + sd[i + 1] * a;
            dd[i + 2] = dd[i + 2] * (1 - a) + sd[i + 2] * a;
            dd[i + 3] = 255;
          }
        }
        ctx.putImageData(dst, ix, iy);
        return;
      }
      const region = ctx.getImageData(ix, iy, rw, rh);
      const data = region.data;
      const gx = Math.max(0, ix - 1);
      const gy = Math.max(0, iy - 1);
      const gx1 = Math.min(canvasEl.width, ix1 + 1);
      const gy1 = Math.min(canvasEl.height, iy1 + 1);
      const wide = ctx.getImageData(gx, gy, gx1 - gx, gy1 - gy);
      const wd = wide.data;
      const ww = gx1 - gx;
      const at = (ax, ay) => {
        const px = Math.min(Math.max(ax, gx), gx1 - 1);
        const py = Math.min(Math.max(ay, gy), gy1 - 1);
        const i = ((py - gy) * ww + (px - gx)) * 4;
        return [wd[i], wd[i + 1], wd[i + 2]];
      };
      let verticalCost = 0;
      let horizontalCost = 0;
      for (let px = 0; px < rw; px++) {
        const t = at(ix + px, iy - 1);
        const b = at(ix + px, iy1);
        verticalCost += Math.abs(t[0] - b[0]) + Math.abs(t[1] - b[1]) + Math.abs(t[2] - b[2]);
      }
      for (let py = 0; py < rh; py++) {
        const l = at(ix - 1, iy + py);
        const r = at(ix1, iy + py);
        horizontalCost += Math.abs(l[0] - r[0]) + Math.abs(l[1] - r[1]) + Math.abs(l[2] - r[2]);
      }
      const useVertical = verticalCost <= horizontalCost;
      for (let py = 0; py < rh; py++) {
        for (let px = 0; px < rw; px++) {
          let c;
          if (useVertical) {
            const t = at(ix + px, iy - 1);
            const b = at(ix + px, iy1);
            const f = rh > 1 ? py / (rh - 1) : 0;
            c = [t[0] + (b[0] - t[0]) * f, t[1] + (b[1] - t[1]) * f, t[2] + (b[2] - t[2]) * f];
          } else {
            const l = at(ix - 1, iy + py);
            const r = at(ix1, iy + py);
            const f = rw > 1 ? px / (rw - 1) : 0;
            c = [l[0] + (r[0] - l[0]) * f, l[1] + (r[1] - l[1]) * f, l[2] + (r[2] - l[2]) * f];
          }
          const i = (py * rw + px) * 4;
          data[i] = c[0];
          data[i + 1] = c[1];
          data[i + 2] = c[2];
          data[i + 3] = 255;
        }
      }
      ctx.putImageData(region, ix, iy);
    },

    _sampleRegionColors(canvasEl, x, y, w, h) {
      const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
      const pad = 6;
      const x0 = Math.max(0, Math.floor(x - pad));
      const y0 = Math.max(0, Math.floor(y - pad));
      const x1 = Math.min(canvasEl.width, Math.ceil(x + w + pad));
      const y1 = Math.min(canvasEl.height, Math.ceil(y + h + pad));
      const ix0 = Math.max(0, Math.floor(x));
      const iy0 = Math.max(0, Math.floor(y));
      const ix1 = Math.min(canvasEl.width, Math.ceil(x + w));
      const iy1 = Math.min(canvasEl.height, Math.ceil(y + h));
      let br = 0, bg = 0, bb = 0, count = 0;
      const ring = ctx.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
      const rw = x1 - x0;
      for (let py = 0; py < y1 - y0; py++) {
        for (let px = 0; px < rw; px++) {
          const ax = x0 + px;
          const ay = y0 + py;
          if (ax >= ix0 && ax < ix1 && ay >= iy0 && ay < iy1) continue;
          const i = (py * rw + px) * 4;
          br += ring.data[i]; bg += ring.data[i + 1]; bb += ring.data[i + 2]; count++;
        }
      }
      const bgR = count ? Math.round(br / count) : 255;
      const bgG = count ? Math.round(bg / count) : 255;
      const bgB = count ? Math.round(bb / count) : 255;
      const bgColor = 'rgb(' + bgR + ',' + bgG + ',' + bgB + ')';
      const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
      const darkText = bgLum >= 128;
      const inner = ctx.getImageData(ix0, iy0, Math.max(1, ix1 - ix0), Math.max(1, iy1 - iy0));
      const id = inner.data;
      let sum = 0, hits = 0, tr = 0, tg = 0, tb = 0;
      for (let i = 0; i < id.length; i += 4) sum += 0.299 * id[i] + 0.587 * id[i + 1] + 0.114 * id[i + 2];
      const avg = sum / Math.max(1, id.length / 4);
      const threshold = darkText ? avg - 18 : avg + 18;
      for (let i = 0; i < id.length; i += 4) {
        const lum = 0.299 * id[i] + 0.587 * id[i + 1] + 0.114 * id[i + 2];
        if (darkText ? lum < threshold : lum > threshold) {
          hits++;
          tr += id[i]; tg += id[i + 1]; tb += id[i + 2];
        }
      }
      const textColor = hits ? 'rgb(' + Math.round(tr / hits) + ',' + Math.round(tg / hits) + ',' + Math.round(tb / hits) + ')' : (darkText ? '#222222' : '#ffffff');
      const bold = hits / Math.max(1, id.length / 4) > 0.18;
      return { bgColor: bgColor, textColor: textColor, bold: bold };
    },

    /* ---------- Events ---------- */
    _bindCanvasEvents() {
      const self = this;
      this.canvas.on('selection:created', (e) => AppUI.onSelectionChanged(e.selected ? e.selected[0] : null));
      this.canvas.on('selection:updated', (e) => AppUI.onSelectionChanged(e.selected ? e.selected[0] : null));
      this.canvas.on('selection:cleared', () => AppUI.onSelectionChanged(null));
      this.canvas.on('object:modified', () => { self.pushHistory(); AppUI.onSelectionChanged(self.getActiveText()); });
      this.canvas.on('text:changed', () => { AppUI.onSelectionChanged(self.getActiveText()); self.pushHistoryDebounced(); });
      this.canvas.on('text:editing:entered', () => AppUI.onSelectionChanged(self.getActiveText()));
      this.canvas.on('text:editing:exited', (e) => {
        const target = e && e.target;
        if (target && target.autoCommit) setTimeout(() => self.bakeTextObject(target), 0);
        else self.pushHistory();
      });

      this.canvas.on('mouse:down', (opt) => {
        if (opt.target && opt.target.ocrWord) {
          self.activateDetectedWord(opt.target, opt.e);
          return;
        }
        if (opt.target && opt.target.autoCommit && opt.target.type === 'i-text' && !opt.target.isEditing) {
          const t = opt.target;
          self.canvas.setActiveObject(t);
          t.enterEditing();
          let caret = String(t.text || '').length;
          if (opt.e && t.ocrBox && t.ocrBox.width > 0) {
            const p = self.canvas.getPointer(opt.e);
            caret = self._caretIndexFor(t, (p.x - (t.ocrBox.left || 0)) / t.ocrBox.width);
          }
          t.setSelectionStart(caret);
          t.setSelectionEnd(caret);
          if (t.hiddenTextarea) t.hiddenTextarea.focus();
          self.canvas.requestRenderAll();
          AppUI.onSelectionChanged(t);
          return;
        }
        if (self.activeTool === 'add-text') {
          if (opt.target) return;
          const pointer = self.canvas.getPointer(opt.e);
          self.addText({ left: pointer.x, top: pointer.y, originX: 'left', originY: 'top', text: 'Type here' });
          return;
        }
        if (self.activeTool !== 'edit-text' || opt.target) return;
        const pointer = self.canvas.getPointer(opt.e);
        self._replaceStart = { x: pointer.x, y: pointer.y };
        const rect = new fabric.Rect({
          left: pointer.x,
          top: pointer.y,
          width: 1,
          height: 1,
          fill: 'rgba(216,174,184,0.18)',
          stroke: '#C88E9C',
          strokeWidth: 1,
          strokeDashArray: [5, 5],
          selectable: false,
          evented: false,
          hoverCursor: 'crosshair'
        });
        self._replaceRect = rect;
        self.canvas.add(rect);
        self.canvas.requestRenderAll();
      });

      this.canvas.on('mouse:move', (opt) => {
        if (!self._replaceRect || !self._replaceStart) return;
        const pointer = self.canvas.getPointer(opt.e);
        const rect = self._replaceRect;
        rect.set({
          left: Math.min(self._replaceStart.x, pointer.x),
          top: Math.min(self._replaceStart.y, pointer.y),
          width: Math.abs(pointer.x - self._replaceStart.x),
          height: Math.abs(pointer.y - self._replaceStart.y)
        });
        rect.setCoords();
        self.canvas.requestRenderAll();
      });

      this.canvas.on('mouse:up', (opt) => {
        if (!self._replaceRect || !self._replaceStart) return;
        const rect = self._replaceRect;
        const bounds = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
        self.canvas.remove(rect);
        self._replaceRect = null;
        self._replaceStart = null;
        self.canvas.requestRenderAll();
        if (bounds.width >= 12 && bounds.height >= 12) {
          self.replaceTextInRegion(bounds);
        } else {
          AppUI.toast('Drag over the text you want to replace.', 'error');
        }
      });
    },

    _bindStampEvents() {
      const self = this;
      const dom = this._stampDom();
      const outside = (e) => {
        if (!self.stampEdit) return;
        if (dom.overlay.contains(e.target)) return;
        self.commitStampEdit();
      };
      document.addEventListener('mousedown', outside, true);
      document.addEventListener('touchstart', outside, { capture: true, passive: true });

      dom.canvas.addEventListener('mousedown', (e) => {
        if (!self.stampEdit) return;
        e.stopPropagation();
        e.preventDefault();
        const rect = dom.canvas.getBoundingClientRect();
        const localX = (e.clientX - rect.left) / Math.max(0.01, self.zoom);
        const positions = self.stampEdit.positions;
        let best = 0;
        let bestDist = Infinity;
        positions.forEach((px, i) => {
          const d = Math.abs(px - localX);
          if (d < bestDist) { bestDist = d; best = i; }
        });
        self.stampEdit.caret = best;
        self._renderStampEdit();
        dom.input.focus();
      });

      const insertStampText = (value) => {
        if (!self.stampEdit || !value) return;
        const arr = Array.from(self.stampEdit.text);
        const chars = Array.from(String(value));
        arr.splice(self.stampEdit.caret, 0, ...chars);
        self.stampEdit.text = arr.join('');
        self.stampEdit.caret += chars.length;
        self._renderStampEdit();
        dom.input.focus();
      };
      dom.input.addEventListener('input', () => {
        if (!self.stampEdit) return;
        const value = dom.input.value || '';
        if (value.length) {
          insertStampText(value);
        }
        dom.input.value = '';
      });
      if (dom.rupeeBtn && !dom.rupeeBtn._bound) {
        dom.rupeeBtn._bound = true;
        dom.rupeeBtn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); insertStampText('₹'); });
      }
    },

    _bindKeyboard() {
      const self = this;
      document.addEventListener('keydown', (e) => {
        if (self.stampEdit) {
          const s = self.stampEdit;
          const chars = () => Array.from(s.text);
          if (e.key === 'Escape') { e.preventDefault(); self.cancelStampEdit(); return; }
          if (e.key === 'Enter') { e.preventDefault(); self.commitStampEdit(); return; }
          if (e.key === 'Backspace') {
            e.preventDefault();
            if (s.caret > 0) {
              const arr = chars();
              arr.splice(s.caret - 1, 1);
              s.text = arr.join('');
              s.caret--;
              self._renderStampEdit();
            }
            return;
          }
          if (e.key === 'Delete') {
            e.preventDefault();
            const arr = chars();
            if (s.caret < arr.length) {
              arr.splice(s.caret, 1);
              s.text = arr.join('');
              self._renderStampEdit();
            }
            return;
          }
          if (e.key === 'ArrowLeft') { e.preventDefault(); self._moveStampCaret(-1); return; }
          if (e.key === 'ArrowRight') { e.preventDefault(); self._moveStampCaret(1); return; }
          if (e.key === 'Home') { e.preventDefault(); s.caret = 0; self._renderStampEdit(); return; }
          if (e.key === 'End') { e.preventDefault(); s.caret = chars().length; self._renderStampEdit(); return; }
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key.length === 1) {
            e.preventDefault();
            const arr = chars();
            arr.splice(s.caret, 0, e.key);
            s.text = arr.join('');
            s.caret++;
            self._renderStampEdit();
          }
          return;
        }
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
        if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); self.undo(); }
        if ((e.ctrlKey && e.key.toLowerCase() === 'y') || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'z')) { e.preventDefault(); self.redo(); }
        if ((e.key === 'Delete' || e.key === 'Backspace') && self.getActiveText() && !self.getActiveText().isEditing) {
          e.preventDefault(); self.deleteActive();
        }
        if (e.key === 'Escape') { self.canvas.discardActiveObject(); self.canvas.requestRenderAll(); }
      }, true);
    }
  };

  window.Editor = Editor;
})();
