/**
 * Arbitrary-Size Image-to-Cross-Stitch Pattern Creator Modal.
 *
 * Handles photo loading (including high-res iPad camera / HEIC photos via
 * canvas normalization), interactive drag-and-resize cropping, live
 * debounced DMC thread conversion, and realistic stitch previewing.
 */

import { api } from './api.js';
import { drawBackstitchLine, drawRealisticX } from './canvas_renderer.js';

export class CreatorModal {
  constructor(callbacks) {
    this.cb = callbacks;
    this.modal = document.getElementById('modal-creator');
    this.fileInput = document.getElementById('input-photo-file');
    this.dropzone = document.getElementById('creator-dropzone');
    this.uploadPrompt = document.getElementById('creator-upload-prompt');
    this.previewCanvas = document.getElementById('creator-preview-canvas');
    this.cropWrap = document.getElementById('creator-crop-wrap');
    this.sourceImg = document.getElementById('creator-source-img');
    this.cropBox = document.getElementById('crop-box');
    this.spinner = document.getElementById('creator-spinner');
    this.paletteStrip = document.getElementById('creator-palette-strip');
    this.statsLine = document.getElementById('creator-stats-line');
    this.saveBtn = document.getElementById('btn-create-save');

    // Form controls
    this.titleEl = document.getElementById('create-title');
    this.widthEl = document.getElementById('create-width');
    this.heightEl = document.getElementById('create-height');
    this.lockAspectEl = document.getElementById('create-lock-aspect');
    this.fabricEl = document.getElementById('create-fabric');
    this.physSizeEl = document.getElementById('create-physical-size');
    this.paletteModeEl = document.getElementById('create-palette-mode');
    this.maxColorsEl = document.getElementById('create-max-colors');
    this.ditherEl = document.getElementById('create-dither');
    this.confettiEl = document.getElementById('create-confetti');
    this.fitModeEl = document.getElementById('create-fit-mode');
    this.transparentEl = document.getElementById('create-transparent');
    this.brightEl = document.getElementById('create-bright');
    this.contrastEl = document.getElementById('create-contrast');
    this.satEl = document.getElementById('create-sat');
    this.autoBsEl = document.getElementById('create-auto-backstitch');
    this.bsOptionsEl = document.getElementById('create-bs-options');
    this.bsThresholdEl = document.getElementById('create-bs-threshold');
    this.bsSmoothEl = document.getElementById('create-bs-smooth');

    this.tabResult = document.getElementById('btn-prev-tab-result');
    this.tabCrop = document.getElementById('btn-prev-tab-crop');
    this.tabStitch = document.getElementById('btn-prev-tab-stitch');

    this.previewTab = 'result'; // 'result' | 'crop' | 'stitch'
    this.imageBase64 = null;
    this.imageNaturalW = 1;
    this.imageNaturalH = 1;
    this.crop = { x: 0, y: 0, w: 1, h: 1 };
    this.previewPattern = null;
    this.convertTimer = null;
    this.requestSeq = 0;

    this._bindEvents();
    this._bindCropDrag();
  }

  open(initialFile = null) {
    this.modal.classList.remove('hidden');
    this._updatePhysicalSize();
    if (initialFile) {
      this._loadFile(initialFile);
    }
  }

  close() {
    this.modal.classList.add('hidden');
  }

