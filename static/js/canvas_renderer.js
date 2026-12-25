/**
 * High-DPI Canvas 2D cross-stitch chart renderer.
 *
 * Supports four canonical chart views:
 *   - 'color-symbol'   : Colored squares + auto-contrasted chart symbols
 *   - 'bw-symbol'      : Classic printed black-and-white symbol chart
 *   - 'colored-symbol' : White grid with thread-colored symbols (Dimensions style)
 *   - 'stitch-preview' : Realistic textured cross-stitches on Aida weave
 *
 * Includes frustum culling, 10x10 bold gridlines, sticky coordinate rulers,
 * standard center arrows, color spotlighting, and completed/highlighted overlays.
 */

const RULER_SIZE = 28;

export function drawRealisticX(ctx, x, y, size, color) {
  const pad = Math.max(1, size * 0.14);
  const x0 = x + pad;
  const y0 = y + pad;
  const x1 = x + size - pad;
  const y1 = y + size - pad;
  const lw = Math.max(1.2, size * 0.23);

  ctx.lineCap = 'round';
  // Bottom diagonal (\) slightly darker for authentic thread overlap depth
  ctx.strokeStyle = shadeHex(color.r, color.g, color.b, -26);
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();

  // Top diagonal (/) in true thread color
  ctx.strokeStyle = color.hex;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.moveTo(x1, y0);
  ctx.lineTo(x0, y1);
  ctx.stroke();

  // Subtle sheen highlight on top thread when zoomed in
  if (size >= 14) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = Math.max(0.8, lw * 0.28);
    ctx.beginPath();
    ctx.moveTo(x1 - size * 0.06, y0 + size * 0.06);
    ctx.lineTo(x0 + size * 0.06, y1 - size * 0.06);
    ctx.stroke();
  }
}

function shadeHex(r, g, b, delta) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v + delta)));
  return `rgb(${clamp(r)}, ${clamp(g)}, ${clamp(b)})`;
}

