/**
 * High-resolution Printable Chart & Floss Key Exporter.
 *
 * Generates:
 * 1. High-resolution PNG chart with header, 10x10 numbered grid, center arrows,
 *    chosen standard chart style, and a complete DMC/Anchor/Cosmo Floss Key.
 * 2. Browser print-ready HTML sheet.
 * 3. Portable JSON backup file.
 */

import { drawBackstitchLine, drawRealisticX } from './canvas_renderer.js';

function summarizeBackstitchThreads(backstitch) {
  const map = new Map();
  for (const seg of backstitch || []) {
    const key = `${seg.brand || 'DMC'}:${seg.code || '310'}:${seg.strands || 1}`;
    if (!map.has(key)) {
      map.set(key, {
        code: seg.code || '310',
        brand: seg.brand || 'DMC',
        name: seg.name || 'Black',
        hex: seg.hex || '#000000',
        anchor: seg.anchor || '',
        cosmo: seg.cosmo || '',
        jp_coats: seg.jp_coats || '',
        strands: seg.strands || 1,
        count: 0,
      });
    }
    map.get(key).count += 1;
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

function formatBrandCode(entry, brandDisplay) {
  if (brandDisplay === 'anchor' && entry.anchor) return `Anchor ${entry.anchor} (DMC ${entry.code})`;
  if (brandDisplay === 'cosmo' && entry.cosmo) return `Cosmo ${entry.cosmo} (DMC ${entry.code})`;
  if (brandDisplay === 'jp_coats' && entry.jp_coats) return `J&P ${entry.jp_coats} (DMC ${entry.code})`;
  return `${entry.brand} ${entry.code}`;
}

export function buildChartExportCanvas(pattern, options = {}) {
  const style = options.style || 'color-symbol';
  const includeProgress = Boolean(options.includeProgress);
  const brandDisplay = pattern.thread_brand_display || 'dmc';

  const { width, height, palette, grid, completed, fabric_count } = pattern;
  const backstitch = pattern.backstitch || [];
  const bsSummary = summarizeBackstitchThreads(backstitch);
  // Choose crisp cell size so exported chart stays legible without blowing browser canvas limits
  const maxBoardPx = 3200;
  const cell = Math.max(10, Math.min(28, Math.floor(maxBoardPx / Math.max(width, height, 1))));
  const ruler = 34;
  const pad = 44;
  const headerH = 86;

  const boardW = width * cell;
  const boardH = height * cell;
  const canvasW = Math.max(920, boardW + ruler + pad * 2);

  // Floss Key multi-column layout underneath chart
  const colW = 290;
  const cols = Math.max(2, Math.floor((canvasW - pad * 2) / colW));
  const rowH = 34;
  const legendRows = Math.ceil(palette.length / cols);
  const bsRows = Math.ceil(bsSummary.length / cols);
  const bsSectionH = bsSummary.length > 0 ? 48 + bsRows * rowH : 0;
  const legendH = (palette.length > 0 ? 58 + legendRows * rowH + 24 : 24) + bsSectionH;
  const canvasH = headerH + ruler + boardH + 40 + legendH + pad;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');

  // Paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Title Header
  ctx.fillStyle = '#1C1814';
  ctx.font = 'bold 28px Georgia, serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(pattern.title || 'Cross-Stitch Pattern', pad, 24);

  const eff = fabric_count >= 28 ? fabric_count / 2 : fabric_count;
  const inW = (width / eff).toFixed(1);
  const inH = (height / eff).toFixed(1);
  const cmW = ((width / eff) * 2.54).toFixed(1);
  const cmH = ((height / eff) * 2.54).toFixed(1);
  ctx.fillStyle = '#5E554A';
  ctx.font = '14px -apple-system, Segoe UI, sans-serif';
  ctx.fillText(
    `${width} × ${height} stitches  ·  ${fabric_count}-ct fabric (${inW}" × ${inH}" / ${cmW} × ${cmH} cm)  ·  ${palette.length} colors  ·  ${pattern.total_stitches.toLocaleString()} total stitches`,
    pad,
    58
  );

  // Board origin (centered horizontally if narrow)
  const ox = Math.max(pad + ruler, Math.floor((canvasW - boardW) / 2));
  const oy = headerH + ruler;

  // Cloth base
  ctx.fillStyle = style === 'stitch-preview' ? '#FAF6EE' : '#FFFFFF';
  ctx.fillRect(ox, oy, boardW, boardH);

  // Draw cells
  const fontSize = Math.max(8, Math.floor(cell * 0.58));
  ctx.font = `bold ${fontSize}px "Segoe UI Symbol", "Apple Symbols", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const idx = r * width + c;
      const ci = grid[idx];
      if (ci < 0 || ci >= palette.length) continue;
      const col = palette[ci];
      const cx = ox + c * cell;
      const cy = oy + r * cell;

      if (style === 'stitch-preview') {
        drawRealisticX(ctx, cx, cy, cell, col);
      } else if (style === 'bw-symbol') {
        ctx.fillStyle = '#141210';
        ctx.fillText(col.symbol, cx + cell / 2, cy + cell / 2 + 0.5);
      } else if (style === 'colored-symbol') {
        ctx.fillStyle = col.hex;
        ctx.fillText(col.symbol, cx + cell / 2, cy + cell / 2 + 0.5);
      } else {
        ctx.fillStyle = col.hex;
        ctx.fillRect(cx, cy, cell, cell);
        ctx.fillStyle = col.ink;
        ctx.fillText(col.symbol, cx + cell / 2, cy + cell / 2 + 0.5);
      }

      if (includeProgress && completed[idx] === 1) {
        ctx.fillStyle = 'rgba(46, 111, 86, 0.34)';
        ctx.fillRect(cx, cy, cell, cell);
        ctx.strokeStyle = '#134E37';
        ctx.lineWidth = Math.max(1.2, cell * 0.1);
        ctx.beginPath();
        ctx.moveTo(cx + cell * 0.2, cy + cell * 0.55);
        ctx.lineTo(cx + cell * 0.42, cy + cell * 0.76);
        ctx.lineTo(cx + cell * 0.8, cy + cell * 0.26);
        ctx.stroke();
      }
    }
  }

  // Standard gridlines (1x1, 10x10 bold)
  if (style !== 'stitch-preview') {
    ctx.strokeStyle = 'rgba(30, 26, 22, 0.22)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let c = 0; c <= width; c++) {
      if (c % 10 === 0) continue;
      ctx.moveTo(ox + c * cell + 0.5, oy);
      ctx.lineTo(ox + c * cell + 0.5, oy + boardH);
    }
    for (let r = 0; r <= height; r++) {
      if (r % 10 === 0) continue;
      ctx.moveTo(ox, oy + r * cell + 0.5);
      ctx.lineTo(ox + boardW, oy + r * cell + 0.5);
    }
    ctx.stroke();

    ctx.strokeStyle = '#1C1814';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let c = 0; c <= width; c += 10) {
      ctx.moveTo(ox + c * cell + 0.5, oy);
      ctx.lineTo(ox + c * cell + 0.5, oy + boardH);
    }
    for (let r = 0; r <= height; r += 10) {
      ctx.moveTo(ox, oy + r * cell + 0.5);
      ctx.lineTo(ox + boardW, oy + r * cell + 0.5);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = '#1C1814';
  ctx.lineWidth = 2;
  ctx.strokeRect(ox, oy, boardW, boardH);

  // Backstitch Outlines on exported chart
  if (backstitch.length > 0) {
    for (const seg of backstitch) {
      const renderSeg = includeProgress ? seg : { ...seg, done: false };
      drawBackstitchLine(
        ctx,
        ox + seg.x1 * cell,
        oy + seg.y1 * cell,
        ox + seg.x2 * cell,
        oy + seg.y2 * cell,
        renderSeg,
        cell,
        style,
        'dim-check'
      );
    }
  }

  // Rulers & Center Arrows
  ctx.fillStyle = '#4A433B';
  ctx.font = 'bold 11px ui-monospace, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  for (let c = 10; c <= width; c += 10) {
    ctx.fillText(String(c), ox + c * cell, oy - 7);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let r = 10; r <= height; r += 10) {
    ctx.fillText(String(r), ox - 8, oy + r * cell);
  }

  // Center arrows
  const midX = ox + (width / 2) * cell;
  const midY = oy + (height / 2) * cell;
  ctx.fillStyle = '#B35436';
  ctx.beginPath();
  ctx.moveTo(midX, oy - 2);
  ctx.lineTo(midX - 6, oy - 12);
  ctx.lineTo(midX + 6, oy - 12);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(ox - 2, midY);
  ctx.lineTo(ox - 12, midY - 6);
  ctx.lineTo(ox - 12, midY + 6);
  ctx.closePath();
  ctx.fill();

  // Floss Key Legend underneath
  const legendTop = oy + boardH + 40;
  ctx.fillStyle = '#1C1814';
  ctx.font = 'bold 18px Georgia, serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Floss Key & Thread Shopping Guide', pad, legendTop);

  ctx.strokeStyle = '#D9CEBC';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, legendTop + 26);
  ctx.lineTo(canvasW - pad, legendTop + 26);
  ctx.stroke();

  const startY = legendTop + 38;
  palette.forEach((entry, idx) => {
    const colIdx = Math.floor(idx / legendRows);
    const rowIdx = idx % legendRows;
    const x = pad + colIdx * ((canvasW - pad * 2) / cols);
    const y = startY + rowIdx * rowH;

    // Symbol swatch box
    ctx.fillStyle = entry.hex;
    ctx.fillRect(x, y, 24, 24);
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, 24, 24);

    ctx.fillStyle = entry.ink;
    ctx.font = 'bold 14px "Segoe UI Symbol", "Apple Symbols", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(entry.symbol, x + 12, y + 12.5);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#1C1814';
    ctx.font = 'bold 12.5px -apple-system, Segoe UI, sans-serif';
    ctx.fillText(formatBrandCode(entry, brandDisplay), x + 32, y + 7);

    ctx.fillStyle = '#5E554A';
    ctx.font = '11.5px -apple-system, Segoe UI, sans-serif';
    const skeins = Math.max(1, Math.ceil(entry.skeins || 0.01));
    ctx.fillText(`${entry.name} · ${entry.stitches} st (~${skeins} sk)`, x + 32, y + 20);
  });

  // Backstitch / Outlines section in Floss Key (standard published chart format)
  if (bsSummary.length > 0) {
    const bsTop = startY + legendRows * rowH + 18;
    ctx.fillStyle = '#1C1814';
    ctx.font = 'bold 15px Georgia, serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Backstitch / Outlines', pad, bsTop);

    const bsStartY = bsTop + 26;
    bsSummary.forEach((entry, idx) => {
      const colIdx = Math.floor(idx / bsRows);
      const rowIdx = idx % bsRows;
      const x = pad + colIdx * ((canvasW - pad * 2) / cols);
      const y = bsStartY + rowIdx * rowH;

      // Diagonal backstitch swatch box
      ctx.fillStyle = '#FAF6EE';
      ctx.fillRect(x, y, 24, 24);
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, 24, 24);
      ctx.strokeStyle = entry.hex;
      ctx.lineWidth = entry.strands >= 2 ? 3.5 : 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x + 4, y + 20);
      ctx.lineTo(x + 20, y + 4);
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1C1814';
      ctx.font = 'bold 12.5px -apple-system, Segoe UI, sans-serif';
      ctx.fillText(formatBrandCode(entry, brandDisplay), x + 32, y + 7);
      ctx.fillStyle = '#5E554A';
      ctx.font = '11.5px -apple-system, Segoe UI, sans-serif';
      ctx.fillText(
        `${entry.name} · ${entry.strands} str · ${entry.count} lines`,
        x + 32,
        y + 20
      );
    });
  }

  return canvas;
}

export function downloadChartPng(pattern, options) {
  const canvas = buildChartExportCanvas(pattern, options);
  const safeName = (pattern.title || 'cross-stitch-pattern')
    .replace(/[^a-z0-9-_]+/gi, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  const a = document.createElement('a');
  a.download = `${safeName || 'pattern'}-chart.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
}

export function printChartSheet(pattern, options) {
  const canvas = buildChartExportCanvas(pattern, options);
  const dataUrl = canvas.toDataURL('image/png');
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.write(`<!DOCTYPE html>
<html>
<head>
  <title>${escapeHtml(pattern.title)} — Cross-Stitch Chart</title>
  <style>
    body { margin: 0; padding: 16px; background: #fff; text-align: center; font-family: Georgia, serif; }
    img { max-width: 100%; height: auto; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <img src="${dataUrl}" alt="Cross-Stitch Pattern Chart" />
  <script>window.onload = () => { setTimeout(() => window.print(), 180); };<\/script>
</body>
</html>`);
  win.document.close();
  return true;
}

export function downloadPatternJson(pattern) {
  const payload = {
    format: 'cross-stitch-studio-v1',
    exported_at: new Date().toISOString(),
    title: pattern.title,
    width: pattern.width,
    height: pattern.height,
    fabric_count: pattern.fabric_count,
    palette_mode: pattern.palette_mode,
    thread_brand_display: pattern.thread_brand_display,
    palette: pattern.palette,
    grid: pattern.grid,
    completed: pattern.completed,
    backstitch: pattern.backstitch || [],
    owned_threads: pattern.owned_threads || [],
    notes: pattern.notes || '',
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const safeName = (pattern.title || 'pattern').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName || 'pattern'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
