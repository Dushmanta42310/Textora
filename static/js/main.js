/**
 * main.js
 * App bootstrap, UI state helpers, and glue between modules.
 */
(function () {
  'use strict';

  const AppUI = {
    toast(msg, type) {
      const container = document.getElementById('toastContainer');
      const el = document.createElement('div');
      el.className = 'toast ' + (type || '');
      el.textContent = msg;
      container.appendChild(el);
      setTimeout(() => { el.remove(); }, 3400);
    },

    showLoading(text) {
      document.getElementById('loadingText').textContent = text || 'Processing...';
      document.getElementById('loadingOverlay').classList.add('visible');
    },
    hideLoading() {
      document.getElementById('loadingOverlay').classList.remove('visible');
    },

    onImageLoaded(info) {
      document.getElementById('dropOverlay').classList.add('hidden');
      document.getElementById('canvasStage').classList.add('visible');
      const meta = info.name + '  ·  ' + info.width + ' × ' + info.height + ' px';
      document.getElementById('imageMeta').textContent = meta;
      document.getElementById('btnDownload').disabled = false;
      document.getElementById('canvasHint').textContent = 'Scanning text... click any highlighted word, then Backspace or type.';
      Editor.zoomFit();
      this.refreshDetectedList();
      this.updateHistoryButtons(false, false);
      window.OCR && OCR.detectText({ auto: true });
    },

    onZoomChanged(zoom) {
      document.getElementById('zoomLabel').textContent = Math.round(zoom * 100) + '%';
    },

    onToolChanged(tool) {
      // left tool buttons
      document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-tool') === tool);
      });
      // bottom tool buttons
      document.querySelectorAll('.bottom-tool[data-tool]').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-tool') === tool);
      });
      const labels = {
        'select': ['Select mode', 'Click a highlighted word to place the caret, then Backspace or type.'],
        'edit-text': ['Edit Text mode', 'Click a scanned word to edit characters, or drag a box to scan a region.'],
        'add-text': ['Add Text mode', 'Click anywhere on the image to place new text.'],
        'remove-text': ['Remove Text mode', 'Select a text region and press Delete, or use removal tools (Phase 6).']
      };
      const l = labels[tool] || labels.select;
      document.getElementById('modePill').textContent = l[0];
      document.getElementById('canvasHint').textContent = l[1];
    },

    onSelectionChanged(obj) {
      const isText = obj && (obj.type === 'i-text' || obj.type === 'textbox' || obj.type === 'text');
      this._setPropEnabled(isText);

      if (!isText) {
        document.getElementById('propSubtitle').textContent = obj ? 'Selected object (not text)' : 'Select a text layer to edit';
        if (!obj) {
          document.getElementById('propText').value = '';
        }
        this._syncAlignButtons('left');
        this._syncStyleButtons(null);
        this.updateDetectedActive(null);
        return;
      }

      document.getElementById('propSubtitle').textContent = 'Editing text layer';
      document.getElementById('propText').value = obj.text || '';
      document.getElementById('propFontFamily').value = obj.fontFamily || 'DM Sans';
      // If font isn't in list, add it temporarily
      this._ensureFontOption(obj.fontFamily);
      document.getElementById('propFontSize').value = Math.round(obj.fontSize || 32);
      const fill = this._normalizeColor(obj.fill || '#222222');
      document.getElementById('propColor').value = fill;
      document.getElementById('propColorHex').value = fill;
      document.getElementById('propPosX').value = Math.round(obj.left || 0);
      document.getElementById('propPosY').value = Math.round(obj.top || 0);
      const angle = Math.round(obj.angle || 0);
      document.getElementById('propRotation').value = angle;
      document.getElementById('valRotation').textContent = angle + '°';

      this._syncAlignButtons(obj.textAlign || 'left');
      this._syncStyleButtons(obj);
      this.updateDetectedActive(obj.name || null);
    },

    _setPropEnabled(enabled) {
      const ids = ['propText','propFontFamily','propFontSize','propColor','propColorHex','propBold','propItalic','propUnderline','alignLeft','alignCenter','alignRight','propPosX','propPosY','propRotation','btnDuplicateLayer','btnDeleteLayer','btnApplyText'];
      ids.forEach(id => { const el = document.getElementById(id); if (el) el.disabled = !enabled; });
    },

    _syncAlignButtons(align) {
      document.querySelectorAll('.align-btn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-align') === align);
      });
    },
    _syncStyleButtons(obj) {
      document.getElementById('propBold').classList.toggle('active', !!obj && (obj.fontWeight === 'bold' || obj.fontWeight === '700'));
      document.getElementById('propItalic').classList.toggle('active', !!obj && obj.fontStyle === 'italic');
      document.getElementById('propUnderline').classList.toggle('active', !!obj && !!obj.underline);
    },

    _ensureFontOption(font) {
      if (!font) return;
      const sel = document.getElementById('propFontFamily');
      const exists = Array.from(sel.options).some(o => o.value.toLowerCase() === font.toLowerCase());
      if (!exists) {
        const opt = document.createElement('option');
        opt.value = font;
        opt.textContent = font + ' (detected)';
        sel.appendChild(opt);
      }
      sel.value = font;
    },

    _normalizeColor(color) {
      if (typeof color !== 'string') return '#222222';
      if (/^#[0-9a-fA-F]{6}$/.test(color)) return color;
      if (/^#[0-9a-fA-F]{3}$/.test(color)) {
        return '#' + color[1]+color[1]+color[2]+color[2]+color[3]+color[3];
      }
      // try to parse rgb()
      const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
      if (m) {
        const toHex = (n) => ('0' + parseInt(n,10).toString(16)).slice(-2);
        return '#' + toHex(m[1]) + toHex(m[2]) + toHex(m[3]);
      }
      return '#222222';
    },

    syncAdjustmentUI(adj) {
      document.getElementById('adjBrightness').value = adj.brightness;
      document.getElementById('valBrightness').textContent = adj.brightness;
      document.getElementById('adjContrast').value = adj.contrast;
      document.getElementById('valContrast').textContent = adj.contrast;
      document.getElementById('adjSaturation').value = adj.saturation;
      document.getElementById('valSaturation').textContent = adj.saturation;
      document.getElementById('adjBlur').value = adj.blur;
      document.getElementById('valBlur').textContent = adj.blur;
    },

    updateHistoryButtons(canUndo, canRedo) {
      document.getElementById('btnUndo').disabled = !canUndo;
      document.getElementById('btnRedo').disabled = !canRedo;
    },

    openDownloadModal() {
      if (!Editor.imageLoaded) { this.toast('No image to download.', 'error'); return; }
      const modal = document.getElementById('downloadModal');
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
    },

    refreshDetectedList() {
      const list = document.getElementById('detectedList');
      const hits = Editor.canvas ? Editor.canvas.getObjects().filter(o => o.name && String(o.name).startsWith('ocr-hit-')) : [];
      const objects = Editor.canvas ? Editor.canvas.getObjects().filter(o => o.type === 'i-text' || o.type === 'textbox') : [];
      const items = hits.length ? hits : objects;
      list.innerHTML = '';
      if (items.length === 0) {
        const li = document.createElement('li');
        li.className = 'detected-empty';
        li.textContent = 'No detected text yet. Run text detection.';
        list.appendChild(li);
      } else {
        items.forEach((obj, i) => {
          const li = document.createElement('li');
          li.className = 'detected-item';
          li.dataset.name = obj.name || '';
          const raw = obj.ocrWord ? obj.ocrWord.text : (obj.text || '');
          const label = String(raw || '').trim().replace(/\s+/g, ' ');
          li.textContent = (label.length > 40 ? label.slice(0, 40) + '.' : label) || ('Text ' + (i + 1));
          li.title = String(raw || '').trim();
          li.addEventListener('click', () => {
            if (obj.ocrWord) Editor.activateDetectedWord(obj);
            else Editor.selectObjectByName(obj.name);
          });
          list.appendChild(li);
        });
      }
      this.updateDetectedCount(items.length);
    },

    updateDetectedCount(n) {
      let count = 0;
      if (typeof n === 'number') count = n;
      else if (Editor.canvas) {
        const hits = Editor.canvas.getObjects().filter(o => o.name && String(o.name).startsWith('ocr-hit-')).length;
        count = hits || Editor.canvas.getObjects().filter(o => o.type === 'i-text' || o.type === 'textbox').length;
      }
      document.getElementById('detectedCount').textContent = String(count);
    },

    updateDetectedActive(name) {
      document.querySelectorAll('.detected-item').forEach(item => {
        item.classList.toggle('active', name && item.dataset.name === name);
      });
    },

    setOcrNote(msg) {
      document.getElementById('ocrNote').textContent = msg;
    }
  };

  window.AppUI = AppUI;

  function bindFileInput() {
    const input = document.getElementById('fileInput');
    input.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) Editor.loadImageFromFile(file);
      input.value = '';
    });
  }

  function bindDragDrop() {
    const viewport = document.getElementById('canvasViewport');
    const overlay = document.getElementById('dropOverlay');

    const prevent = (e) => { e.preventDefault(); e.stopPropagation(); };
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(evt => {
      viewport.addEventListener(evt, prevent);
      overlay.addEventListener(evt, prevent);
    });
    ['dragenter', 'dragover'].forEach(evt => {
      viewport.addEventListener(evt, () => viewport.classList.add('drag-over'));
    });
    ['dragleave', 'drop'].forEach(evt => {
      viewport.addEventListener(evt, () => viewport.classList.remove('drag-over'));
    });
    viewport.addEventListener('drop', (e) => {
      const dt = e.dataTransfer;
      const file = dt && dt.files && dt.files[0];
      if (file) Editor.loadImageFromFile(file);
    });
    // also allow dropping on overlay card
    overlay.addEventListener('drop', (e) => {
      const dt = e.dataTransfer;
      const file = dt && dt.files && dt.files[0];
      if (file) Editor.loadImageFromFile(file);
    });
  }

  function setDefaultCanvas() {
    // Set a friendly default canvas size so the workspace doesn't look broken before upload
    Editor.canvas.setWidth(960);
    Editor.canvas.setHeight(600);
    Editor.baseWidth = 960;
    Editor.baseHeight = 600;
    Editor.canvas.backgroundColor = '#ffffff';
    Editor.canvas.renderAll();
    Editor._applyZoom();
  }

  document.addEventListener('DOMContentLoaded', () => {
    Editor.init('mainCanvas');
    setDefaultCanvas();
    Toolbar.init();
    bindFileInput();
    bindDragDrop();
    AppUI._setPropEnabled(false);
    AppUI.onToolChanged('select');
    AppUI.updateHistoryButtons(false, false);

    // quality slider default display
    document.getElementById('downloadQualityVal').textContent = '92%';
  });
})();