  _bindEvents() {
    document.getElementById('btn-choose-photo').addEventListener('click', () => this.fileInput.click());
    this.uploadPrompt.addEventListener('click', () => this.fileInput.click());
    this.fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        this._loadFile(e.target.files[0]);
      }
      this.fileInput.value = '';
    });

    // Drag & drop photo onto preview stage
    this.dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.dropzone.classList.add('dragover');
    });
    this.dropzone.addEventListener('dragleave', () => this.dropzone.classList.remove('dragover'));
    this.dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      this.dropzone.classList.remove('dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        this._loadFile(file);
      }
    });

    // Preview tabs
    const setTab = (t) => {
      this.previewTab = t;
      this.tabResult.classList.toggle('active', t === 'result');
      this.tabCrop.classList.toggle('active', t === 'crop');
      this.tabStitch.classList.toggle('active', t === 'stitch');
      this._renderPreviewStage();
    };
    this.tabResult.addEventListener('click', () => setTab('result'));
    this.tabCrop.addEventListener('click', () => setTab('crop'));
    this.tabStitch.addEventListener('click', () => setTab('stitch'));

    // Arbitrary Width / Height with optional Aspect Lock
    this.widthEl.addEventListener('input', () => {
      const w = Math.max(4, Math.min(400, parseInt(this.widthEl.value || '60', 10)));
      if (this.lockAspectEl.checked && this.imageBase64) {
        const aspect = this._currentCropAspect();
        this.heightEl.value = String(Math.max(4, Math.min(400, Math.round(w / aspect))));
      }
      this._updatePhysicalSize();
      this._scheduleConvert();
    });

    this.heightEl.addEventListener('input', () => {
      const h = Math.max(4, Math.min(400, parseInt(this.heightEl.value || '60', 10)));
      if (this.lockAspectEl.checked && this.imageBase64) {
        const aspect = this._currentCropAspect();
        this.widthEl.value = String(Math.max(4, Math.min(400, Math.round(h * aspect))));
      }
      this._updatePhysicalSize();
      this._scheduleConvert();
    });

    // Quick dimension presets
    this.modal.querySelectorAll('.preset-chips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const targetW = parseInt(chip.dataset.size, 10);
        this.widthEl.value = String(targetW);
        if (this.imageBase64) {
          const aspect = this._currentCropAspect();
          this.heightEl.value = String(Math.max(4, Math.min(400, Math.round(targetW / aspect))));
        } else {
          this.heightEl.value = String(targetW);
        }
        this._updatePhysicalSize();
        this._scheduleConvert();
      });
    });

    // All other live parameters
    const bindLive = (el, labelEl, suffix = '') => {
      el.addEventListener('input', () => {
        if (labelEl) labelEl.textContent = `${el.value}${suffix}`;
        this._updatePhysicalSize();
        this._scheduleConvert();
      });
    };
    bindLive(this.fabricEl);
    bindLive(this.paletteModeEl);
    bindLive(this.maxColorsEl, document.getElementById('val-max-colors'));
    bindLive(this.ditherEl, document.getElementById('val-dither'), '%');
    bindLive(this.confettiEl, document.getElementById('val-confetti'));
    bindLive(this.fitModeEl);
    bindLive(this.transparentEl);
    bindLive(this.brightEl, document.getElementById('val-bright'), '%');
    bindLive(this.contrastEl, document.getElementById('val-contrast'), '%');
    bindLive(this.satEl, document.getElementById('val-sat'), '%');
    bindLive(this.bsThresholdEl, document.getElementById('val-create-bs-thresh'));
    bindLive(this.bsSmoothEl);
    this.autoBsEl.addEventListener('change', () => {
      this.bsOptionsEl.classList.toggle('hidden', !this.autoBsEl.checked);
      this._scheduleConvert(60);
    });

    document.getElementById('btn-reset-crop').addEventListener('click', () => {
      this.crop = { x: 0, y: 0, w: 1, h: 1 };
      this.brightEl.value = '100';
      this.contrastEl.value = '100';
      this.satEl.value = '100';
      document.getElementById('val-bright').textContent = '100%';
      document.getElementById('val-contrast').textContent = '100%';
      document.getElementById('val-sat').textContent = '100%';
      this._positionCropBox();
      if (this.lockAspectEl.checked && this.imageBase64) {
        const w = parseInt(this.widthEl.value || '80', 10);
        this.heightEl.value = String(Math.max(4, Math.min(400, Math.round(w / this._currentCropAspect()))));
        this._updatePhysicalSize();
      }
      this._scheduleConvert();
    });

    this.saveBtn.addEventListener('click', async () => {
      if (!this.imageBase64) return;
      this.saveBtn.disabled = true;
      this.saveBtn.textContent = 'Saving...';
      try {
        if (this.convertTimer) {
          clearTimeout(this.convertTimer);
          this.convertTimer = null;
          await this._runConvert();
        }
        if (!this.previewPattern) return;
        const title = this.titleEl.value.trim() || 'Untitled Pattern';
        const saved = await api.createPattern({
          title,
          ...this.previewPattern,
        });
        this.close();
        this.cb.onPatternCreated(saved);
      } catch (err) {
        this.cb.onError(err.message);
      } finally {
        this.saveBtn.disabled = false;
        this.saveBtn.textContent = 'Save & Open in Studio';
      }
    });
  }

  _currentCropAspect() {
    const cw = Math.max(1, this.imageNaturalW * this.crop.w);
    const ch = Math.max(1, this.imageNaturalH * this.crop.h);
    return cw / ch;
  }

  _updatePhysicalSize() {
    const w = Math.max(4, Math.min(400, parseInt(this.widthEl.value || '80', 10)));
    const h = Math.max(4, Math.min(400, parseInt(this.heightEl.value || '80', 10)));
    const count = parseInt(this.fabricEl.value || '14', 10);
    const eff = count >= 28 ? count / 2 : count;
    const inW = (w / eff).toFixed(1);
    const inH = (h / eff).toFixed(1);
    const cmW = ((w / eff) * 2.54).toFixed(1);
    const cmH = ((h / eff) * 2.54).toFixed(1);
    this.physSizeEl.innerHTML = `${inW}" × ${inH}"<br/><span>${cmW} × ${cmH} cm</span>`;
  }

  async _loadFile(file) {
    // Auto-fill clean pattern title from filename if blank
    if (!this.titleEl.value.trim()) {
      const cleanName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      this.titleEl.value = cleanName || 'Photo Pattern';
    }

    try {
      // Decode image via browser (handles iPad HEIC, WebP, PNG, JPEG & EXIF cleanly!)
      const dataUrl = await this._normalizeImageToDataUrl(file, 1600);
      this.imageBase64 = dataUrl;
      this.crop = { x: 0, y: 0, w: 1, h: 1 };

      await new Promise((resolve, reject) => {
        this.sourceImg.onload = () => {
          this.imageNaturalW = this.sourceImg.naturalWidth || 1;
          this.imageNaturalH = this.sourceImg.naturalHeight || 1;
          resolve();
        };
        this.sourceImg.onerror = reject;
        this.sourceImg.src = dataUrl;
      });

      if (this.lockAspectEl.checked) {
        const w = Math.max(4, Math.min(400, parseInt(this.widthEl.value || '80', 10)));
        const h = Math.max(4, Math.min(400, Math.round(w / this._currentCropAspect())));
        this.heightEl.value = String(h);
        this._updatePhysicalSize();
      }

      this.uploadPrompt.classList.add('hidden');
      this._positionCropBox();
      this._scheduleConvert(20);
    } catch (err) {
      this.cb.onError(`Could not read image: ${err.message}`);
    }
  }

  _normalizeImageToDataUrl(file, maxEdge) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          let w = img.naturalWidth;
          let h = img.naturalHeight;
          const scale = Math.min(1, maxEdge / Math.max(w, h, 1));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          URL.revokeObjectURL(url);
          resolve(c.toDataURL('image/png'));
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        // Fallback: send raw bytes directly to Pillow on server
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Unsupported image format'));
        reader.readAsDataURL(file);
      };
      img.src = url;
    });
  }

  _scheduleConvert(delayMs = 220) {
    if (!this.imageBase64) return;
    clearTimeout(this.convertTimer);
    this.convertTimer = setTimeout(() => {
      this.convertTimer = null;
      this._runConvert();
    }, delayMs);
  }

  async _runConvert() {
    if (!this.imageBase64) return;
    const seq = ++this.requestSeq;
    this.spinner.classList.remove('hidden');

    const payload = {
      image_base64: this.imageBase64,
      width: Math.max(4, Math.min(400, parseInt(this.widthEl.value || '80', 10))),
      height: Math.max(4, Math.min(400, parseInt(this.heightEl.value || '80', 10))),
      max_colors: parseInt(this.maxColorsEl.value || '24', 10),
      palette_mode: this.paletteModeEl.value,
      dither: parseInt(this.ditherEl.value || '0', 10) / 100,
      confetti_min: parseInt(this.confettiEl.value || '0', 10),
      crop: this.crop,
      fit_mode: this.fitModeEl.value,
      brightness: parseInt(this.brightEl.value || '100', 10) / 100,
      contrast: parseInt(this.contrastEl.value || '100', 10) / 100,
      saturation: parseInt(this.satEl.value || '100', 10) / 100,
      transparent_bg: this.transparentEl.checked,
      fabric_count: parseInt(this.fabricEl.value || '14', 10),
      auto_backstitch: this.autoBsEl.checked,
      backstitch_threshold: parseFloat(this.bsThresholdEl.value || '26'),
      backstitch_smooth: this.bsSmoothEl.checked,
    };

    try {
      const pattern = await api.convertImage(payload);
      if (seq !== this.requestSeq) return; // Ignore stale preview
      this.previewPattern = pattern;
      this.saveBtn.disabled = false;
      this._renderPreviewStage();
      this._renderPaletteSummary(pattern);
    } catch (err) {
      if (seq === this.requestSeq) {
        this.cb.onError(err.message);
      }
    } finally {
      if (seq === this.requestSeq) {
        this.spinner.classList.add('hidden');
      }
    }
  }

  _renderPreviewStage() {
    if (!this.imageBase64) return;
    if (this.previewTab === 'crop') {
      this.previewCanvas.classList.add('hidden');
      this.cropWrap.classList.remove('hidden');
      requestAnimationFrame(() => this._positionCropBox());
      return;
    }

    this.cropWrap.classList.add('hidden');
    if (!this.previewPattern) return;

    this.previewCanvas.classList.remove('hidden');
    const p = this.previewPattern;
    const maxPx = 560;
    const cell = Math.max(2, Math.floor(Math.min(maxPx / p.width, maxPx / p.height)));
    this.previewCanvas.width = p.width * cell;
    this.previewCanvas.height = p.height * cell;
    const ctx = this.previewCanvas.getContext('2d');

    // Warm Aida background
    ctx.fillStyle = '#faf6ee';
    ctx.fillRect(0, 0, this.previewCanvas.width, this.previewCanvas.height);

    const simulateStitch = this.previewTab === 'stitch';
    for (let r = 0; r < p.height; r++) {
      for (let c = 0; c < p.width; c++) {
        const ci = p.grid[r * p.width + c];
        if (ci < 0 || ci >= p.palette.length) continue;
        const col = p.palette[ci];
        if (simulateStitch && cell >= 4) {
          drawRealisticX(ctx, c * cell, r * cell, cell, col);
        } else {
          ctx.fillStyle = col.hex;
          ctx.fillRect(c * cell, r * cell, cell, cell);
        }
      }
    }

    // Subtle 10x10 reference lines on chart preview
    if (!simulateStitch && cell >= 4) {
      ctx.strokeStyle = 'rgba(36, 31, 26, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let c = 10; c < p.width; c += 10) {
        ctx.moveTo(c * cell + 0.5, 0);
        ctx.lineTo(c * cell + 0.5, p.height * cell);
      }
      for (let r = 10; r < p.height; r += 10) {
        ctx.moveTo(0, r * cell + 0.5);
        ctx.lineTo(p.width * cell, r * cell + 0.5);
      }
      ctx.stroke();
    }

    // Backstitch outlines overlay on both Chart and Realistic Stitch preview!
    if (p.backstitch && p.backstitch.length > 0) {
      const mode = simulateStitch ? 'stitch-preview' : 'color-symbol';
      for (const seg of p.backstitch) {
        drawBackstitchLine(
          ctx,
          seg.x1 * cell,
          seg.y1 * cell,
          seg.x2 * cell,
          seg.y2 * cell,
          seg,
          cell,
          mode,
          'dim-check'
        );
      }
    }
  }

  _renderPaletteSummary(p) {
    this.paletteStrip.innerHTML = '';
    for (const c of p.palette) {
      const sw = document.createElement('span');
      sw.className = 'strip-swatch';
      sw.style.background = c.hex;
      sw.style.color = c.ink;
      sw.textContent = c.symbol;
      sw.title = `${c.brand} ${c.code} — ${c.name} (${c.stitches} stitches)`;
      this.paletteStrip.appendChild(sw);
    }
    const bsCount = (p.backstitch || []).length;
    const bsPart = bsCount > 0 ? ` · ${bsCount.toLocaleString()} backstitch lines` : '';
    this.statsLine.textContent = `${p.width} × ${p.height} stitches · ${p.total_stitches.toLocaleString()} stitched cells · ${p.palette.length} ${p.palette_mode === 'dmc' ? 'official DMC' : 'custom'} colors${bsPart}`;
  }

  _positionCropBox() {
    const imgW = this.sourceImg.clientWidth;
    const imgH = this.sourceImg.clientHeight;
    if (!imgW || !imgH) return;
    this.cropBox.style.left = `${this.crop.x * imgW}px`;
    this.cropBox.style.top = `${this.crop.y * imgH}px`;
    this.cropBox.style.width = `${this.crop.w * imgW}px`;
    this.cropBox.style.height = `${this.crop.h * imgH}px`;
  }

  _bindCropDrag() {
    let drag = null;

    this.cropBox.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const handle = e.target.dataset?.handle || 'move';
      this.cropBox.setPointerCapture(e.pointerId);
      drag = {
        handle,
        startX: e.clientX,
        startY: e.clientY,
        orig: { ...this.crop },
      };
    });

    this.cropBox.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const imgW = this.sourceImg.clientWidth || 1;
      const imgH = this.sourceImg.clientHeight || 1;
      const dx = (e.clientX - drag.startX) / imgW;
      const dy = (e.clientY - drag.startY) / imgH;
      const o = drag.orig;
      const minSize = 0.08;

      if (drag.handle === 'move') {
        this.crop.x = Math.max(0, Math.min(1 - o.w, o.x + dx));
        this.crop.y = Math.max(0, Math.min(1 - o.h, o.y + dy));
      } else {
        let left = o.x;
        let top = o.y;
        let right = o.x + o.w;
        let bottom = o.y + o.h;
        if (drag.handle.includes('w')) left = Math.max(0, Math.min(right - minSize, o.x + dx));
        if (drag.handle.includes('e')) right = Math.min(1, Math.max(left + minSize, o.x + o.w + dx));
        if (drag.handle.includes('n')) top = Math.max(0, Math.min(bottom - minSize, o.y + dy));
        if (drag.handle.includes('s')) bottom = Math.min(1, Math.max(top + minSize, o.y + o.h + dy));
        this.crop = { x: left, y: top, w: right - left, h: bottom - top };
      }
      this._positionCropBox();
    });

    const endDrag = () => {
      if (!drag) return;
      drag = null;
      if (this.lockAspectEl.checked && this.imageBase64) {
        const w = Math.max(4, Math.min(400, parseInt(this.widthEl.value || '80', 10)));
        this.heightEl.value = String(Math.max(4, Math.min(400, Math.round(w / this._currentCropAspect()))));
        this._updatePhysicalSize();
      }
      this._scheduleConvert(120);
    };
    this.cropBox.addEventListener('pointerup', endDrag);
    this.cropBox.addEventListener('pointercancel', endDrag);
  }
}
