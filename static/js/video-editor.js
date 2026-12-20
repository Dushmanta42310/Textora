(function () {
  'use strict';

  const VideoEditor = {
    video: null,
    canvas: null,
    ctx: null,
    fileUrl: null,
    objectUrl: null,
    region: null,
    dragStart: null,
    dragCurrent: null,
    dragging: false,
    textColor: 'rgb(34,34,34)',
    audioCtx: null,
    audioSource: null,
    audioDest: null,

    init() {
      this.canvas = document.getElementById('videoCanvas');
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.fileInput = document.getElementById('fileInput');
      this.dropOverlay = document.getElementById('dropOverlay');
      this.viewport = document.getElementById('viewport');
      this.videoMeta = document.getElementById('videoMeta');
      this.frameLabel = document.getElementById('frameLabel');
      this.regionInfo = document.getElementById('regionInfo');
      this.textInput = document.getElementById('replacementText');
      this.btnExport = document.getElementById('btnExport');
      this.loading = document.getElementById('loadingOverlay');
      this.loadingText = document.getElementById('loadingText');
      this.toastContainer = document.getElementById('toastContainer');

      this.video = document.createElement('video');
      this.video.playsInline = true;
      this.video.preload = 'auto';
      this.video.style.display = 'none';
      document.body.appendChild(this.video);

      this.video.addEventListener('loadeddata', () => this.onLoaded());
      this.video.addEventListener('timeupdate', () => this.updateTime());
      this.video.addEventListener('error', () => this.toast('Could not load this video.', 'error'));

      document.getElementById('btnOpenVideo').addEventListener('click', () => this.fileInput.click());
      document.getElementById('btnBrowseInline').addEventListener('click', (e) => { e.preventDefault(); this.fileInput.click(); });
      this.fileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) this.loadFile(file);
        e.target.value = '';
      });

      document.getElementById('btnPlay').addEventListener('click', () => this.togglePlay());
      document.getElementById('btnPick').addEventListener('click', () => this.toast('Drag over the timestamp text in the frame.'));
      document.getElementById('btnClear').addEventListener('click', () => this.clearRegion());
      document.getElementById('btnNow').addEventListener('click', () => this.useCurrentTimestamp());
      this.btnExport.addEventListener('click', () => this.exportVideo());

      this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
      this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
      this.canvas.addEventListener('pointerup', (e) => this.onPointerUp(e));
      this.canvas.addEventListener('pointercancel', () => this.cancelDrag());

      const prevent = (e) => { e.preventDefault(); e.stopPropagation(); };
      ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(evt => {
        this.viewport.addEventListener(evt, prevent);
        this.dropOverlay.addEventListener(evt, prevent);
      });
      this.viewport.addEventListener('drop', (e) => this.onDrop(e));
      this.dropOverlay.addEventListener('drop', (e) => this.onDrop(e));
    },

    loadFile(file) {
      if (!file || !file.type.startsWith('video/')) { this.toast('Choose a video file.', 'error'); return; }
      if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = URL.createObjectURL(file);
      this.fileUrl = this.objectUrl;
      this.region = null;
      this.btnExport.disabled = true;
      this.regionInfo.textContent = 'No region selected';
      this.showLoading('Loading video...');
      this.video.src = this.fileUrl;
      this.videoMeta.textContent = file.name;
    },

    onLoaded() {
      this.hideLoading();
      this.canvas.width = this.video.videoWidth || 1280;
      this.canvas.height = this.video.videoHeight || 720;
      this.canvas.style.width = Math.min(this.canvas.width, 1280) + 'px';
      this.canvas.style.height = 'auto';
      this.dropOverlay.classList.add('hidden');
      this.drawFrame(true);
      this.toast('Video loaded. Drag over the text you want to replace.', 'success');
    },

    drawFrame(preview) {
      if (!this.video || this.video.readyState < 2) return;
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
      const box = preview && this.dragging && this.dragStart && this.dragCurrent ? this.dragBox() : this.region;
      if (box) {
        this.ctx.save();
        this.ctx.fillStyle = 'rgba(216,174,184,0.18)';
        this.ctx.strokeStyle = '#C88E9C';
        this.ctx.lineWidth = 2;
        this.ctx.setLineDash([6, 5]);
        this.ctx.fillRect(box.left, box.top, box.width, box.height);
        this.ctx.strokeRect(box.left, box.top, box.width, box.height);
        this.ctx.restore();
      }
    },

    dragBox() {
      return {
        left: Math.min(this.dragStart.x, this.dragCurrent.x),
        top: Math.min(this.dragStart.y, this.dragCurrent.y),
        width: Math.abs(this.dragCurrent.x - this.dragStart.x),
        height: Math.abs(this.dragCurrent.y - this.dragStart.y)
      };
    },

    pointerPos(e) {
      const r = this.canvas.getBoundingClientRect();
      return {
        x: (e.clientX - r.left) * (this.canvas.width / r.width),
        y: (e.clientY - r.top) * (this.canvas.height / r.height)
      };
    },

    onPointerDown(e) {
      if (!this.fileUrl) { this.toast('Open a video first.', 'error'); return; }
      this.dragging = true;
      this.dragStart = this.pointerPos(e);
      this.dragCurrent = this.dragStart;
      this.canvas.setPointerCapture(e.pointerId);
      this.drawFrame(true);
    },

    onPointerMove(e) {
      if (!this.dragging) return;
      this.dragCurrent = this.pointerPos(e);
      this.drawFrame(true);
    },

    onPointerUp(e) {
      if (!this.dragging) return;
      this.dragCurrent = this.pointerPos(e);
      const box = this.dragBox();
      this.dragging = false;
      try { this.canvas.releasePointerCapture(e.pointerId); } catch (err) {}
      if (box.width < 10 || box.height < 10) {
        this.toast('Drag a larger box over the text.', 'error');
        this.drawFrame(true);
        return;
      }
      this.region = {
        left: Math.max(0, Math.round(box.left)),
        top: Math.max(0, Math.round(box.top)),
        width: Math.min(this.canvas.width - Math.max(0, Math.round(box.left)), Math.round(box.width)),
        height: Math.min(this.canvas.height - Math.max(0, Math.round(box.top)), Math.round(box.height))
      };
      this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
      this.sampleTextColor();
      this.regionInfo.textContent = Math.round(this.region.width) + ' x ' + Math.round(this.region.height) + ' px';
      this.btnExport.disabled = false;
      this.drawFrame(true);
    },

    cancelDrag() {
      this.dragging = false;
      this.dragStart = null;
      this.dragCurrent = null;
      this.drawFrame(true);
    },

    clearRegion() {
      this.region = null;
      this.regionInfo.textContent = 'No region selected';
      this.btnExport.disabled = true;
      this.drawFrame(true);
    },

    sampleTextColor() {
      if (!this.region) return;
      const x = Math.max(0, this.region.left);
      const y = Math.max(0, this.region.top);
      const w = Math.max(1, Math.min(this.canvas.width - x, this.region.width));
      const h = Math.max(1, Math.min(this.canvas.height - y, this.region.height));
      const data = this.ctx.getImageData(x, y, w, h).data;
      let minLum = Infinity, r = 34, g = 34, b = 34;
      for (let i = 0; i < data.length; i += 4) {
        const pr = data[i], pg = data[i + 1], pb = data[i + 2];
        const lum = 0.299 * pr + 0.587 * pg + 0.114 * pb;
        if (lum < minLum) { minLum = lum; r = pr; g = pg; b = pb; }
      }
      this.textColor = 'rgb(' + r + ',' + g + ',' + b + ')';
    },

    fillRegionUsingBorders(canvasEl, x, y, w, h) {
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

    applyEdit(ctx) {
      if (!this.region) return;
      const text = (this.textInput.value || '').trim();
      if (!text) return;
      const r = this.region;
      this.fillRegionUsingBorders(this.canvas, r.left, r.top, r.width, r.height);
      const fontSize = Math.max(12, Math.round(r.height * 0.82));
      ctx.save();
      ctx.font = '600 ' + fontSize + 'px "DM Sans", Arial, sans-serif';
      ctx.fillStyle = this.textColor;
      ctx.textBaseline = 'top';
      ctx.fillText(text, r.left + 2, r.top + 2, Math.max(10, r.width - 4));
      ctx.restore();
    },

    buildStream() {
      const stream = this.canvas.captureStream(30);
      try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) {
          if (!this.audioCtx) this.audioCtx = new AudioContextClass();
          if (!this.audioSource) {
            this.audioSource = this.audioCtx.createMediaElementSource(this.video);
            this.audioDest = this.audioCtx.createMediaStreamDestination();
            this.audioSource.connect(this.audioDest);
          }
          if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
          this.audioDest.stream.getAudioTracks().forEach(track => stream.addTrack(track));
        }
      } catch (err) {}
      return stream;
    },

    exportVideo() {
      if (!this.fileUrl) { this.toast('Open a video first.', 'error'); return; }
      if (!this.region) { this.toast('Drag over the text first.', 'error'); return; }
      if (typeof MediaRecorder === 'undefined' || !this.canvas.captureStream) {
        this.toast('This browser cannot export video.', 'error');
        return;
      }

      this.showLoading('Exporting video...');
      this.btnExport.disabled = true;
      const stream = this.buildStream();
      const types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      const mime = types.find(t => MediaRecorder.isTypeSupported(t));
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks = [];
      recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: mime || 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'edited-video.webm';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        this.hideLoading();
        this.btnExport.disabled = false;
        this.video.pause();
        this.toast('Video exported.', 'success');
      };
      recorder.start();

      const stop = () => { try { recorder.stop(); } catch (err) {} };
      this.video.addEventListener('ended', stop, { once: true });
      this.video.currentTime = 0;
      const playPromise = this.video.play();
      if (playPromise && playPromise.catch) {
        playPromise.catch(() => {
          this.hideLoading();
          this.btnExport.disabled = false;
          this.toast('Could not play the video for export.', 'error');
        });
      }
      const tick = () => {
        if (this.video.ended) return;
        this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
        this.applyEdit(this.ctx);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },

    togglePlay() {
      if (!this.fileUrl) { this.toast('Open a video first.', 'error'); return; }
      if (this.video.paused) this.video.play(); else this.video.pause();
    },

    useCurrentTimestamp() {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      const h = d.getHours();
      const ampm = h >= 12 ? 'PM' : 'AM';
      const hh = h % 12 || 12;
      const stamp = 'WhatsApp Video ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' at ' + p(hh) + '.' + p(d.getMinutes()) + '.' + p(d.getSeconds()) + ' ' + ampm;
      this.textInput.value = stamp;
      this.toast('Timestamp inserted.', 'success');
    },

    onDrop(e) {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) this.loadFile(file);
    },

    updateTime() {
      const s = Math.floor(this.video.currentTime || 0);
      const m = Math.floor(s / 60);
      this.frameLabel.textContent = m + ':' + String(s % 60).padStart(2, '0');
    },

    toast(msg, type) {
      const el = document.createElement('div');
      el.className = 'toast ' + (type || '');
      el.textContent = msg;
      this.toastContainer.appendChild(el);
      setTimeout(() => { el.remove(); }, 3400);
    },

    showLoading(text) {
      this.loadingText.textContent = text || 'Processing...';
      this.loading.classList.add('visible');
    },

    hideLoading() {
      this.loading.classList.remove('visible');
    }
  };

  window.VideoEditor = VideoEditor;
  document.addEventListener('DOMContentLoaded', () => VideoEditor.init());
})();
