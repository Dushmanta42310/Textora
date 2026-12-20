/**
 * ocr.js
 * Handles communication with the Flask OCR endpoint and maps results to canvas text layers.
 */
(function () {
  'use strict';

  function mapWord(w) {
    const bbox = w.bbox || {
      x0: w.left || 0,
      y0: w.top || 0,
      x1: (w.left || 0) + (w.width || 0),
      y1: (w.top || 0) + (w.height || 0)
    };
    let symbols = null;
    if (Array.isArray(w.symbols) && w.symbols.length) {
      symbols = w.symbols
        .filter(s => s && s.text != null && String(s.text).trim() !== '' && s.bbox)
        .map(s => ({
          text: s.text,
          left: s.bbox.x0,
          top: s.bbox.y0,
          width: Math.max(1, s.bbox.x1 - s.bbox.x0),
          height: Math.max(1, s.bbox.y1 - s.bbox.y0),
          baseline: s.baseline ? (s.baseline.y0 + s.baseline.y1) / 2 : null,
          confidence: s.confidence || 0
        }));
    }
    // Keep OCR word text as source of truth; only fill from symbols when missing.
    let text = String(w.text || '').trim();
    if (!text && symbols && symbols.length) {
      text = symbols.map(s => String(s.text || '')).join('').trim();
    }
    // If Tesseract missed a leading currency/special symbol but symbols captured it, prefer symbols text.
    if (symbols && symbols.length) {
      const symText = symbols.map(s => String(s.text || '')).join('').trim();
      if (symText && symText !== text) {
        const hasSpecial = /[^\w\s]/.test(symText);
        if (hasSpecial && !/[^\w\s]/.test(text)) text = symText;
      }
    }
    const baseline = w.baseline ? (w.baseline.y0 + w.baseline.y1) / 2 : bbox.y1 - 2;
    return {
      text: text,
      left: bbox.x0,
      top: bbox.y0,
      width: Math.max(1, bbox.x1 - bbox.x0),
      height: Math.max(1, bbox.y1 - bbox.y0),
      confidence: Number(w.confidence) || 0,
      symbols: symbols && symbols.length ? symbols : null,
      baseline: baseline,
      fontKey: [w.font_id, w.font_name, w.font_size, !!w.is_bold, !!w.is_italic].join('|'),
      fontName: w.font_name || '',
      fontSize: w.font_size || 0,
      bold: !!w.is_bold,
      italic: !!w.is_italic,
      serif: !!w.is_serif,
      monospace: !!w.is_monospace
    };
  }

  const OCR = {
    lastResults: [],

    async detectText(options) {
      if (!window.Editor || !Editor.imageLoaded) { AppUI.toast('Open an image first.', 'error'); return; }
      if (this.busy) return;
      this.busy = true;
      const auto = !!(options && options.auto);
      const btn = document.getElementById('btnRunOcr');
      const topBtn = document.getElementById('btnScanTop');
      const scanBtn = auto ? topBtn : btn;
      AppUI.showLoading('Scanning the whole image for text...');
      if (btn) btn.disabled = true;
      if (topBtn) topBtn.disabled = true;
      try {
        if (window.Tesseract) {
          const dataUrl = Editor._getBackgroundDataURL();
          const res = await Tesseract.recognize(dataUrl, 'eng');
          let words = (res && res.data && Array.isArray(res.data.words)) ? res.data.words : [];
          if (!words.length && res && res.data && Array.isArray(res.data.blocks)) {
            res.data.blocks.forEach(block => {
              (block.paragraphs || []).forEach(paragraph => {
                (paragraph.lines || []).forEach(line => {
                  (line.words || []).forEach(word => words.push(word));
                });
              });
            });
          }
          const items = words
            .map(mapWord)
            .filter(w => {
              if (!w || !w.text) return false;
              const conf = Number(w.confidence) || 0;
              const isSymbol = /[^\p{L}\p{N}\s]/u.test(w.text);
              // keep symbols/special chars even when OCR confidence is low
              if (conf < 5 && w.text.length <= 1 && !isSymbol) return false;
              if (w.width < 2 || w.height < 3) return false;
              return true;
            });

          // Add standalone special-char symbols that Tesseract didn't include as words.
          const rawSymbols = (res && res.data && Array.isArray(res.data.symbols)) ? res.data.symbols : [];
          const overlaps = (a, b) => {
            const ax2 = a.left + a.width, ay2 = a.top + a.height;
            const bx2 = b.left + b.width, by2 = b.top + b.height;
            const ix = Math.max(0, Math.min(ax2, bx2) - Math.max(a.left, b.left));
            const iy = Math.max(0, Math.min(ay2, by2) - Math.max(a.top, b.top));
            return (ix * iy) > Math.min(a.width * a.height, b.width * b.height) * 0.35;
          };
          rawSymbols.forEach(sym => {
            const t = String((sym && sym.text) || '').trim();
            if (!t || !/[^\p{L}\p{N}\s]/u.test(t)) return;
            const b = sym.bbox || {};
            const item = {
              text: t,
              left: Number(b.x0 || 0), top: Number(b.y0 || 0),
              width: Math.max(1, Number(b.x1 || 0) - Number(b.x0 || 0)),
              height: Math.max(1, Number(b.y1 || 0) - Number(b.y0 || 0)),
              confidence: Number(sym.confidence) || 0,
              symbols: null, baseline: null,
              fontKey: 'sym||0|false|false', fontName: '', fontSize: 0,
              bold: false, italic: false, serif: false, monospace: false
            };
            if (item.width < 2 || item.height < 3) return;
            if (items.some(w => overlaps(w, item))) return;
            items.push(item);
          });
          this.lastResults = items;
          this.renderResults(items, auto);
          if (!auto) {
            if (items.length === 0) AppUI.toast('No text detected in this image.', 'error');
            else AppUI.toast('Detected ' + items.length + ' word(s). Click one to edit.', 'success');
          }
          return;
        }

        // fallback to backend if Tesseract.js is unavailable
        const imageData = Editor._getBackgroundDataURL();
        const payload = { image: imageData, filename: Editor.currentFileName || 'image' };
        const res = await fetch('/api/ocr/detect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res.ok) {
          let msg = 'OCR request failed (' + res.status + ')';
          try { const err = await res.json(); msg = err.error || msg; } catch (e) {}
          throw new Error(msg);
        }
        const data = await res.json();
        const items = (Array.isArray(data.regions) ? data.regions : []).map(mapWord);
        this.lastResults = items;
        this.renderResults(items, auto);
        if (!auto) {
          if (items.length === 0) AppUI.toast('No text detected in this image.', 'error');
          else AppUI.toast('Detected ' + items.length + ' word(s). Click one to edit.', 'success');
        }
      } catch (err) {
        console.error(err);
        const msg = (err && err.message) ? err.message : 'Text detection failed.';
        if (!auto) {
          if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
            AppUI.toast('Could not reach the backend. Start the Flask server to use OCR (see README).', 'error');
          } else {
            AppUI.toast(msg, 'error');
          }
        }
        AppUI.setOcrNote('Scan unavailable: ' + msg);
      } finally {
        this.busy = false;
        AppUI.hideLoading();
        if (scanBtn) scanBtn.disabled = false;
        if (btn && btn !== scanBtn) btn.disabled = false;
        if (topBtn && topBtn !== scanBtn) topBtn.disabled = false;
      }
    },

    renderResults(items, auto) {
      Editor.createDetectedTexts(items, { silent: !!auto });
    },

    getDetectedObjects() {
      if (!Editor || !Editor.canvas) return [];
      return Editor.canvas.getObjects().filter(o => (o.type === 'i-text' || o.type === 'textbox') && o.name && String(o.name).indexOf('ocr-') === 0);
    }
  };

  window.OCR = OCR;
})();
