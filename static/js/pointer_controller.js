/**
 * iPadOS Apple Pencil, Multi-Touch, and Desktop Pointer Controller.
 *
 * Key iPad + Stylus ergonomics:
 * - True Palm Rejection ('stylusOnly' mode): pointerType === 'pen' draws/marks
 *   cells immediately, while fingers ('touch') ONLY pan (1-finger) and
 *   pinch-zoom (2-finger). Resting a palm on the screen will never mark cells.
 * - Automatic pinch-zoom guard: even when 'stylusOnly' is OFF, if a second
 *   finger touches down within 120ms of the first finger, any tiny initial
 *   tap stroke is cleanly cancelled/rolled back and transitioned to pinch-zoom.
 * - Bresenham cell line interpolation guarantees continuous gap-free marking
 *   even when swiping the Apple Pencil rapidly across the pattern.
 */

function bresenhamCells(x0, y0, x1, y1) {
  const cells = [];
  let dx = Math.abs(x1 - x0);
  let dy = Math.abs(y1 - y0);
  let sx = x0 < x1 ? 1 : -1;
  let sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let cx = x0;
  let cy = y0;
  while (true) {
    cells.push({ x: cx, y: cy });
    if (cx === x1 && cy === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
  return cells;
}

export class PointerController {
  constructor(canvas, renderer, callbacks) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.cb = callbacks;

    this.stylusOnly = false;
    this.spaceDown = false;
    this.seenPen = false;

    this.activePointers = new Map(); // pointerId -> { x, y, type }
    this.mode = 'idle'; // 'idle' | 'draw' | 'pan' | 'pinch'
    this.drawPointerId = null;
    this.drawStartTime = 0;
    this.lastCell = null;
    this.lastVertex = null;
    this.dragStartVertex = null;
    this.lastHitPoint = null;
    this.lastPanPoint = null;
    this.lastPinch = null;

    this._bindEvents();
  }

  _localCoords(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  _bindEvents() {
    const el = this.canvas;

    // Prevent Safari iOS gesture zoom / scrolling bounce on the canvas
    el.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
    el.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    el.addEventListener('pointerdown', (e) => this._onDown(e));
    el.addEventListener('pointermove', (e) => this._onMove(e));
    el.addEventListener('pointerup', (e) => this._onUp(e));
    el.addEventListener('pointercancel', (e) => this._onUp(e));
    el.addEventListener('pointerleave', () => {
      if (this.mode === 'idle') {
        this.renderer.hoverCell = null;
        this.renderer.hoverVertex = null;
        this.renderer.hoverBackstitchIndex = -1;
        this.cb.onHoverCell(null);
      }
    });

    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const pt = this._localCoords(e);
        const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
        this.renderer.zoomAt(pt.x, pt.y, factor);
        this.cb.onViewportChange();
      },
      { passive: false }
    );

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !this._isTyping(e.target)) {
        this.spaceDown = true;
        this.canvas.style.cursor = 'grab';
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        this.canvas.style.cursor = 'crosshair';
      }
    });
  }

  _isTyping(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  _onDown(e) {
    if (!this.cb.getPattern()) return;
    e.preventDefault();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }

    const pt = this._localCoords(e);
    const pType = e.pointerType || 'mouse';

    // Notify app first time Apple Pencil / stylus touches canvas
    if (pType === 'pen' && !this.seenPen) {
      this.seenPen = true;
      if (this.cb.onPenDetected) this.cb.onPenDetected();
    }

    this.activePointers.set(e.pointerId, { x: pt.x, y: pt.y, type: pType });

    // Check if 2+ touch fingers -> Pinch-to-zoom & two-finger pan!
    const touchPointers = [...this.activePointers.values()].filter((p) => p.type === 'touch');
    if (touchPointers.length >= 2) {
      // If a touch draw stroke just started milliseconds ago, cancel/rollback it cleanly
      if (this.mode === 'draw' && performance.now() - this.drawStartTime < 150) {
        this.cb.onCancelStroke();
      } else if (this.mode === 'draw') {
        this.cb.onEndStroke();
      }
      this.mode = 'pinch';
      this.drawPointerId = null;
      this.lastPinch = this._computePinch(touchPointers[0], touchPointers[1]);
      return;
    }

    // If a pen stroke is currently in progress, completely ignore resting palms / stray touches!
    if (this.mode === 'draw' && pType === 'touch') {
      return;
    }

    const currentTool = this.cb.getTool();
    const isMiddleOrRight = pType === 'mouse' && (e.button === 1 || e.button === 2);
    const forcePan =
      currentTool === 'pan' ||
      this.spaceDown ||
      isMiddleOrRight ||
      (this.stylusOnly && pType === 'touch');

    if (forcePan) {
      this.mode = 'pan';
      this.lastPanPoint = pt;
      this.canvas.style.cursor = 'grabbing';
      return;
    }

    // Backstitch (Outline) tools operate on grid corners or segment proximity
    if (currentTool === 'backstitch-draw') {
      const vertex = this.renderer.screenToVertex(pt.x, pt.y, this.cb.getPattern());
      if (!vertex) {
        this.mode = 'pan';
        this.lastPanPoint = pt;
        return;
      }
      this.mode = 'draw';
      this.drawPointerId = e.pointerId;
      this.drawStartTime = performance.now();
      this.dragStartVertex = vertex;
      this.lastVertex = vertex;
      this.renderer.hoverVertex = vertex;
      this.cb.onBackstitchDraftStart(vertex);
      return;
    }

    if (currentTool === 'backstitch-mark' || currentTool === 'backstitch-erase') {
      this.mode = 'draw';
      this.drawPointerId = e.pointerId;
      this.drawStartTime = performance.now();
      this.lastHitPoint = pt;
      this.cb.onBeginBackstitchHit(pt);
      return;
    }

    // Begin Drawing / Marking / Filling / Picking Stroke
    const cell = this.renderer.screenToCell(pt.x, pt.y, this.cb.getPattern());
    if (!cell) {
      // Clicking outside the pattern board gently pans instead of doing nothing
      this.mode = 'pan';
      this.lastPanPoint = pt;
      return;
    }

    this.mode = 'draw';
    this.drawPointerId = e.pointerId;
    this.drawStartTime = performance.now();
    this.lastCell = cell;
    this.cb.onBeginStroke(cell, pType);
  }

  _onMove(e) {
    const pattern = this.cb.getPattern();
    if (!pattern) return;
    const pt = this._localCoords(e);

    if (this.activePointers.has(e.pointerId)) {
      const prev = this.activePointers.get(e.pointerId);
      prev.x = pt.x;
      prev.y = pt.y;
    }

    if (this.mode === 'pinch') {
      const touchPointers = [...this.activePointers.values()].filter((p) => p.type === 'touch');
      if (touchPointers.length >= 2 && this.lastPinch) {
        const cur = this._computePinch(touchPointers[0], touchPointers[1]);
        // Pan by midpoint delta
        this.renderer.offsetX += cur.cx - this.lastPinch.cx;
        this.renderer.offsetY += cur.cy - this.lastPinch.cy;
        // Zoom anchored at current midpoint
        if (this.lastPinch.dist > 8) {
          const factor = cur.dist / this.lastPinch.dist;
          this.renderer.zoomAt(cur.cx, cur.cy, factor);
        }
        this.lastPinch = cur;
        this.cb.onViewportChange();
      }
      return;
    }

    if (this.mode === 'pan' && this.lastPanPoint) {
      this.renderer.offsetX += pt.x - this.lastPanPoint.x;
      this.renderer.offsetY += pt.y - this.lastPanPoint.y;
      this.lastPanPoint = pt;
      this.cb.onViewportChange();
      return;
    }

    const currentTool = this.cb.getTool();
    if (this.mode === 'draw' && e.pointerId === this.drawPointerId) {
      if (currentTool === 'backstitch-draw') {
        const vertex = this.renderer.screenToVertex(pt.x, pt.y, pattern);
        if (vertex && this.dragStartVertex) {
          if (!this.lastVertex || vertex.x !== this.lastVertex.x || vertex.y !== this.lastVertex.y) {
            this.lastVertex = vertex;
            this.renderer.hoverVertex = vertex;
            this.cb.onBackstitchDraftMove(this.dragStartVertex, vertex);
          }
        }
        return;
      }

      if (currentTool === 'backstitch-mark' || currentTool === 'backstitch-erase') {
        // Sample intermediate points along fast stylus swipes so no thin outline is skipped
        const prev = this.lastHitPoint || pt;
        const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
        const steps = Math.max(1, Math.ceil(dist / 6));
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          this.cb.onBackstitchHitMove({
            x: prev.x + (pt.x - prev.x) * t,
            y: prev.y + (pt.y - prev.y) * t,
          });
        }
        this.lastHitPoint = pt;
        return;
      }

      const cell = this.renderer.screenToCell(pt.x, pt.y, pattern);
      if (cell) {
        if (!this.lastCell) {
          this.cb.onStrokeCells([cell]);
        } else if (cell.x !== this.lastCell.x || cell.y !== this.lastCell.y) {
          const line = bresenhamCells(this.lastCell.x, this.lastCell.y, cell.x, cell.y);
          this.cb.onStrokeCells(line.slice(1));
        }
        this.lastCell = cell;
        this.cb.onHoverCell(cell);
      }
      return;
    }

    // Idle hover (mouse or Apple Pencil hover preview on iPad Pro)
    if (this.mode === 'idle') {
      if (currentTool === 'backstitch-draw') {
        const vertex = this.renderer.screenToVertex(pt.x, pt.y, pattern);
        const prevV = this.renderer.hoverVertex;
        this.renderer.hoverCell = null;
        this.renderer.hoverBackstitchIndex = -1;
        if (vertex?.x !== prevV?.x || vertex?.y !== prevV?.y) {
          this.renderer.hoverVertex = vertex;
          this.cb.onViewportChange();
        }
        return;
      }
      if (currentTool === 'backstitch-mark' || currentTool === 'backstitch-erase') {
        const hitIdx = this.renderer.findBackstitchNear(pt.x, pt.y, pattern);
        this.renderer.hoverCell = null;
        this.renderer.hoverVertex = null;
        if (hitIdx !== this.renderer.hoverBackstitchIndex) {
          this.renderer.hoverBackstitchIndex = hitIdx;
          this.cb.onViewportChange();
        }
        return;
      }
      this.renderer.hoverVertex = null;
      this.renderer.hoverBackstitchIndex = -1;
      const cell = this.renderer.screenToCell(pt.x, pt.y, pattern);
      const prev = this.renderer.hoverCell;
      if ((cell?.x !== prev?.x) || (cell?.y !== prev?.y)) {
        this.renderer.hoverCell = cell;
        this.cb.onHoverCell(cell);
      }
    }
  }

  _onUp(e) {
    this.activePointers.delete(e.pointerId);

    if (this.mode === 'draw' && e.pointerId === this.drawPointerId) {
      if (this.cb.getTool() === 'backstitch-draw' && this.dragStartVertex && this.lastVertex) {
        this.cb.onBackstitchDraftCommit(this.dragStartVertex, this.lastVertex);
      }
      this.cb.onEndStroke();
      this.mode = 'idle';
      this.drawPointerId = null;
      this.lastCell = null;
      this.lastVertex = null;
      this.dragStartVertex = null;
      this.lastHitPoint = null;
      return;
    }

    if (this.mode === 'pinch') {
      const touchPointers = [...this.activePointers.values()].filter((p) => p.type === 'touch');
      if (touchPointers.length < 2) {
        this.mode = 'idle';
        this.lastPinch = null;
      }
      return;
    }

    if (this.mode === 'pan' && this.activePointers.size === 0) {
      this.mode = 'idle';
      this.lastPanPoint = null;
      this.canvas.style.cursor = this.spaceDown ? 'grab' : 'crosshair';
    }
  }

  _computePinch(p1, p2) {
    const cx = (p1.x + p2.x) / 2;
    const cy = (p1.y + p2.y) / 2;
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    return { cx, cy, dist };
  }
}