export function drawBackstitchLine(ctx, px1, py1, px2, py2, seg, cellSize, chartMode = 'color-symbol', completedStyle = 'dim-check', isHovered = false) {
  const strands = Math.max(1, seg.strands || 1);
  const baseW = Math.max(1.8, cellSize * (strands >= 2 ? 0.19 : 0.13));
  const isDone = Boolean(seg.done);

  if (isDone && completedStyle === 'hide' && !isHovered) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(130, 122, 112, 0.24)';
    ctx.lineWidth = Math.max(1, baseW * 0.7);
    ctx.beginPath();
    ctx.moveTo(px1, py1);
    ctx.lineTo(px2, py2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.lineCap = 'round';

  // Hover highlight under the targeted backstitch segment (when using Done ╱ or Erase ╱)
  if (isHovered) {
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.9)';
    ctx.lineWidth = baseW + Math.max(5.5, cellSize * 0.28);
    ctx.beginPath();
    ctx.moveTo(px1, py1);
    ctx.lineTo(px2, py2);
    ctx.stroke();
  }

  // Completed backstitch (stitched!) — unmistakably distinct in ALL chart modes
  if (isDone) {
    if (completedStyle === 'stitched-x') {
      // Finished lustrous embroidery thread over Aida
      ctx.strokeStyle = 'rgba(20, 16, 12, 0.3)';
      ctx.lineWidth = baseW + 1.2;
      ctx.beginPath();
      ctx.moveTo(px1 + 0.5, py1 + 0.7);
      ctx.lineTo(px2 + 0.5, py2 + 0.7);
      ctx.stroke();
      ctx.strokeStyle = seg.hex || '#000000';
      ctx.lineWidth = baseW;
      ctx.beginPath();
      ctx.moveTo(px1, py1);
      ctx.lineTo(px2, py2);
      ctx.stroke();
    } else if (completedStyle === 'cross-out') {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = baseW + 3;
      ctx.beginPath();
      ctx.moveTo(px1, py1);
      ctx.lineTo(px2, py2);
      ctx.stroke();
      ctx.strokeStyle = '#c2410c';
      ctx.lineWidth = baseW + 0.6;
      ctx.setLineDash([Math.max(4, cellSize * 0.24), Math.max(3, cellSize * 0.16)]);
      ctx.beginPath();
      ctx.moveTo(px1, py1);
      ctx.lineTo(px2, py2);
      ctx.stroke();
    } else {
      // Default 'dim-check': bright emerald completion ribbon + vivid green completed line
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.92)';
      ctx.lineWidth = baseW + Math.max(4.5, cellSize * 0.22);
      ctx.beginPath();
      ctx.moveTo(px1, py1);
      ctx.lineTo(px2, py2);
      ctx.stroke();

      ctx.strokeStyle = '#065f46';
      ctx.lineWidth = Math.max(1.4, baseW * 0.72);
      ctx.beginPath();
      ctx.moveTo(px1, py1);
      ctx.lineTo(px2, py2);
      ctx.stroke();

      // Tiny crisp white checkmark/dot at midpoint when zoomed in
      if (cellSize >= 14) {
        const mx = (px1 + px2) * 0.5;
        const my = (py1 + py2) * 0.5;
        ctx.fillStyle = '#10b981';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(mx, my, Math.max(3.5, cellSize * 0.16), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  if (chartMode === 'stitch-preview') {
    // Realistic lustrous embroidery backstitch thread over Aida & X-stitches
    ctx.strokeStyle = 'rgba(20, 16, 12, 0.28)';
    ctx.lineWidth = baseW + 1.1;
    ctx.beginPath();
    ctx.moveTo(px1 + 0.5, py1 + 0.7);
    ctx.lineTo(px2 + 0.5, py2 + 0.7);
    ctx.stroke();

    ctx.strokeStyle = seg.hex || '#000000';
    ctx.lineWidth = baseW;
    ctx.beginPath();
    ctx.moveTo(px1, py1);
    ctx.lineTo(px2, py2);
    ctx.stroke();

    if (cellSize >= 14) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = Math.max(0.7, baseW * 0.25);
      ctx.beginPath();
      ctx.moveTo(px1, py1);
      ctx.lineTo(px2, py2);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Standard cross-stitch chart style: contrasting casing/halo so black lines pop even over dark squares
  const lum = (0.299 * (seg.r || 0) + 0.587 * (seg.g || 0) + 0.114 * (seg.b || 0)) / 255;
  ctx.strokeStyle = lum < 0.45 ? 'rgba(255, 255, 255, 0.88)' : 'rgba(20, 18, 16, 0.8)';
  ctx.lineWidth = baseW + Math.max(1.8, cellSize * 0.09);
  ctx.beginPath();
  ctx.moveTo(px1, py1);
  ctx.lineTo(px2, py2);
  ctx.stroke();

  ctx.strokeStyle = seg.hex || '#000000';
  ctx.lineWidth = baseW;
  ctx.beginPath();
  ctx.moveTo(px1, py1);
  ctx.lineTo(px2, py2);
  ctx.stroke();
  ctx.restore();
}

export class PatternCanvasRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.dpr = window.devicePixelRatio || 1;
    this.cssWidth = 800;
    this.cssHeight = 600;

    // Camera transform: screen = cell * zoom + offset
    this.zoom = 24; // CSS px per stitch cell
    this.offsetX = 48;
    this.offsetY = 48;

    this.chartMode = 'color-symbol';
    this.completedStyle = 'dim-check';
    this.showGrid = true;
    this.showCenter = true;
    this.showBackstitch = true;
    this.spotlightIndex = -1;
    this.hoverCell = null; // { x, y }
    this.hoverVertex = null; // { x, y } in 0..width, 0..height
    this.hoverBackstitchIndex = -1;
    this.draftBackstitch = null; // { x1, y1, x2, y2, hex, strands } live rubber-band line
    this.theme = 'light';
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.cssWidth = Math.max(100, Math.floor(rect.width));
    this.cssHeight = Math.max(100, Math.floor(rect.height));
    this.canvas.width = Math.floor(this.cssWidth * this.dpr);
    this.canvas.height = Math.floor(this.cssHeight * this.dpr);
  }

  fitToPattern(pattern) {
    if (!pattern) return;
    const padX = this.showGrid ? RULER_SIZE + 36 : 36;
    const padY = this.showGrid ? RULER_SIZE + 44 : 44;
    const availW = Math.max(80, this.cssWidth - padX * 2);
    const availH = Math.max(80, this.cssHeight - padY * 2);
    const z = Math.min(availW / pattern.width, availH / pattern.height);
    this.zoom = Math.max(4, Math.min(48, z));
    const gridW = pattern.width * this.zoom;
    const gridH = pattern.height * this.zoom;
    const rulerPad = this.showGrid ? RULER_SIZE : 0;
    this.offsetX = rulerPad + (this.cssWidth - rulerPad - gridW) / 2;
    this.offsetY = rulerPad + (this.cssHeight - rulerPad - gridH) / 2;
  }

  zoomAt(screenX, screenY, factor) {
    const newZoom = Math.max(3, Math.min(84, this.zoom * factor));
    const ratio = newZoom / this.zoom;
    this.offsetX = screenX - (screenX - this.offsetX) * ratio;
    this.offsetY = screenY - (screenY - this.offsetY) * ratio;
    this.zoom = newZoom;
  }

  screenToCell(screenX, screenY, pattern) {
    if (!pattern) return null;
    const col = Math.floor((screenX - this.offsetX) / this.zoom);
    const row = Math.floor((screenY - this.offsetY) / this.zoom);
    if (col < 0 || row < 0 || col >= pattern.width || row >= pattern.height) {
      return null;
    }
    return { x: col, y: row };
  }

  screenToVertex(screenX, screenY, pattern) {
    if (!pattern) return null;
    const gx = (screenX - this.offsetX) / this.zoom;
    const gy = (screenY - this.offsetY) / this.zoom;
    if (gx < -0.65 || gy < -0.65 || gx > pattern.width + 0.65 || gy > pattern.height + 0.65) {
      return null;
    }
    return {
      x: Math.max(0, Math.min(pattern.width, Math.round(gx))),
      y: Math.max(0, Math.min(pattern.height, Math.round(gy))),
    };
  }

  findBackstitchNear(screenX, screenY, pattern, maxDistPx = null) {
    if (!pattern || !pattern.backstitch || pattern.backstitch.length === 0) return -1;
    const threshold = maxDistPx ?? Math.max(15, this.zoom * 0.45);
    const thresholdSq = threshold * threshold;
    const z = this.zoom;
    const ox = this.offsetX;
    const oy = this.offsetY;

    let bestIdx = -1;
    let bestSq = thresholdSq;

    for (let i = 0; i < pattern.backstitch.length; i++) {
      const seg = pattern.backstitch[i];
      const ax = ox + seg.x1 * z;
      const ay = oy + seg.y1 * z;
      const bx = ox + seg.x2 * z;
      const by = oy + seg.y2 * z;
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      let t = 0;
      if (lenSq > 0.0001) {
        t = Math.max(0, Math.min(1, ((screenX - ax) * dx + (screenY - ay) * dy) / lenSq));
      }
      const projX = ax + t * dx;
      const projY = ay + t * dy;
      const dSq = (screenX - projX) ** 2 + (screenY - projY) ** 2;
      if (dSq <= bestSq) {
        bestSq = dSq;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  render(pattern) {
    const ctx = this.ctx;
    const isDark = this.theme === 'dark';
    const bgDesk = isDark ? '#12100e' : '#e5dfd2';
    const aidaCloth = isDark ? '#28241f' : '#faf6ee';
    const aidaDot = isDark ? 'rgba(255,248,236,0.08)' : 'rgba(92,78,58,0.13)';

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Desk backdrop
    ctx.fillStyle = bgDesk;
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    if (!pattern) {
      ctx.restore();
      return;
    }

    const { width, height, palette, grid, completed } = pattern;
    const z = this.zoom;
    const ox = this.offsetX;
    const oy = this.offsetY;
    const boardW = width * z;
    const boardH = height * z;

    // Subtle drop shadow under Aida cloth board
    ctx.save();
    ctx.shadowColor = isDark ? 'rgba(0,0,0,0.55)' : 'rgba(36,31,26,0.16)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = this.chartMode === 'bw-symbol' ? '#ffffff' : aidaCloth;
    ctx.fillRect(ox, oy, boardW, boardH);
    ctx.restore();

    // Compute visible cell window (frustum culling for smooth 60fps on giant charts)
    const rulerOffset = this.showGrid ? RULER_SIZE : 0;
    const startCol = Math.max(0, Math.floor((rulerOffset - ox) / z));
    const endCol = Math.min(width - 1, Math.ceil((this.cssWidth - ox) / z));
    const startRow = Math.max(0, Math.floor((rulerOffset - oy) / z));
    const endRow = Math.min(height - 1, Math.ceil((this.cssHeight - oy) / z));

    const drawSymbols = z >= 10 && this.chartMode !== 'stitch-preview';
    const fontSize = Math.max(8, Math.floor(z * 0.56));
    if (drawSymbols) {
      ctx.font = `700 ${fontSize}px "Segoe UI Symbol", "Apple Symbols", -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
    }

    const spotlight = this.spotlightIndex;

    // Pass 1: Cells, symbols, and progress overlays
    for (let r = startRow; r <= endRow; r++) {
      const cy = oy + r * z;
      const rowBase = r * width;
      for (let c = startCol; c <= endCol; c++) {
        const cx = ox + c * z;
        const idx = rowBase + c;
        const colorIdx = grid[idx];
        const comp = completed[idx]; // 0 = open, 1 = completed, 2 = working highlight

        if (colorIdx < 0 || colorIdx >= palette.length) {
          // Empty unstitched Aida cloth
          if (z >= 10 && this.chartMode === 'stitch-preview') {
            ctx.fillStyle = aidaDot;
            ctx.fillRect(cx + 1, cy + 1, 2, 2);
          }
          continue;
        }

        const color = palette[colorIdx];
        const isSpotlighted = spotlight >= 0 && colorIdx === spotlight;
        const isDimmedBySpotlight = spotlight >= 0 && colorIdx !== spotlight;

        // Cell fill & base symbol / stitch
        if (comp === 1 && this.completedStyle === 'hide') {
          ctx.fillStyle = isDark ? '#25221e' : '#f2ede3';
          ctx.fillRect(cx, cy, z + 0.4, z + 0.4);
        } else if (comp === 1 && this.completedStyle === 'stitched-x') {
          // Render completed cell as a real finished X-stitch on Aida!
          ctx.fillStyle = aidaCloth;
          ctx.fillRect(cx, cy, z + 0.4, z + 0.4);
          drawRealisticX(ctx, cx, cy, z, color);
        } else if (this.chartMode === 'stitch-preview') {
          drawRealisticX(ctx, cx, cy, z, color);
        } else if (this.chartMode === 'bw-symbol') {
          ctx.fillStyle = isSpotlighted ? '#fff3c4' : '#ffffff';
          ctx.fillRect(cx, cy, z + 0.4, z + 0.4);
          if (drawSymbols) {
            ctx.fillStyle = isDimmedBySpotlight ? 'rgba(20,18,16,0.22)' : '#141210';
            ctx.fillText(color.symbol, cx + z * 0.5, cy + z * 0.52);
          }
        } else if (this.chartMode === 'colored-symbol') {
          ctx.fillStyle = isSpotlighted ? '#fff6d6' : (isDark ? '#23201c' : '#ffffff');
          ctx.fillRect(cx, cy, z + 0.4, z + 0.4);
          if (drawSymbols) {
            ctx.fillStyle = color.hex;
            if (isDimmedBySpotlight) ctx.globalAlpha = 0.24;
            ctx.fillText(color.symbol, cx + z * 0.5, cy + z * 0.52);
            if (isDimmedBySpotlight) ctx.globalAlpha = 1.0;
          }
        } else {
          // 'color-symbol' (default)
          ctx.fillStyle = color.hex;
          ctx.fillRect(cx, cy, z + 0.4, z + 0.4);
          if (isDimmedBySpotlight) {
            ctx.fillStyle = isDark ? 'rgba(18, 16, 14, 0.72)' : 'rgba(246, 241, 231, 0.74)';
            ctx.fillRect(cx, cy, z + 0.4, z + 0.4);
          }
          if (drawSymbols) {
            ctx.fillStyle = isDimmedBySpotlight
              ? (isDark ? 'rgba(255,255,255,0.2)' : 'rgba(20,18,16,0.22)')
              : color.ink;
            ctx.fillText(color.symbol, cx + z * 0.5, cy + z * 0.52);
          }
        }

        // Spotlight border ring for active thread isolation
        if (isSpotlighted && comp !== 1 && z >= 8) {
          ctx.strokeStyle = '#141210';
          ctx.lineWidth = Math.max(1.2, z * 0.08);
          ctx.strokeRect(cx + 0.8, cy + 0.8, z - 1.6, z - 1.6);
        }

        // Secondary Working Highlighter overlay (comp === 2)
        if (comp === 2) {
          ctx.fillStyle = 'rgba(255, 224, 66, 0.45)';
          ctx.fillRect(cx, cy, z + 0.3, z + 0.3);
          if (z >= 9) {
            ctx.strokeStyle = 'rgba(184, 125, 0, 0.85)';
            ctx.lineWidth = 1.4;
            ctx.strokeRect(cx + 1, cy + 1, z - 2, z - 2);
          }
        }

        // Completed Stitch overlay (comp === 1) — unmistakable at EVERY zoom level
        if (comp === 1) {
          if (this.completedStyle === 'dim-check') {
            ctx.fillStyle = isDark ? 'rgba(16, 68, 48, 0.72)' : 'rgba(22, 130, 88, 0.54)';
            ctx.fillRect(cx, cy, z + 0.3, z + 0.3);
            if (z >= 7) {
              ctx.strokeStyle = isDark ? '#6ee7b7' : '#ffffff';
              ctx.lineWidth = Math.max(1.5, z * 0.13);
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              ctx.beginPath();
              ctx.moveTo(cx + z * 0.20, cy + z * 0.54);
              ctx.lineTo(cx + z * 0.42, cy + z * 0.75);
              ctx.lineTo(cx + z * 0.82, cy + z * 0.26);
              ctx.stroke();
            }
          } else if (this.completedStyle === 'cross-out') {
            ctx.fillStyle = isDark ? 'rgba(18,16,14,0.52)' : 'rgba(255,255,255,0.54)';
            ctx.fillRect(cx, cy, z + 0.3, z + 0.3);
            ctx.strokeStyle = isDark ? 'rgba(248, 130, 96, 0.95)' : 'rgba(179, 84, 54, 0.92)';
            ctx.lineWidth = Math.max(1.3, z * 0.12);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(cx + z * 0.14, cy + z * 0.14);
            ctx.lineTo(cx + z * 0.86, cy + z * 0.86);
            ctx.moveTo(cx + z * 0.86, cy + z * 0.14);
            ctx.lineTo(cx + z * 0.14, cy + z * 0.86);
            ctx.stroke();
          }
        }
      }
    }

    // Pass 2: Standard Cross-Stitch Gridlines (1x1 thin, 5x5 subtle, 10x10 bold)
    if (this.showGrid) {
      const thinLine = isDark ? 'rgba(255, 245, 232, 0.15)' : 'rgba(36, 31, 26, 0.18)';
      const midLine = isDark ? 'rgba(255, 245, 232, 0.28)' : 'rgba(36, 31, 26, 0.34)';
      const majorLine = isDark ? 'rgba(245, 232, 210, 0.68)' : 'rgba(36, 31, 26, 0.76)';

      if (z >= 7) {
        ctx.beginPath();
        ctx.strokeStyle = thinLine;
        ctx.lineWidth = 1;
        for (let c = startCol; c <= endCol + 1; c++) {
          if (c % 5 === 0) continue;
          const x = Math.round(ox + c * z) + 0.5;
          ctx.moveTo(x, oy + startRow * z);
          ctx.lineTo(x, oy + (endRow + 1) * z);
        }
        for (let r = startRow; r <= endRow + 1; r++) {
          if (r % 5 === 0) continue;
          const y = Math.round(oy + r * z) + 0.5;
          ctx.moveTo(ox + startCol * z, y);
          ctx.lineTo(ox + (endCol + 1) * z, y);
        }
        ctx.stroke();
      }

      // 5x5 midlines
      if (z >= 5) {
        ctx.beginPath();
        ctx.strokeStyle = midLine;
        ctx.lineWidth = 1;
        for (let c = Math.ceil(startCol / 5) * 5; c <= endCol + 1; c += 5) {
          if (c % 10 === 0) continue;
          const x = Math.round(ox + c * z) + 0.5;
          ctx.moveTo(x, oy + startRow * z);
          ctx.lineTo(x, oy + (endRow + 1) * z);
        }
        for (let r = Math.ceil(startRow / 5) * 5; r <= endRow + 1; r += 5) {
          if (r % 10 === 0) continue;
          const y = Math.round(oy + r * z) + 0.5;
          ctx.moveTo(ox + startCol * z, y);
          ctx.lineTo(ox + (endCol + 1) * z, y);
        }
        ctx.stroke();
      }

      // 10x10 standard bold counting lines
      ctx.beginPath();
      ctx.strokeStyle = majorLine;
      ctx.lineWidth = z >= 14 ? 1.8 : 1.3;
      for (let c = Math.ceil(startCol / 10) * 10; c <= endCol + 1; c += 10) {
        const x = Math.round(ox + c * z) + 0.5;
        ctx.moveTo(x, oy);
        ctx.lineTo(x, oy + boardH);
      }
      for (let r = Math.ceil(startRow / 10) * 10; r <= endRow + 1; r += 10) {
        const y = Math.round(oy + r * z) + 0.5;
        ctx.moveTo(ox, y);
        ctx.lineTo(ox + boardW, y);
      }
      ctx.stroke();

      // Outer chart border
      ctx.strokeStyle = majorLine;
      ctx.lineWidth = 2;
      ctx.strokeRect(ox, oy, boardW, boardH);
    }

    // Pass 3: Standard Center-Point Crosshair & Arrows
    if (this.showCenter) {
      const midX = ox + (width / 2) * z;
      const midY = oy + (height / 2) * z;
      ctx.save();
      ctx.strokeStyle = 'rgba(179, 84, 54, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(midX, oy);
      ctx.lineTo(midX, oy + boardH);
      ctx.moveTo(ox, midY);
      ctx.lineTo(ox + boardW, midY);
      ctx.stroke();
      ctx.restore();
    }

    // Pass 3.5: Backstitch Outlines (drawn cleanly on top of stitches & gridlines)
    if (this.showBackstitch && pattern.backstitch && pattern.backstitch.length > 0) {
      for (let i = 0; i < pattern.backstitch.length; i++) {
        const seg = pattern.backstitch[i];
        // Quick viewport cull
        const minC = Math.min(seg.x1, seg.x2);
        const maxC = Math.max(seg.x1, seg.x2);
        const minR = Math.min(seg.y1, seg.y2);
        const maxR = Math.max(seg.y1, seg.y2);
        if (maxC < startCol - 1 || minC > endCol + 2 || maxR < startRow - 1 || minR > endRow + 2) {
          continue;
        }
        drawBackstitchLine(
          ctx,
          ox + seg.x1 * z,
          oy + seg.y1 * z,
          ox + seg.x2 * z,
          oy + seg.y2 * z,
          seg,
          z,
          this.chartMode,
          this.completedStyle,
          i === this.hoverBackstitchIndex
        );
      }
    }

    // Live rubber-band backstitch preview while dragging from hole A to hole B
    if (this.draftBackstitch) {
      const d = this.draftBackstitch;
      const ax = ox + d.x1 * z;
      const ay = oy + d.y1 * z;
      const bx = ox + d.x2 * z;
      const by = oy + d.y2 * z;
      const dotR = Math.max(4.5, Math.min(8, z * 0.25));

      ctx.save();
      ctx.lineCap = 'round';
      // Bright outer casing for unmistakable drag preview
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.lineWidth = Math.max(4.5, z * 0.24);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();

      // Preview line in active thread color with subtle dash if still dragging
      ctx.strokeStyle = d.hex || '#000000';
      ctx.lineWidth = Math.max(2.2, z * (d.strands >= 2 ? 0.18 : 0.13));
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();

      // Start & end hole anchor rings
      for (const [px, py, fill] of [[ax, ay, '#2f4b82'], [bx, by, '#b35436']]) {
        ctx.fillStyle = fill;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, dotR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Pass 4: Hover cell or vertex snap indicator
    if (this.hoverVertex) {
      const vx = ox + this.hoverVertex.x * z;
      const vy = oy + this.hoverVertex.y * z;
      ctx.save();
      ctx.fillStyle = '#2f4b82';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(vx, vy, Math.max(4, Math.min(7, z * 0.22)), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (this.hoverCell) {
      const { x, y } = this.hoverCell;
      if (x >= 0 && y >= 0 && x < width && y < height) {
        ctx.strokeStyle = '#b35436';
        ctx.lineWidth = 2;
        ctx.strokeRect(ox + x * z + 1, oy + y * z + 1, z - 2, z - 2);
      }
    }

    // Pass 5: Sticky Top & Left 10-Stitch Counting Rulers + Center Arrows
    if (this.showGrid) {
      this._drawRulers(ctx, pattern, isDark);
    }

    ctx.restore();
  }

  _drawRulers(ctx, pattern, isDark) {
    const { width, height } = pattern;
    const z = this.zoom;
    const ox = this.offsetX;
    const oy = this.offsetY;
    const rSize = RULER_SIZE;

    const rulerBg = isDark ? '#211e1a' : '#fbf8f2';
    const rulerBorder = isDark ? '#3a342d' : '#d8cebc';
    const rulerInk = isDark ? '#b8aea0' : '#5e554a';

    // Top ruler bar
    ctx.fillStyle = rulerBg;
    ctx.fillRect(0, 0, this.cssWidth, rSize);
    // Left ruler bar
    ctx.fillRect(0, 0, rSize, this.cssHeight);

    ctx.strokeStyle = rulerBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, rSize + 0.5);
    ctx.lineTo(this.cssWidth, rSize + 0.5);
    ctx.moveTo(rSize + 0.5, 0);
    ctx.lineTo(rSize + 0.5, this.cssHeight);
    ctx.stroke();

    ctx.font = '600 10.5px ui-monospace, "SF Mono", Consolas, monospace';
    ctx.fillStyle = rulerInk;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const step = z < 5 ? 20 : 10;
    for (let c = step; c <= width; c += step) {
      const sx = ox + c * z;
      if (sx < rSize + 8 || sx > this.cssWidth - 8) continue;
      ctx.fillText(String(c), sx, rSize * 0.52);
      ctx.beginPath();
      ctx.moveTo(sx, rSize - 4);
      ctx.lineTo(sx, rSize);
      ctx.stroke();
    }

    ctx.textAlign = 'right';
    for (let r = step; r <= height; r += step) {
      const sy = oy + r * z;
      if (sy < rSize + 8 || sy > this.cssHeight - 8) continue;
      ctx.fillText(String(r), rSize - 6, sy);
      ctx.beginPath();
      ctx.moveTo(rSize - 4, sy);
      ctx.lineTo(rSize, sy);
      ctx.stroke();
    }

    // Standard Center Arrows (▼ on top margin, ▶ on left margin)
    if (this.showCenter) {
      const midX = ox + (width / 2) * z;
      const midY = oy + (height / 2) * z;
      ctx.fillStyle = '#b35436';
      if (midX > rSize + 4 && midX < this.cssWidth - 4) {
        ctx.beginPath();
        ctx.moveTo(midX, rSize - 1);
        ctx.lineTo(midX - 5, rSize - 9);
        ctx.lineTo(midX + 5, rSize - 9);
        ctx.closePath();
        ctx.fill();
      }
      if (midY > rSize + 4 && midY < this.cssHeight - 4) {
        ctx.beginPath();
        ctx.moveTo(rSize - 1, midY);
        ctx.lineTo(rSize - 9, midY - 5);
        ctx.lineTo(rSize - 9, midY + 5);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Top-left corner square showing dimensions
    ctx.fillStyle = rulerBg;
    ctx.fillRect(0, 0, rSize, rSize);
    ctx.strokeStyle = rulerBorder;
    ctx.strokeRect(0, 0, rSize, rSize);
    ctx.fillStyle = '#b35436';
    ctx.textAlign = 'center';
    ctx.font = '700 10px ui-monospace, monospace';
    ctx.fillText('×', rSize / 2, rSize / 2 + 0.5);
  }
}
