/**
 * toolbar.js
 * Wires sidebar/top/bottom controls to Editor actions.
 */
(function () {
  'use strict';

  const Toolbar = {
    init() {
      this._bindToolButtons();
      this._bindTopBar();
      this._bindAdjustments();
      this._bindBottomBar();
      this._bindProperties();
      this._bindDownloadModal();
    },

    _bindToolButtons() {
      const toolBtns = document.querySelectorAll('.tool-btn[data-tool]');
      toolBtns.forEach(btn => {
        btn.addEventListener('click', () => {
          const tool = btn.getAttribute('data-tool');
          Editor.setTool(tool);
        });
      });
    },

    _bindTopBar() {
      document.getElementById('btnOpenImage').addEventListener('click', () => document.getElementById('fileInput').click());
      document.getElementById('btnBrowseInline').addEventListener('click', (e) => { e.preventDefault(); document.getElementById('fileInput').click(); });

      document.getElementById('btnUndo').addEventListener('click', () => Editor.undo());
      document.getElementById('btnRedo').addEventListener('click', () => Editor.redo());

      const compareBtn = document.getElementById('btnCompare');
      const startCompare = (e) => { e.preventDefault(); Editor.toggleCompare(true); };
      const endCompare = (e) => { e.preventDefault(); Editor.toggleCompare(false); };
      compareBtn.addEventListener('mousedown', startCompare);
      compareBtn.addEventListener('mouseup', endCompare);
      compareBtn.addEventListener('mouseleave', endCompare);
      compareBtn.addEventListener('touchstart', startCompare, { passive: false });
      compareBtn.addEventListener('touchend', endCompare);

      document.getElementById('btnDownload').addEventListener('click', () => AppUI.openDownloadModal());
      document.getElementById('btnScanTop').addEventListener('click', () => OCR.detectText());

      // zoom
      document.getElementById('btnZoomIn').addEventListener('click', () => Editor.zoomIn());
      document.getElementById('btnZoomOut').addEventListener('click', () => Editor.zoomOut());
      document.getElementById('btnZoomFit').addEventListener('click', () => Editor.zoomFit());
    },

    _bindAdjustments() {
      const map = [
        { id: 'adjBrightness', key: 'brightness', val: 'valBrightness', suffix: '' },
        { id: 'adjContrast', key: 'contrast', val: 'valContrast', suffix: '' },
        { id: 'adjSaturation', key: 'saturation', val: 'valSaturation', suffix: '' },
        { id: 'adjBlur', key: 'blur', val: 'valBlur', suffix: '' }
      ];
      map.forEach(m => {
        const el = document.getElementById(m.id);
        const out = document.getElementById(m.val);
        el.addEventListener('input', () => {
          out.textContent = el.value + m.suffix;
          Editor.setAdjustment(m.key, Number(el.value));
        });
        el.addEventListener('change', () => { Editor.commitAdjustments(); });
      });

      document.getElementById('btnResetAdjust').addEventListener('click', () => { Editor.resetAdjustments(); Editor.commitAdjustments(); });
      document.getElementById('btnRotateImage').addEventListener('click', () => {
        if (!Editor.imageLoaded) { AppUI.toast('Open an image first.', 'error'); return; }
        Editor.rotateImage90();
      });
      document.getElementById('btnCrop').addEventListener('click', () => {
        if (!Editor.imageLoaded) { AppUI.toast('Open an image first.', 'error'); return; }
        AppUI.toast('Crop: select a rectangle (draw tool in Phase 6) or use rotate/reset for now. Full crop UI comes with Phase 6.', 'error');
      });
    },

    _bindBottomBar() {
      document.querySelectorAll('.bottom-tool[data-tool]').forEach(btn => {
        btn.addEventListener('click', () => Editor.setTool(btn.getAttribute('data-tool')));
      });
      document.getElementById('bottomTextProps').addEventListener('click', () => {
        // focus right panel text field
        document.getElementById('propText').focus();
      });
      document.getElementById('bottomEffects').addEventListener('click', () => {
        AppUI.toast('Effects (blur/sharpen presets) will be expanded in Phase 6.', 'error');
        document.getElementById('adjBlur').focus();
      });
      document.getElementById('bottomAdjust').addEventListener('click', () => {
        document.getElementById('adjBrightness').focus();
      });
    },

    _bindProperties() {
      const text = document.getElementById('propText');
      const fontFamily = document.getElementById('propFontFamily');
      const fontSize = document.getElementById('propFontSize');
      const color = document.getElementById('propColor');
      const colorHex = document.getElementById('propColorHex');
      const bold = document.getElementById('propBold');
      const italic = document.getElementById('propItalic');
      const underline = document.getElementById('propUnderline');
      const posX = document.getElementById('propPosX');
      const posY = document.getElementById('propPosY');
      const rotation = document.getElementById('propRotation');

      text.addEventListener('input', () => Editor.updateActiveTextProp('text', text.value));
      fontFamily.addEventListener('change', () => Editor.updateActiveTextProp('fontFamily', fontFamily.value));
      fontSize.addEventListener('input', () => {
        const v = parseInt(fontSize.value, 10);
        if (v > 0) Editor.updateActiveTextProp('fontSize', v);
      });
      color.addEventListener('input', () => {
        colorHex.value = color.value;
        Editor.updateActiveTextProp('fill', color.value);
      });
      colorHex.addEventListener('input', () => {
        const v = colorHex.value.trim();
        if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v)) {
          color.value = v;
          Editor.updateActiveTextProp('fill', v);
        }
      });

      bold.addEventListener('click', () => {
        const obj = Editor.getActiveText(); if (!obj) return;
        Editor.updateActiveTextProp('fontWeight', obj.fontWeight === 'bold' ? 'normal' : 'bold');
      });
      italic.addEventListener('click', () => {
        const obj = Editor.getActiveText(); if (!obj) return;
        Editor.updateActiveTextProp('fontStyle', obj.fontStyle === 'italic' ? 'normal' : 'italic');
      });
      underline.addEventListener('click', () => {
        const obj = Editor.getActiveText(); if (!obj) return;
        Editor.updateActiveTextProp('underline', !obj.underline);
      });

      document.querySelectorAll('.align-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const align = btn.getAttribute('data-align');
          Editor.updateActiveTextProp('textAlign', align);
        });
      });

      posX.addEventListener('change', () => {
        const obj = Editor.getActiveText(); if (!obj) return;
        obj.set('left', parseFloat(posX.value) || 0);
        obj.setCoords(); Editor.canvas.requestRenderAll(); Editor.pushHistory();
      });
      posY.addEventListener('change', () => {
        const obj = Editor.getActiveText(); if (!obj) return;
        obj.set('top', parseFloat(posY.value) || 0);
        obj.setCoords(); Editor.canvas.requestRenderAll(); Editor.pushHistory();
      });
      rotation.addEventListener('input', () => {
        const obj = Editor.getActiveText(); if (!obj) return;
        obj.set('angle', parseInt(rotation.value, 10) || 0);
        obj.setCoords(); Editor.canvas.requestRenderAll();
        document.getElementById('valRotation').textContent = rotation.value + '°';
      });
      rotation.addEventListener('change', () => Editor.pushHistory());

      document.getElementById('btnDeleteLayer').addEventListener('click', () => Editor.deleteActive());
      document.getElementById('btnDuplicateLayer').addEventListener('click', () => Editor.duplicateActive());
      document.getElementById('btnApplyText').addEventListener('click', () => Editor.bakeActiveText());

      document.getElementById('btnRunOcr').addEventListener('click', () => OCR.detectText());
    },

    _bindDownloadModal() {
      const modal = document.getElementById('downloadModal');
      const close = () => { modal.classList.remove('open'); modal.setAttribute('aria-hidden', 'true'); };
      document.getElementById('btnCloseDownload').addEventListener('click', close);
      document.getElementById('btnCancelDownload').addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
      document.getElementById('downloadQuality').addEventListener('input', (e) => {
        document.getElementById('downloadQualityVal').textContent = Math.round(parseFloat(e.target.value) * 100) + '%';
      });
      document.getElementById('btnConfirmDownload').addEventListener('click', () => {
        const format = document.getElementById('downloadFormat').value;
        const quality = parseFloat(document.getElementById('downloadQuality').value);
        close();
        Editor.exportImage(format, quality);
      });
    }
  };

  window.Toolbar = Toolbar;
})();
