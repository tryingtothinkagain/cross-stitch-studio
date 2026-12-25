/**
 * Cross-Stitch Studio — Main Frontend Application Controller.
 *
 * Manages Library Gallery, Interactive Pattern Studio, Undo/Redo history,
 * Debounced Auto-Save, Official DMC/Anchor/Cosmo Thread Manager, Shopping List,
 * Export/Print, and Local-Network iPad Connection UI.
 */

import { api } from './api.js';
import { PatternCanvasRenderer } from './canvas_renderer.js';
import { PointerController } from './pointer_controller.js';
import { CreatorModal } from './creator_modal.js';
import { downloadChartPng, downloadPatternJson, printChartSheet } from './export_engine.js';

const STARTER_DMC_PALETTE = [
  { code: '310', brand: 'DMC', name: 'Black', r: 0, g: 0, b: 0, hex: '#000000', symbol: '●', ink: '#FFFFFF', anchor: '403', cosmo: '600', jp_coats: '8403' },
  { code: '666', brand: 'DMC', name: 'Bright Red', r: 227, g: 29, b: 66, hex: '#E31D42', symbol: '♥', ink: '#FFFFFF', anchor: '46', cosmo: '800', jp_coats: '3046' },
  { code: '699', brand: 'DMC', name: 'Green', r: 5, g: 101, b: 23, hex: '#056517', symbol: '▲', ink: '#FFFFFF', anchor: '923', cosmo: '373', jp_coats: '' },
  { code: '798', brand: 'DMC', name: 'Delft Blue Dark', r: 70, g: 106, b: 142, hex: '#466A8E', symbol: '◆', ink: '#FFFFFF', anchor: '131', cosmo: '526', jp_coats: '7022' },
  { code: '973', brand: 'DMC', name: 'Canary Bright', r: 255, g: 227, b: 0, hex: '#FFE300', symbol: '★', ink: '#141210', anchor: '', cosmo: '2299', jp_coats: '' },
  { code: 'B5200', brand: 'DMC', name: 'Snow White', r: 255, g: 255, b: 255, hex: '#FFFFFF', symbol: '○', ink: '#141210', anchor: '1', cosmo: '2500', jp_coats: '' },
];

const CLASSIC_OUTLINE_THREADS = [
  { code: '310', brand: 'DMC', name: 'Black', r: 0, g: 0, b: 0, hex: '#000000', anchor: '403', cosmo: '600', jp_coats: '8403' },
  { code: '3371', brand: 'DMC', name: 'Black Brown', r: 30, g: 17, b: 8, hex: '#1E1108', anchor: '382', cosmo: '310', jp_coats: '5382' },
  { code: '3799', brand: 'DMC', name: 'Pewter Gray Vy Dk', r: 66, g: 66, b: 66, hex: '#424242', anchor: '236', cosmo: '2160', jp_coats: '' },
  { code: '823', brand: 'DMC', name: 'Navy Blue Dark', r: 33, g: 48, b: 99, hex: '#213063', anchor: '152', cosmo: '379', jp_coats: '' },
  { code: '938', brand: 'DMC', name: 'Coffee Brown Ult Dk', r: 54, g: 31, b: 14, hex: '#361F0E', anchor: '381', cosmo: '309', jp_coats: '5381' },
  { code: 'B5200', brand: 'DMC', name: 'Snow White', r: 255, g: 255, b: 255, hex: '#FFFFFF', anchor: '1', cosmo: '2500', jp_coats: '' },
];

const MAX_UNDO = 60;

const state = {
  serverInfo: null,
  symbols: [],
  patterns: [],
  current: null, // Full pattern object open in studio
  tool: 'mark-smart',
  activeColorIndex: 0,
  spotlightIndex: -1,
  lockToSpotlight: true,
  legendSort: 'stitches',

  // Active backstitch (outline) settings
  outlineThread: { ...CLASSIC_OUTLINE_THREADS[0] },
  outlineStrands: 1,
  pickingOutlineThread: false,

  // Stroke working variables
  strokeSnapshot: null,
  strokeSmartTarget: 1,
  strokeBsMarkTarget: true,
  strokeDirty: false,

  // History & persistence
  undoStack: [],
  redoStack: [],
  dirtyFlags: { grid: false, completed: false, backstitch: false, meta: false },
  saveTimer: null,
  isSaving: false,

  // Thread modal editing index (-1 = adding new thread)
  editingColorIndex: -1,
};

let renderer = null;
let pointerCtrl = null;
let creatorModal = null;

// ===================== INITIALIZATION =====================
async function init() {
  initTheme();
  bindGlobalModals();
  bindLibraryEvents();
  bindStudioEvents();
  bindThreadModalEvents();
  bindExportEvents();

  creatorModal = new CreatorModal({
    onPatternCreated: (saved) => {
      toast(`Created "${saved.title}"`);
      openStudio(saved.id);
    },
    onError: (msg) => toast(msg, true),
  });

  const canvas = document.getElementById('pattern-canvas');
  renderer = new PatternCanvasRenderer(canvas);
  renderer.theme = document.documentElement.dataset.theme || 'light';

  pointerCtrl = new PointerController(canvas, renderer, {
    getPattern: () => state.current,
    getTool: () => state.tool,
    onPenDetected: () => {
      // Automatically turn on Palm Rejection the first time an Apple Pencil touches!
      if (!pointerCtrl.stylusOnly) {
        setStylusOnly(true);
        toast('Apple Pencil detected — Palm Rejection enabled');
      }
    },
    onViewportChange: () => renderCanvas(),
    onHoverCell: (cell) => updateCellReadout(cell),
    onBeginStroke: (cell) => handleBeginStroke(cell),
    onStrokeCells: (cells) => handleStrokeCells(cells),
    onBackstitchDraftStart: (vertex) => handleBackstitchDraftStart(vertex),
    onBackstitchDraftMove: (v1, v2) => handleBackstitchDraftMove(v1, v2),
    onBackstitchDraftCommit: (v1, v2) => handleBackstitchDraftCommit(v1, v2),
    onBeginBackstitchHit: (pt) => handleBeginBackstitchHit(pt),
    onBackstitchHitMove: (pt) => handleBackstitchHitMove(pt),
    onEndStroke: () => handleEndStroke(),
    onCancelStroke: () => handleCancelStroke(),
  });

  window.addEventListener('resize', () => {
    if (document.getElementById('studio-view').classList.contains('active')) {
      renderer.resize();
      renderCanvas();
    }
  });

  // Save before tab sleeps / navigates away (crucial for iPad Safari!)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave(true);
  });
  window.addEventListener('beforeunload', () => flushSave(true));

  try {
    state.serverInfo = await api.getInfo();
    state.symbols = state.serverInfo.symbols || [];
    document.getElementById('catalog-badge').textContent =
      `${state.serverInfo.thread_count} Official DMC Thread Colors · ${state.serverInfo.primary_url}`;
    if (state.serverInfo.update) {
      renderUpdateUi(state.serverInfo.update);
      // Only re-poll local status shortly after boot if the user opted into background checks
      if (state.serverInfo.update.auto_check_enabled) {
        setTimeout(async () => {
          try {
            const upd = await api.getUpdateStatus();
            renderUpdateUi(upd);
          } catch {}
        }, 4500);
      }
    }
  } catch (err) {
    toast(`Server connection issue: ${err.message}`, true);
  }

  bindUpdateEvents();
  await refreshLibrary();
}

// ===================== THEME & TOASTS =====================
function initTheme() {
  const saved = localStorage.getItem('stitch-theme') || 'light';
  applyTheme(saved);
  document.getElementById('btn-theme-lib').addEventListener('click', toggleTheme);
  document.getElementById('btn-theme-studio').addEventListener('click', toggleTheme);
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  localStorage.setItem('stitch-theme', next);
  if (renderer) {
    renderer.theme = next;
    renderCanvas();
  }
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#161412' : '#F6F1E7');
}

function toast(message, isError = false) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  if (isError) el.style.background = '#9e2b2b';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

function bindGlobalModals() {
  document.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', () => {
      document.getElementById(el.dataset.closeModal)?.classList.add('hidden');
    });
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal:not(.hidden)').forEach((m) => m.classList.add('hidden'));
    }
  });
}

// ===================== LIBRARY VIEW =====================
function bindLibraryEvents() {
  document.getElementById('btn-new-from-photo').addEventListener('click', () => creatorModal.open());
  document.getElementById('btn-empty-photo').addEventListener('click', () => creatorModal.open());

  const openBlank = () => document.getElementById('modal-blank').classList.remove('hidden');
  document.getElementById('btn-new-blank').addEventListener('click', openBlank);
  document.getElementById('btn-empty-blank').addEventListener('click', openBlank);

  document.getElementById('btn-blank-create').addEventListener('click', async () => {
    const title = document.getElementById('blank-name').value.trim() || 'Untitled Sampler';
    const width = Math.max(4, Math.min(300, parseInt(document.getElementById('blank-width').value || '50', 10)));
    const height = Math.max(4, Math.min(300, parseInt(document.getElementById('blank-height').value || '50', 10)));
    const fabric_count = parseInt(document.getElementById('blank-fabric').value || '14', 10);
    try {
      const created = await api.createPattern({
        title,
        width,
        height,
        fabric_count,
        palette_mode: 'dmc',
        palette: STARTER_DMC_PALETTE,
        grid: new Array(width * height).fill(-1),
        completed: new Array(width * height).fill(0),
      });
      document.getElementById('modal-blank').classList.add('hidden');
      await openStudio(created.id);
      setTool('paint');
      toast('Blank chart ready — tap Paint to start designing!');
    } catch (err) {
      toast(err.message, true);
    }
  });

  // Import Pattern JSON
  const importInput = document.getElementById('input-import-json');
  document.getElementById('btn-import-json').addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    importInput.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const created = await api.createPattern(parsed);
      toast(`Imported "${created.title}"`);
      await refreshLibrary();
    } catch (err) {
      toast(`Import failed: ${err.message}`, true);
    }
  });

  // Search patterns
  document.getElementById('library-search').addEventListener('input', () => renderLibraryGrid());

  // Drag & drop photo directly onto empty card
  const dz = document.getElementById('empty-dropzone');
  dz.addEventListener('dragover', (e) => {
    e.preventDefault();
    dz.classList.add('dragover');
  });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith('image/')) creatorModal.open(file);
  });

  // LAN / iPad Link modal
  document.getElementById('btn-lan-info').addEventListener('click', () => openLanModal());
}

// ===================== AUTOMATIC UPDATE CHECK & ONE-CLICK UPGRADE =====================
let updateDismissed = false;

function bindUpdateEvents() {
  document.getElementById('btn-update-open').addEventListener('click', () => openUpdateModal());
  document.getElementById('btn-banner-upgrade').addEventListener('click', () => openUpdateModal());
  document.getElementById('btn-banner-dismiss').addEventListener('click', () => {
    updateDismissed = true;
    document.getElementById('update-banner').classList.add('hidden');
  });

  document.getElementById('btn-update-check-now').addEventListener('click', async () => {
    const btn = document.getElementById('btn-update-check-now');
    btn.disabled = true;
    btn.textContent = 'Checking...';
    try {
      const status = await api.checkForUpdates();
      renderUpdateUi(status);
      if (status.update_available) {
        toast(`Update v${status.latest_version} is available!`);
      } else if (status.status === 'error') {
        toast(status.error || 'Could not reach GitHub', true);
      } else {
        toast(`You are up to date (v${status.current_version})`);
      }
    } catch (err) {
      toast(`Update check failed: ${err.message}`, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Check Now';
    }
  });

  document.getElementById('chk-auto-update-check').addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    try {
      const status = await api.setAutoUpdateCheck(enabled);
      renderUpdateUi(status);
      toast(
        enabled
          ? 'Automatic background update checks enabled'
          : 'Background checks disabled (zero outbound traffic)'
      );
      if (enabled) {
        setTimeout(async () => {
          try {
            renderUpdateUi(await api.getUpdateStatus());
          } catch {}
        }, 2000);
      }
    } catch (err) {
      e.target.checked = !enabled;
      toast(`Could not update setting: ${err.message}`, true);
    }
  });

  document.getElementById('btn-update-apply').addEventListener('click', async () => {
    await runOneClickUpgrade();
  });
}

async function openUpdateModal() {
  document.getElementById('modal-update').classList.remove('hidden');
  try {
    // Only reads cached local status — never contacts GitHub unless user clicks Check Now or opted in!
    const status = await api.getUpdateStatus();
    renderUpdateUi(status);
  } catch (err) {
    toast(`Could not load update status: ${err.message}`, true);
  }
}

function renderUpdateUi(upd) {
  if (!upd) return;
  const curVer = upd.current_version || state.serverInfo?.version || '1.2.1';
  const latestVer = upd.latest_version || curVer;
  const hasUpdate = Boolean(upd.update_available);
  const autoOn = Boolean(upd.auto_check_enabled);

  document.getElementById('chk-auto-update-check').checked = autoOn;

  // Header version / update pill
  const pillBtn = document.getElementById('btn-update-open');
  const dot = document.getElementById('update-dot');
  const label = document.getElementById('update-pill-label');
  pillBtn.classList.toggle('has-update', hasUpdate);
  dot.classList.toggle('hidden', !hasUpdate);
  label.textContent = hasUpdate ? `Update v${latestVer}` : `v${curVer}`;

  // Library top banner when update available
  const banner = document.getElementById('update-banner');
  if (hasUpdate && !updateDismissed) {
    document.getElementById('update-banner-title').textContent =
      `Cross-Stitch Studio v${latestVer} is available! (installed: v${curVer})`;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }

  // Modal contents
  document.getElementById('upd-current-ver').textContent = `v${curVer}`;
  document.getElementById('upd-latest-ver').textContent = upd.checked_at ? `v${latestVer}` : '—';
  document.getElementById('update-checked-line').textContent = upd.checked_at
    ? `Last checked ${formatRelativeDate(upd.checked_at)}`
    : (autoOn ? 'Automatic checks enabled' : 'Offline by default — zero outbound calls until you ask');

  const box = document.getElementById('upd-status-box');
  const applyBtn = document.getElementById('btn-update-apply');
  const relLink = document.getElementById('link-update-release');
  const notesWrap = document.getElementById('upd-notes-wrap');
  const notesText = document.getElementById('upd-notes-text');

  if (upd.release_url) {
    relLink.href = upd.release_url;
    relLink.classList.remove('hidden');
  } else {
    relLink.classList.add('hidden');
  }

  if (hasUpdate) {
    const sizeKb = upd.asset_size ? ` (~${Math.round(upd.asset_size / 1024)} KB)` : '';
    const digestTag = upd.expected_sha256 ? ' · SHA-256 verified' : '';
    const gitNote = upd.is_git_repo
      ? ' Note: this folder is a Git checkout; upgrading updates files from the release ZIP.'
      : '';
    box.innerHTML = `<strong>Update Ready: v${escapeHtml(latestVer)}</strong>${sizeKb}${digestTag}<br/>Click below to download, verify, install, and restart the server.${gitNote}`;
    applyBtn.textContent = `Upgrade to v${latestVer}`;
    applyBtn.classList.remove('hidden');
  } else if (upd.status === 'error') {
    box.innerHTML = `<strong>Update check unavailable</strong><br/>${escapeHtml(upd.error || 'Could not reach GitHub.')}`;
    applyBtn.classList.add('hidden');
  } else if (upd.status === 'checking') {
    box.textContent = 'Checking GitHub Releases for newer versions...';
    applyBtn.classList.add('hidden');
  } else if (upd.status === 'idle') {
    box.innerHTML = autoOn
      ? 'Automatic background checks are <strong>ON</strong>. Click <strong>Check Now</strong> to check immediately.'
      : '<strong>Offline by default:</strong> Zero outbound internet calls are made until you click <strong>Check Now</strong> or enable opt-in background checks below.';
    applyBtn.classList.add('hidden');
  } else {
    box.innerHTML = `<strong>You're up to date!</strong><br/>Running the latest version (v${escapeHtml(curVer)}).`;
    applyBtn.classList.add('hidden');
  }

  if (upd.release_notes && upd.release_notes.trim()) {
    notesText.textContent = upd.release_notes.trim();
    notesWrap.classList.remove('hidden');
  } else {
    notesWrap.classList.add('hidden');
  }
}

async function runOneClickUpgrade() {
  const applyBtn = document.getElementById('btn-update-apply');
  const checkBtn = document.getElementById('btn-update-check-now');
  const progWrap = document.getElementById('upd-progress-wrap');
  const progTitle = document.getElementById('upd-progress-title');
  const progSub = document.getElementById('upd-progress-sub');
  const oldBootId = state.serverInfo?.boot_id || '';

  // Flush any unsaved studio edits before upgrading
  await flushSave(false);

  applyBtn.disabled = true;
  checkBtn.disabled = true;
  progWrap.classList.remove('hidden');
  progTitle.textContent = 'Downloading & installing update...';
  progSub.textContent = 'Please wait a moment; your saved patterns are safe.';

  try {
    const res = await api.applyUpdate();
    progTitle.textContent = `Installed v${res.to_version}! Restarting server...`;
    progSub.textContent = 'This page will automatically reload as soon as the server is back.';

    // Poll /api/info until the restarted server responds with a new boot_id
    const started = Date.now();
    const waitForRestart = async () => {
      while (Date.now() - started < 35000) {
        await new Promise((r) => setTimeout(r, 900));
        try {
          const info = await api.getInfo();
          if (info && info.boot_id && info.boot_id !== oldBootId) {
            progTitle.textContent = `Upgraded to v${info.version}! Reloading...`;
            setTimeout(() => window.location.reload(), 400);
            return;
          }
        } catch {
          // Expected briefly while server closes socket and restarts
        }
      }
      progTitle.textContent = 'Update installed — please refresh the page';
      progSub.textContent = 'If the server did not restart automatically, reopen start.bat or start-mac.command.';
      applyBtn.disabled = false;
      checkBtn.disabled = false;
    };
    waitForRestart();
  } catch (err) {
    progWrap.classList.add('hidden');
    applyBtn.disabled = false;
    checkBtn.disabled = false;
    toast(`Upgrade failed: ${err.message}`, true);
  }
}

async function refreshLibrary() {
  try {
    const res = await api.listPatterns();
    state.patterns = res.patterns || [];
    renderLibraryGrid();
  } catch (err) {
    toast(`Failed to load patterns: ${err.message}`, true);
  }
}

function renderLibraryGrid() {
  const gridEl = document.getElementById('pattern-grid');
  const emptyEl = document.getElementById('library-empty');
  const countEl = document.getElementById('library-count');
  const q = document.getElementById('library-search').value.trim().toLowerCase();

  const filtered = q
    ? state.patterns.filter((p) => p.title.toLowerCase().includes(q))
    : state.patterns;

  countEl.textContent =
    state.patterns.length === 0
      ? 'No saved patterns yet'
      : `${filtered.length} of ${state.patterns.length} pattern${state.patterns.length === 1 ? '' : 's'} saved on this computer`;

  if (state.patterns.length === 0) {
    gridEl.innerHTML = '';
    emptyEl.classList.remove('hidden');
    return;
  }
  emptyEl.classList.add('hidden');
  gridEl.innerHTML = '';

  for (const p of filtered) {
    const pct = p.total_stitches > 0 ? Math.round((p.completed_stitches / p.total_stitches) * 100) : 0;
    const eff = p.fabric_count >= 28 ? p.fabric_count / 2 : p.fabric_count;
    const phys = `${(p.width / eff).toFixed(1)}" × ${(p.height / eff).toFixed(1)}"`;

    const card = document.createElement('article');
    card.className = 'pattern-card';
    card.innerHTML = `
      <div class="pattern-thumb-wrap">
        <img src="${p.thumbnail}" alt="${escapeHtml(p.title)}" loading="lazy" />
        <span class="thumb-badge">${p.width}×${p.height}</span>
      </div>
      <div class="pattern-card-body">
        <h3 class="pattern-card-title">${escapeHtml(p.title)}</h3>
        <div class="pattern-card-meta">
          <span>${p.color_count} colors</span>
          <span>·</span>
          <span>${p.fabric_count}-ct (${phys})</span>
          <span>·</span>
          <span>${p.total_stitches.toLocaleString()} st</span>
          ${p.backstitch_count > 0 ? `<span>·</span><span>${p.backstitch_count} outlines</span>` : ''}
        </div>
        <div class="card-progress">
          <div class="card-progress-track"><div class="card-progress-fill" style="width:${pct}%"></div></div>
          <span class="card-progress-pct mono">${pct}%</span>
        </div>
      </div>
      <div class="pattern-card-footer">
        <span class="card-date">${formatRelativeDate(p.updated_at)}</span>
        <div class="card-actions">
          <button class="btn btn-ghost btn-sm" data-action="dup" type="button" title="Duplicate">Copy</button>
          <button class="btn btn-ghost btn-sm" data-action="del" type="button" title="Delete" style="color:var(--danger)">Delete</button>
        </div>
      </div>
    `;

    card.addEventListener('click', (e) => {
      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        e.stopPropagation();
        if (actionBtn.dataset.action === 'dup') {
          duplicateFromLibrary(p.id);
        } else if (actionBtn.dataset.action === 'del') {
          deleteFromLibrary(p);
        }
        return;
      }
      openStudio(p.id);
    });

    gridEl.appendChild(card);
  }
}

async function duplicateFromLibrary(id) {
  try {
    const dup = await api.duplicatePattern(id, false);
    toast(`Duplicated as "${dup.title}"`);
    await refreshLibrary();
  } catch (err) {
    toast(err.message, true);
  }
}

async function deleteFromLibrary(pattern) {
  if (!window.confirm(`Delete "${pattern.title}" permanently?`)) return;
  try {
    await api.deletePattern(pattern.id);
    toast(`Deleted "${pattern.title}"`);
    await refreshLibrary();
  } catch (err) {
    toast(err.message, true);
  }
}

function openLanModal() {
  const list = document.getElementById('lan-url-list');
  list.innerHTML = '';
  const info = state.serverInfo;
  const urls = info
    ? [
        ...info.lan_urls.map((u, idx) => ({ label: idx === 0 ? 'Primary Wi-Fi / LAN Address' : 'Alternate Adapter', url: u })),
        { label: 'Computer Hostname', url: info.hostname_url },
      ]
    : [{ label: 'Current Address', url: window.location.origin }];

  for (const item of urls) {
    const box = document.createElement('div');
    box.className = 'lan-url-box';
    box.innerHTML = `
      <div>
        <div class="muted-sm">${escapeHtml(item.label)}</div>
        <div class="lan-url-text">${escapeHtml(item.url)}</div>
      </div>
      <button class="btn btn-secondary btn-sm" type="button">Copy</button>
    `;
    box.querySelector('button').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.url);
        toast(`Copied ${item.url}`);
      } catch {
        toast('Select and copy the URL above');
      }
    });
    list.appendChild(box);
  }
  document.getElementById('modal-lan').classList.remove('hidden');
}

// ===================== STUDIO VIEW =====================
async function openStudio(patternId) {
  try {
    const pattern = await api.getPattern(patternId);
    pattern.backstitch = pattern.backstitch || [];
    state.current = pattern;
    state.undoStack = [];
    state.redoStack = [];
    state.dirtyFlags = { grid: false, completed: false, backstitch: false, meta: false };
    state.spotlightIndex = -1;
    state.activeColorIndex = pattern.palette.length > 0 ? 0 : -1;
    renderer.spotlightIndex = -1;
    renderer.hoverVertex = null;

    document.getElementById('library-view').classList.remove('active');
    document.getElementById('studio-view').classList.add('active');

    document.getElementById('studio-title').value = pattern.title;
    document.getElementById('select-brand-display').value = pattern.thread_brand_display || 'dmc';
    document.getElementById('studio-fabric-count').value = String(pattern.fabric_count || 14);
    document.getElementById('pattern-notes').value = pattern.notes || '';
    setSaveStatus('saved', 'Saved');
    updateUndoButtons();

    // Auto-collapse right sidebar only on narrow phones; keep visible on iPad & Desktop
    const sidebar = document.getElementById('studio-sidebar');
    if (window.innerWidth < 740) sidebar.classList.add('collapsed');
    else sidebar.classList.remove('collapsed');

    requestAnimationFrame(() => {
      renderer.resize();
      renderer.fitToPattern(pattern);
      updateStudioStats();
      renderFlossLegend();
      renderOutlinesPanel();
      renderShoppingList();
      renderFabricSpecs();
      updateSpotlightBanner();
      renderCanvas();
    });
  } catch (err) {
    toast(`Could not open pattern: ${err.message}`, true);
  }
}

async function closeStudio() {
  await flushSave(false);
  state.current = null;
  document.getElementById('studio-view').classList.remove('active');
  document.getElementById('library-view').classList.add('active');
  await refreshLibrary();
}

function bindStudioEvents() {
  document.getElementById('btn-back-library').addEventListener('click', () => closeStudio());

  // Editable title
  const titleEl = document.getElementById('studio-title');
  titleEl.addEventListener('change', () => {
    if (!state.current) return;
    state.current.title = titleEl.value.trim() || 'Untitled Pattern';
    titleEl.value = state.current.title;
    markDirty('meta');
  });

  // Stylus-only (Palm Rejection) toggle
  document.getElementById('btn-stylus-only').addEventListener('click', () => {
    setStylusOnly(!pointerCtrl.stylusOnly);
  });

  // Undo / Redo
  document.getElementById('btn-undo').addEventListener('click', () => undo());
  document.getElementById('btn-redo').addEventListener('click', () => redo());
  window.addEventListener('keydown', (e) => {
    if (!state.current) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      flushSave(false);
    }
  });

  // Save now button
  document.getElementById('btn-save-now').addEventListener('click', () => flushSave(false));

  // Chart render mode & completed style
  document.getElementById('select-chart-mode').addEventListener('change', (e) => {
    renderer.chartMode = e.target.value;
    renderCanvas();
  });
  document.getElementById('select-completed-style').addEventListener('change', (e) => {
    renderer.completedStyle = e.target.value;
    renderCanvas();
  });

  // Grid, Outlines, Center, Zoom HUD controls
  document.getElementById('btn-toggle-backstitch').addEventListener('click', (e) => {
    renderer.showBackstitch = !renderer.showBackstitch;
    e.currentTarget.classList.toggle('active', renderer.showBackstitch);
    renderCanvas();
  });
  document.getElementById('btn-toggle-grid').addEventListener('click', (e) => {
    renderer.showGrid = !renderer.showGrid;
    e.currentTarget.classList.toggle('active', renderer.showGrid);
    renderCanvas();
  });
  document.getElementById('btn-toggle-center').addEventListener('click', (e) => {
    renderer.showCenter = !renderer.showCenter;
    e.currentTarget.classList.toggle('active', renderer.showCenter);
    renderCanvas();
  });
  document.getElementById('btn-zoom-in').addEventListener('click', () => {
    renderer.zoomAt(renderer.cssWidth / 2, renderer.cssHeight / 2, 1.28);
    renderCanvas();
  });
  document.getElementById('btn-zoom-out').addEventListener('click', () => {
    renderer.zoomAt(renderer.cssWidth / 2, renderer.cssHeight / 2, 1 / 1.28);
    renderCanvas();
  });
  document.getElementById('btn-zoom-fit').addEventListener('click', () => {
    renderer.fitToPattern(state.current);
    renderCanvas();
  });

  // Sidebar collapse & tabs
  document.getElementById('btn-toggle-sidebar').addEventListener('click', () => {
    document.getElementById('studio-sidebar').classList.toggle('collapsed');
    setTimeout(() => {
      renderer.resize();
      renderCanvas();
    }, 60);
  });

  document.querySelectorAll('.sidebar-tabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.sidebar-tabs .tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.studio-sidebar .tab-panel').forEach((p) => {
        p.classList.toggle('active', p.id === `tab-${target}`);
      });
    });
  });

  // Tool dock selection
  document.querySelectorAll('.tool-dock .tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  // Spotlight bar controls
  document.getElementById('chk-lock-spotlight').addEventListener('change', (e) => {
    state.lockToSpotlight = e.target.checked;
  });
  document.getElementById('btn-clear-spotlight').addEventListener('click', () => {
    setSpotlight(-1);
  });

  // Floss Key controls
  document.getElementById('select-brand-display').addEventListener('change', (e) => {
    if (!state.current) return;
    state.current.thread_brand_display = e.target.value;
    markDirty('meta');
    renderFlossLegend();
    renderOutlinesPanel();
    renderShoppingList();
    updateSpotlightBanner();
  });
  document.getElementById('select-legend-sort').addEventListener('change', (e) => {
    state.legendSort = e.target.value;
    renderFlossLegend();
  });
  document.getElementById('btn-add-thread').addEventListener('click', () => openThreadModal(-1));
  document.getElementById('btn-clear-progress').addEventListener('click', () => {
    if (!state.current) return;
    if (!window.confirm('Clear all completed and highlighted stitch marks?')) return;
    pushUndoSnapshot();
    state.current.completed.fill(0);
    markDirty('completed');
    updateStudioStats();
    renderFlossLegend();
    renderCanvas();
    toast('Progress marks cleared');
  });

  // Backstitch / Outlines tab controls
  document.getElementById('btn-pick-outline-thread').addEventListener('click', () => openOutlineThreadPicker());
  document.getElementById('select-outline-strands').addEventListener('change', (e) => {
    state.outlineStrands = parseInt(e.target.value, 10) || 1;
  });
  document.getElementById('studio-bs-threshold').addEventListener('input', (e) => {
    document.getElementById('val-studio-bs-thresh').textContent = e.target.value;
  });
  document.getElementById('btn-auto-outline-replace').addEventListener('click', () => runAutoOutline(false));
  document.getElementById('btn-auto-outline-add').addEventListener('click', () => runAutoOutline(true));
  document.getElementById('btn-clear-outline-progress').addEventListener('click', () => {
    if (!state.current || !(state.current.backstitch || []).length) return;
    pushUndoSnapshot();
    for (const seg of state.current.backstitch) seg.done = false;
    markDirty('backstitch');
    updateStudioStats();
    renderOutlinesPanel();
    renderCanvas();
    toast('Outline progress reset');
  });
  document.getElementById('btn-clear-outlines').addEventListener('click', () => {
    if (!state.current || !(state.current.backstitch || []).length) return;
    if (!window.confirm(`Remove all ${state.current.backstitch.length} backstitch outline segments?`)) return;
    pushUndoSnapshot();
    state.current.backstitch = [];
    markDirty('backstitch');
    updateStudioStats();
    renderOutlinesPanel();
    renderShoppingList();
    renderCanvas();
    toast('Outlines cleared');
  });

  // Notes & Fabric count
  document.getElementById('pattern-notes').addEventListener('input', (e) => {
    if (!state.current) return;
    state.current.notes = e.target.value;
    markDirty('meta');
  });
  document.getElementById('studio-fabric-count').addEventListener('change', (e) => {
    if (!state.current) return;
    state.current.fabric_count = parseInt(e.target.value, 10);
    recomputeLocalPaletteStats();
    markDirty('meta');
    renderFlossLegend();
    renderShoppingList();
    renderFabricSpecs();
  });

  // Specs tab pattern actions
  document.getElementById('btn-duplicate-pattern').addEventListener('click', async () => {
    if (!state.current) return;
    await flushSave(false);
    const dup = await api.duplicatePattern(state.current.id, false);
    toast(`Opened copy "${dup.title}"`);
    await openStudio(dup.id);
  });
  document.getElementById('btn-duplicate-fresh').addEventListener('click', async () => {
    if (!state.current) return;
    await flushSave(false);
    const dup = await api.duplicatePattern(state.current.id, true);
    toast(`Opened fresh copy "${dup.title}"`);
    await openStudio(dup.id);
  });
  document.getElementById('btn-delete-pattern').addEventListener('click', async () => {
    if (!state.current) return;
    if (!window.confirm(`Delete "${state.current.title}" permanently?`)) return;
    const id = state.current.id;
    state.current = null;
    await api.deletePattern(id);
    toast('Pattern deleted');
    document.getElementById('studio-view').classList.remove('active');
    document.getElementById('library-view').classList.add('active');
    await refreshLibrary();
  });
}

function setTool(tool) {
  state.tool = tool;
  document.querySelectorAll('.tool-dock .tool-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  });
  if (tool.startsWith('backstitch-') && renderer && !renderer.showBackstitch) {
    renderer.showBackstitch = true;
    document.getElementById('btn-toggle-backstitch')?.classList.add('active');
  }
  if (renderer) {
    if (tool !== 'backstitch-draw') {
      renderer.hoverVertex = null;
      renderer.draftBackstitch = null;
    }
    if (tool !== 'backstitch-mark' && tool !== 'backstitch-erase') {
      renderer.hoverBackstitchIndex = -1;
    }
    renderCanvas();
  }
  const canvas = document.getElementById('pattern-canvas');
  canvas.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
  updateCellReadout(null);
}

function setStylusOnly(enabled) {
  pointerCtrl.stylusOnly = enabled;
  document.getElementById('btn-stylus-only').classList.toggle('active', enabled);
}

function setSpotlight(colorIndex) {
  state.spotlightIndex = colorIndex;
  renderer.spotlightIndex = colorIndex;
  updateSpotlightBanner();
  renderFlossLegend();
  renderCanvas();
}

function updateSpotlightBanner() {
  const banner = document.getElementById('spotlight-banner');
  const p = state.current;
  if (!p || state.spotlightIndex < 0 || state.spotlightIndex >= p.palette.length) {
    banner.classList.add('hidden');
    return;
  }
  const c = p.palette[state.spotlightIndex];
  document.getElementById('spotlight-swatch').style.background = c.hex;
  document.getElementById('spotlight-label').textContent =
    `Spotlight: ${c.symbol} ${formatThreadLabel(c, p.thread_brand_display)} — ${c.name}`;
  banner.classList.remove('hidden');
}

// ===================== STROKE & EDITING ENGINE =====================
function takeSnapshot() {
  const p = state.current;
  return {
    grid: p.grid.slice(),
    completed: p.completed.slice(),
    palette: p.palette.map((c) => ({ ...c })),
    backstitch: (p.backstitch || []).map((s) => ({ ...s })),
  };
}

function pushUndoSnapshot(snapshot = null) {
  const snap = snapshot || takeSnapshot();
  state.undoStack.push(snap);
  if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
  state.redoStack = [];
  updateUndoButtons();
}

function undo() {
  if (!state.current || state.undoStack.length === 0) return;
  state.redoStack.push(takeSnapshot());
  const prev = state.undoStack.pop();
  state.current.grid = prev.grid;
  state.current.completed = prev.completed;
  state.current.palette = prev.palette;
  state.current.backstitch = prev.backstitch || [];
  recomputeLocalPaletteStats();
  markDirty('grid');
  markDirty('completed');
  markDirty('backstitch');
  updateUndoButtons();
  updateStudioStats();
  renderFlossLegend();
  renderOutlinesPanel();
  renderShoppingList();
  renderCanvas();
}

function redo() {
  if (!state.current || state.redoStack.length === 0) return;
  state.undoStack.push(takeSnapshot());
  const next = state.redoStack.pop();
  state.current.grid = next.grid;
  state.current.completed = next.completed;
  state.current.palette = next.palette;
  state.current.backstitch = next.backstitch || [];
  recomputeLocalPaletteStats();
  markDirty('grid');
  markDirty('completed');
  markDirty('backstitch');
  updateUndoButtons();
  updateStudioStats();
  renderFlossLegend();
  renderOutlinesPanel();
  renderShoppingList();
  renderCanvas();
}

function updateUndoButtons() {
  document.getElementById('btn-undo').disabled = state.undoStack.length === 0;
  document.getElementById('btn-redo').disabled = state.redoStack.length === 0;
}

function handleBeginStroke(cell) {
  const p = state.current;
  if (!p) return;
  const idx = cell.y * p.width + cell.x;

  if (state.tool === 'eyedropper') {
    const ci = p.grid[idx];
    if (ci >= 0 && ci < p.palette.length) {
      state.activeColorIndex = ci;
      setSpotlight(ci);
      const col = p.palette[ci];
      toast(`Picked ${col.symbol} ${formatThreadLabel(col, p.thread_brand_display)} (${col.name})`);
    }
    return;
  }

  state.strokeSnapshot = takeSnapshot();
  state.strokeDirty = false;
  state.strokeWarnedReason = null;

  if (state.tool === 'mark-smart') {
    // Starting on a completed stitch unmarks for this stroke; otherwise marks done!
    state.strokeSmartTarget = p.completed[idx] === 1 ? 0 : 1;
  } else if (state.tool === 'mark-highlight') {
    state.strokeSmartTarget = p.completed[idx] === 2 ? 0 : 2;
  }

  // Helpful feedback if a mark tool starts on empty fabric or Spotlight-locked color
  if (state.tool.startsWith('mark-')) {
    const startColor = p.grid[idx];
    if (startColor < 0) {
      toast('Empty fabric cannot be marked Done — use Paint first to add stitches');
      state.strokeWarnedReason = 'empty';
    } else if (state.spotlightIndex >= 0 && state.lockToSpotlight && startColor !== state.spotlightIndex) {
      const sc = p.palette[state.spotlightIndex];
      toast(`Brush locked to ${formatThreadLabel(sc, p.thread_brand_display)} — uncheck "Lock brush to color" to mark other colors`);
      state.strokeWarnedReason = 'locked';
    }
  }

  if (state.tool === 'mark-fill') {
    applyFloodMark(cell);
    return;
  }
  if (state.tool === 'fill') {
    applyFloodRecolor(cell);
    return;
  }

  applyCells([cell]);
}

function handleStrokeCells(cells) {
  if (!state.current || state.tool === 'eyedropper' || state.tool === 'mark-fill' || state.tool === 'fill') {
    return;
  }
  applyCells(cells);
}

function applyCells(cells) {
  const p = state.current;
  const tool = state.tool;
  const locked = state.spotlightIndex >= 0 && state.lockToSpotlight;
  let gridChanged = false;
  let compChanged = false;

  for (const { x, y } of cells) {
    if (x < 0 || y < 0 || x >= p.width || y >= p.height) continue;
    const idx = y * p.width + x;
    const curColor = p.grid[idx];

    if (tool.startsWith('mark-')) {
      if (curColor < 0) continue; // Can't mark empty unstitched cloth
      if (locked && curColor !== state.spotlightIndex) continue;

      let nextVal = p.completed[idx];
      if (tool === 'mark-smart') nextVal = state.strokeSmartTarget;
      else if (tool === 'mark-done') nextVal = 1;
      else if (tool === 'mark-unmark') nextVal = 0;
      else if (tool === 'mark-highlight') nextVal = state.strokeSmartTarget;

      if (p.completed[idx] !== nextVal) {
        p.completed[idx] = nextVal;
        compChanged = true;
      }
    } else if (tool === 'paint') {
      if (state.activeColorIndex < 0 || state.activeColorIndex >= p.palette.length) continue;
      if (p.grid[idx] !== state.activeColorIndex) {
        p.grid[idx] = state.activeColorIndex;
        gridChanged = true;
      }
    } else if (tool === 'erase') {
      if (p.grid[idx] !== -1 || p.completed[idx] !== 0) {
        p.grid[idx] = -1;
        p.completed[idx] = 0;
        gridChanged = true;
        compChanged = true;
      }
    }
  }

  if (gridChanged || compChanged) {
    state.strokeDirty = true;
    if (gridChanged) markDirty('grid');
    if (compChanged) markDirty('completed');
    updateStudioStats();
    renderCanvas();
  }
}

function applyFloodMark(startCell) {
  const p = state.current;
  const startIdx = startCell.y * p.width + startCell.x;
  const targetColor = p.grid[startIdx];
  if (targetColor < 0) return;
  if (state.spotlightIndex >= 0 && state.lockToSpotlight && targetColor !== state.spotlightIndex) return;

  const nextMark = p.completed[startIdx] === 1 ? 0 : 1;
  const visited = new Uint8Array(p.width * p.height);
  const stack = [startCell.x, startCell.y];
  let changed = false;

  while (stack.length > 0) {
    const y = stack.pop();
    const x = stack.pop();
    const i = y * p.width + x;
    if (visited[i]) continue;
    visited[i] = 1;
    if (p.grid[i] !== targetColor) continue;
    if (p.completed[i] !== nextMark) {
      p.completed[i] = nextMark;
      changed = true;
    }
    if (x > 0) stack.push(x - 1, y);
    if (x + 1 < p.width) stack.push(x + 1, y);
    if (y > 0) stack.push(x, y - 1);
    if (y + 1 < p.height) stack.push(x, y + 1);
  }

  if (changed) {
    state.strokeDirty = true;
    markDirty('completed');
    updateStudioStats();
    renderCanvas();
  }
}

function applyFloodRecolor(startCell) {
  const p = state.current;
  if (state.activeColorIndex < 0 || state.activeColorIndex >= p.palette.length) return;
  const startIdx = startCell.y * p.width + startCell.x;
  const targetColor = p.grid[startIdx];
  if (targetColor === state.activeColorIndex) return;

  const visited = new Uint8Array(p.width * p.height);
  const stack = [startCell.x, startCell.y];
  let changed = false;

  while (stack.length > 0) {
    const y = stack.pop();
    const x = stack.pop();
    const i = y * p.width + x;
    if (visited[i]) continue;
    visited[i] = 1;
    if (p.grid[i] !== targetColor) continue;
    p.grid[i] = state.activeColorIndex;
    changed = true;
    if (x > 0) stack.push(x - 1, y);
    if (x + 1 < p.width) stack.push(x + 1, y);
    if (y > 0) stack.push(x, y - 1);
    if (y + 1 < p.height) stack.push(x, y + 1);
  }

  if (changed) {
    state.strokeDirty = true;
    markDirty('grid');
    updateStudioStats();
    renderCanvas();
  }
}

function gcdInt(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function splitBackstitchSpan(v1, v2) {
  const dx = v2.x - v1.x;
  const dy = v2.y - v1.y;
  if (dx === 0 && dy === 0) return [];
  const steps = gcdInt(dx, dy);
  const sx = dx / steps;
  const sy = dy / steps;
  const segs = [];
  for (let i = 0; i < steps; i++) {
    segs.push({
      x1: v1.x + i * sx,
      y1: v1.y + i * sy,
      x2: v1.x + (i + 1) * sx,
      y2: v1.y + (i + 1) * sy,
    });
  }
  return segs;
}

function canonicalSegKey(x1, y1, x2, y2) {
  if (x1 < x2 || (x1 === x2 && y1 <= y2)) return `${x1},${y1}:${x2},${y2}`;
  return `${x2},${y2}:${x1},${y1}`;
}

function handleBackstitchDraftStart(vertex) {
  if (!state.current) return;
  state.strokeSnapshot = takeSnapshot();
  state.strokeDirty = false;
  renderer.draftBackstitch = {
    x1: vertex.x,
    y1: vertex.y,
    x2: vertex.x,
    y2: vertex.y,
    hex: state.outlineThread.hex,
    strands: state.outlineStrands,
  };
  document.getElementById('cell-readout').textContent =
    `Outline start (${vertex.x}, ${vertex.y}) — drag to any hole (straight, 45° diagonal, or slant)`;
  renderCanvas();
}

function handleBackstitchDraftMove(v1, v2) {
  if (!state.current) return;
  renderer.draftBackstitch = {
    x1: v1.x,
    y1: v1.y,
    x2: v2.x,
    y2: v2.y,
    hex: state.outlineThread.hex,
    strands: state.outlineStrands,
  };
  const dx = Math.abs(v2.x - v1.x);
  const dy = Math.abs(v2.y - v1.y);
  let desc = 'cancel (same hole)';
  if (dx > 0 || dy > 0) {
    const steps = gcdInt(dx, dy);
    const ux = dx / steps;
    const uy = dy / steps;
    if (ux === 1 && uy === 1) desc = `${steps} × 45° diagonal`;
    else if (ux === 0 || uy === 0) desc = `${steps} × ${uy === 0 ? 'horizontal' : 'vertical'}`;
    else desc = `${steps} × (${ux}×${uy} slant diagonal)`;
  }
  document.getElementById('cell-readout').textContent =
    `Outline (${v1.x},${v1.y}) → (${v2.x},${v2.y}) · ${desc}`;
  renderCanvas();
}

function handleBackstitchDraftCommit(v1, v2) {
  renderer.draftBackstitch = null;
  const segs = splitBackstitchSpan(v1, v2);
  if (segs.length > 0) {
    handleBackstitchSegments(segs);
  } else {
    renderCanvas();
  }
  updateCellReadout(null);
}

function handleBackstitchSegments(segs) {
  const p = state.current;
  if (!p || !segs.length) return;
  p.backstitch = p.backstitch || [];
  const t = state.outlineThread;
  let changed = false;

  const indexByKey = new Map();
  p.backstitch.forEach((s, i) => indexByKey.set(canonicalSegKey(s.x1, s.y1, s.x2, s.y2), i));

  for (const raw of segs) {
    if (raw.x1 === raw.x2 && raw.y1 === raw.y2) continue;
    const ax = raw.x1 < raw.x2 || (raw.x1 === raw.x2 && raw.y1 <= raw.y2) ? raw.x1 : raw.x2;
    const ay = raw.x1 < raw.x2 || (raw.x1 === raw.x2 && raw.y1 <= raw.y2) ? raw.y1 : raw.y2;
    const bx = ax === raw.x1 && ay === raw.y1 ? raw.x2 : raw.x1;
    const by = ax === raw.x1 && ay === raw.y1 ? raw.y2 : raw.y1;
    const key = `${ax},${ay}:${bx},${by}`;

    const entry = {
      x1: ax,
      y1: ay,
      x2: bx,
      y2: by,
      code: t.code,
      brand: t.brand || 'DMC',
      name: t.name,
      r: t.r,
      g: t.g,
      b: t.b,
      hex: t.hex,
      anchor: t.anchor || '',
      cosmo: t.cosmo || '',
      jp_coats: t.jp_coats || '',
      strands: state.outlineStrands || 1,
      done: false,
    };

    if (indexByKey.has(key)) {
      const idx = indexByKey.get(key);
      const prev = p.backstitch[idx];
      if (prev.hex !== entry.hex || prev.strands !== entry.strands) {
        p.backstitch[idx] = { ...entry, done: prev.done };
        changed = true;
      }
    } else {
      indexByKey.set(key, p.backstitch.length);
      p.backstitch.push(entry);
      changed = true;
    }
  }

  if (changed) {
    state.strokeDirty = true;
    markDirty('backstitch');
    renderCanvas();
  }
}

function handleBeginBackstitchHit(pt) {
  const p = state.current;
  if (!p) return;
  if (!(p.backstitch || []).length) {
    toast('No outlines on this chart yet — use Draw ╱ or Outlines → Auto-Outline first');
    return;
  }
  state.strokeSnapshot = takeSnapshot();
  state.strokeDirty = false;
  const idx = renderer.findBackstitchNear(pt.x, pt.y, p);
  if (state.tool === 'backstitch-mark') {
    state.strokeBsMarkTarget = idx >= 0 ? !p.backstitch[idx].done : true;
  }
  applyBackstitchHit(pt);
}

function handleBackstitchHitMove(pt) {
  applyBackstitchHit(pt);
}

function applyBackstitchHit(pt) {
  const p = state.current;
  if (!p || !(p.backstitch || []).length) return;
  const idx = renderer.findBackstitchNear(pt.x, pt.y, p);
  if (idx < 0) return;

  if (state.tool === 'backstitch-erase') {
    p.backstitch.splice(idx, 1);
    renderer.hoverBackstitchIndex = -1;
    state.strokeDirty = true;
    markDirty('backstitch');
    updateStudioStats();
    renderCanvas();
  } else if (state.tool === 'backstitch-mark') {
    if (Boolean(p.backstitch[idx].done) !== state.strokeBsMarkTarget) {
      p.backstitch[idx].done = state.strokeBsMarkTarget;
      state.strokeDirty = true;
      markDirty('backstitch');
      updateStudioStats();
      renderCanvas();
    }
  }
}

function handleEndStroke() {
  renderer.draftBackstitch = null;
  if (state.strokeDirty && state.strokeSnapshot) {
    pushUndoSnapshot(state.strokeSnapshot);
    recomputeLocalPaletteStats();
    updateStudioStats();
    renderFlossLegend();
    renderOutlinesPanel();
    renderShoppingList();
  }
  state.strokeSnapshot = null;
  state.strokeDirty = false;
}

function handleCancelStroke() {
  renderer.draftBackstitch = null;
  if (state.strokeSnapshot && state.current) {
    state.current.grid = state.strokeSnapshot.grid;
    state.current.completed = state.strokeSnapshot.completed;
    state.current.palette = state.strokeSnapshot.palette;
    state.current.backstitch = state.strokeSnapshot.backstitch || [];
    updateStudioStats();
    renderOutlinesPanel();
    renderCanvas();
  }
  state.strokeSnapshot = null;
  state.strokeDirty = false;
}

// ===================== AUTO-SAVE =====================
function markDirty(kind) {
  state.dirtyFlags[kind] = true;
  setSaveStatus('saving', 'Unsaved...');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => flushSave(false), 750);
}

async function flushSave(useBeacon = false) {
  clearTimeout(state.saveTimer);
  const p = state.current;
  if (!p) return;
  const { grid, completed, backstitch, meta } = state.dirtyFlags;
  if (!grid && !completed && !backstitch && !meta) return;

  const patch = {};
  if (meta) {
    patch.title = p.title;
    patch.fabric_count = p.fabric_count;
    patch.thread_brand_display = p.thread_brand_display;
    patch.owned_threads = p.owned_threads || [];
    patch.notes = p.notes || '';
  }
  if (grid) {
    patch.grid = p.grid;
    patch.palette = p.palette;
  }
  if (completed) {
    patch.completed = p.completed;
  }
  if (backstitch) {
    patch.backstitch = p.backstitch || [];
  }

  state.dirtyFlags = { grid: false, completed: false, backstitch: false, meta: false };

  if (useBeacon && navigator.sendBeacon) {
    // Best-effort save when page hides on iPad
    fetch(`/api/patterns/${encodeURIComponent(p.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
      keepalive: true,
    }).catch(() => {});
    return;
  }

  setSaveStatus('saving', 'Saving...');
  try {
    const updated = await api.updatePattern(p.id, patch);
    if (state.current && state.current.id === updated.id) {
      state.current.updated_at = updated.updated_at;
      state.current.thumbnail = updated.thumbnail;
    }
    setSaveStatus('saved', 'Saved');
  } catch (err) {
    // Re-mark dirty so next tick retries
    if (grid) state.dirtyFlags.grid = true;
    if (completed) state.dirtyFlags.completed = true;
    if (backstitch) state.dirtyFlags.backstitch = true;
    if (meta) state.dirtyFlags.meta = true;
    setSaveStatus('error', 'Save failed');
    toast(`Save error: ${err.message}`, true);
  }
}

function setSaveStatus(cls, text) {
  const el = document.getElementById('save-status');
  el.className = `save-pill ${cls}`;
  el.textContent = text;
}

// ===================== STUDIO RENDERING & LEGEND =====================
function renderCanvas() {
  if (!renderer) return;
  renderer.render(state.current);
}

const TOOL_HINTS = {
  'mark-smart': 'Mark ✓: Tap/drag stitched squares to mark Completed (or swipe done squares to unmark)',
  'mark-done': 'Add ✓: Tap/drag stitched squares to mark Completed (never unmarks)',
  'mark-unmark': 'Unmark: Tap/drag completed or highlighted squares to clear marks',
  'mark-highlight': 'Highlight: Yellow highlighter for marking your next section or parked stitches',
  'mark-fill': 'Block ✓: Tap a contiguous color block to mark or unmark the whole region',
  'backstitch-draw': 'Draw ╱: Drag from any stitch corner to another (horizontal, vertical, 45° diagonal, or slant)',
  'backstitch-mark': 'Done ╱: Tap or swipe outline lines to mark them stitched (turns bright green)',
  'backstitch-erase': 'Erase ╱: Tap or swipe outline lines to remove them',
  paint: 'Paint: Draw stitches using the selected floss color from the Floss Key',
  erase: 'Erase: Clear stitches back to empty unstitched fabric',
  fill: 'Recolor: Tap a connected color region to repaint it',
  eyedropper: 'Pick: Tap any stitch to select and spotlight its floss color',
  pan: 'Pan: Drag to move around the chart',
};

function updateCellReadout(cell) {
  const el = document.getElementById('cell-readout');
  const p = state.current;
  if (!p || !cell) {
    el.textContent = p ? (TOOL_HINTS[state.tool] || `${p.width}×${p.height} · Pinch or scroll to zoom`) : 'Ready';
    return;
  }
  const idx = cell.y * p.width + cell.x;
  const ci = p.grid[idx];
  const comp = p.completed[idx];
  const statusTag = comp === 1 ? ' ✓ Done' : comp === 2 ? ' ★ Highlighted' : '';
  if (ci < 0 || ci >= p.palette.length) {
    el.textContent = `Col ${cell.x + 1}, Row ${cell.y + 1} · Empty fabric`;
    return;
  }
  const c = p.palette[ci];
  el.textContent = `Col ${cell.x + 1}, Row ${cell.y + 1} · ${c.symbol} ${formatThreadLabel(c, p.thread_brand_display)} (${c.name})${statusTag}`;
}

function recomputeLocalPaletteStats() {
  const p = state.current;
  if (!p) return;
  const counts = new Array(p.palette.length).fill(0);
  const doneCounts = new Array(p.palette.length).fill(0);
  let total = 0;
  let done = 0;

  for (let i = 0; i < p.grid.length; i++) {
    const ci = p.grid[i];
    if (ci >= 0 && ci < p.palette.length) {
      counts[ci]++;
      total++;
      if (p.completed[i] === 1) {
        doneCounts[ci]++;
        done++;
      }
    }
  }
  const perSkein = p.fabric_count <= 11 ? 1100 : p.fabric_count >= 18 ? 2300 : p.fabric_count === 16 ? 2050 : 1800;
  p.palette.forEach((c, idx) => {
    c.stitches = counts[idx];
    c._done = doneCounts[idx];
    c.skeins = Math.round((counts[idx] / perSkein) * 100) / 100;
  });
  p.total_stitches = total;
  p.completed_stitches = done;
}

function updateStudioStats() {
  const p = state.current;
  if (!p) return;
  let total = 0;
  let done = 0;
  for (let i = 0; i < p.grid.length; i++) {
    if (p.grid[i] >= 0) {
      total++;
      if (p.completed[i] === 1) done++;
    }
  }
  p.total_stitches = total;
  p.completed_stitches = done;
  const pct = total > 0 ? ((done / total) * 100).toFixed(1) : '0.0';
  const bs = p.backstitch || [];
  const bsDone = bs.filter((s) => s.done).length;
  const bsSuffix = bs.length > 0 ? ` · ${bsDone}/${bs.length} ╱` : '';
  document.getElementById('studio-progress-text').textContent = `${done.toLocaleString()} / ${total.toLocaleString()} (${pct}%)${bsSuffix}`;
  document.getElementById('studio-progress-fill').style.width = `${total > 0 ? (done / total) * 100 : 0}%`;
}

function formatThreadLabel(entry, brandDisplay = 'dmc') {
  if (brandDisplay === 'anchor') {
    return entry.anchor ? `Anchor ${entry.anchor}` : `DMC ${entry.code}`;
  }
  if (brandDisplay === 'cosmo') {
    return entry.cosmo ? `Cosmo ${entry.cosmo}` : `DMC ${entry.code}`;
  }
  if (brandDisplay === 'jp_coats') {
    return entry.jp_coats ? `J&P ${entry.jp_coats}` : `DMC ${entry.code}`;
  }
  return `${entry.brand} ${entry.code}`;
}

function renderFlossLegend() {
  const p = state.current;
  const listEl = document.getElementById('floss-list');
  if (!p) return;
  recomputeLocalPaletteStats();

  const indices = p.palette.map((_, i) => i);
  if (state.legendSort === 'remaining') {
    indices.sort((a, b) => (p.palette[b].stitches - p.palette[b]._done) - (p.palette[a].stitches - p.palette[a]._done));
  } else if (state.legendSort === 'code') {
    indices.sort((a, b) => String(p.palette[a].code).localeCompare(String(p.palette[b].code), undefined, { numeric: true }));
  } else {
    indices.sort((a, b) => p.palette[b].stitches - p.palette[a].stitches);
  }

  listEl.innerHTML = '';
  for (const idx of indices) {
    const c = p.palette[idx];
    const done = c._done || 0;
    const rem = Math.max(0, c.stitches - done);
    const pct = c.stitches > 0 ? Math.round((done / c.stitches) * 100) : 0;
    const isComplete = c.stitches > 0 && rem === 0;
    const brandCode = formatThreadLabel(c, p.thread_brand_display);
    const altCodes = [
      p.thread_brand_display !== 'dmc' ? `DMC ${c.code}` : '',
      p.thread_brand_display !== 'anchor' && c.anchor ? `Anc ${c.anchor}` : '',
      p.thread_brand_display !== 'cosmo' && c.cosmo ? `Cos ${c.cosmo}` : '',
    ].filter(Boolean).join(' · ');

    const row = document.createElement('div');
    row.className = 'floss-row';
    if (idx === state.activeColorIndex) row.classList.add('active-paint');
    if (idx === state.spotlightIndex) row.classList.add('spotlighted');
    if (isComplete) row.classList.add('complete-color');

    row.innerHTML = `
      <div class="floss-symbol-box" style="background:${c.hex};color:${c.ink}">${escapeHtml(c.symbol)}</div>
      <div class="floss-info">
        <div class="floss-code-line">
          <span class="floss-code">${escapeHtml(brandCode)}</span>
          <span class="floss-count mono">${isComplete ? 'Done ✓' : `${rem} left`} / ${c.stitches}</span>
        </div>
        <div class="floss-name" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}${altCodes ? ` · ${escapeHtml(altCodes)}` : ''}</div>
        <div class="floss-bar"><span style="width:${pct}%"></span></div>
      </div>
      <button class="floss-edit-btn" type="button" title="Edit symbol, replace thread, or merge">✎</button>
    `;

    row.addEventListener('click', (e) => {
      if (e.target.closest('.floss-edit-btn')) {
        e.stopPropagation();
        openThreadModal(idx);
        return;
      }
      state.activeColorIndex = idx;
      // Clicking active spotlight toggles it off; otherwise spotlights this floss
      if (state.spotlightIndex === idx) {
        setSpotlight(-1);
      } else {
        setSpotlight(idx);
      }
    });

    listEl.appendChild(row);
  }
}

function renderOutlinesPanel() {
  const p = state.current;
  if (!p) return;
  const segs = p.backstitch || [];
  const doneCount = segs.filter((s) => s.done).length;
  const badge = document.getElementById('outline-progress-badge');
  badge.textContent = segs.length === 0 ? '0 lines' : `${doneCount} / ${segs.length} done`;

  const t = state.outlineThread;
  const sw = document.getElementById('outline-active-swatch');
  sw.style.setProperty('--outline-color', t.hex);
  document.getElementById('outline-active-code').textContent = formatThreadLabel(t, p.thread_brand_display);
  document.getElementById('outline-active-name').textContent = t.name;

  // Render quick classic outline thread buttons
  const presetsEl = document.getElementById('outline-quick-swatches');
  presetsEl.innerHTML = '';
  for (const preset of CLASSIC_OUTLINE_THREADS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-swatch-btn';
    if (preset.code === t.code && preset.brand === (t.brand || 'DMC')) btn.classList.add('active');
    btn.style.background = preset.hex;
    btn.title = `DMC ${preset.code} — ${preset.name}`;
    btn.addEventListener('click', () => {
      state.outlineThread = { ...preset };
      renderOutlinesPanel();
      setTool('backstitch-draw');
    });
    presetsEl.appendChild(btn);
  }

  // Summarize outline threads currently in pattern
  const summaryEl = document.getElementById('outline-thread-summary');
  if (segs.length === 0) {
    summaryEl.innerHTML = '<p class="muted-sm">No outlines yet. Tap <strong>Auto-Outline</strong> above or pick <strong>Draw ╱</strong> on the left to trace outlines with your Apple Pencil.</p>';
    return;
  }

  const groups = new Map();
  for (const seg of segs) {
    const key = `${seg.brand || 'DMC'}:${seg.code || '310'}:${seg.strands || 1}`;
    if (!groups.has(key)) {
      groups.set(key, { ...seg, count: 0, doneCount: 0 });
    }
    const g = groups.get(key);
    g.count += 1;
    if (seg.done) g.doneCount += 1;
  }

  summaryEl.innerHTML = '';
  for (const g of [...groups.values()].sort((a, b) => b.count - a.count)) {
    const row = document.createElement('div');
    row.className = 'outline-summary-row';
    row.innerHTML = `
      <span class="outline-line-swatch" style="--outline-color:${g.hex};width:28px;height:28px"></span>
      <div class="floss-info">
        <div class="floss-code-line">
          <span class="floss-code">${escapeHtml(formatThreadLabel(g, p.thread_brand_display))}</span>
          <span class="mono muted-sm">${g.doneCount}/${g.count}</span>
        </div>
        <div class="floss-name">${escapeHtml(g.name)} · ${g.strands || 1} strand${(g.strands || 1) > 1 ? 's' : ''}</div>
      </div>
    `;
    summaryEl.appendChild(row);
  }
}

async function runAutoOutline(append) {
  const p = state.current;
  if (!p) return;
  const threshold = parseFloat(document.getElementById('studio-bs-threshold').value || '26');
  const smooth = document.getElementById('studio-bs-smooth').checked;
  const btn = document.getElementById(append ? 'btn-auto-outline-add' : 'btn-auto-outline-replace');
  const origText = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Generating...';
  try {
    const res = await api.autoBackstitch({
      width: p.width,
      height: p.height,
      palette: p.palette,
      grid: p.grid,
      threshold,
      outline_outer: true,
      smooth_diagonals: smooth,
      min_chain_len: 2,
      thread: state.outlineThread,
      strands: state.outlineStrands,
    });
    const generated = res.backstitch || [];
    pushUndoSnapshot();
    if (append) {
      const existing = p.backstitch || [];
      const seen = new Set(existing.map((s) => canonicalSegKey(s.x1, s.y1, s.x2, s.y2)));
      for (const seg of generated) {
        const key = canonicalSegKey(seg.x1, seg.y1, seg.x2, seg.y2);
        if (!seen.has(key)) {
          existing.push(seg);
          seen.add(key);
        }
      }
      p.backstitch = existing;
    } else {
      p.backstitch = generated;
    }
    renderer.showBackstitch = true;
    document.getElementById('btn-toggle-backstitch')?.classList.add('active');
    markDirty('backstitch');
    updateStudioStats();
    renderOutlinesPanel();
    renderShoppingList();
    renderCanvas();
    toast(`Generated ${generated.length} backstitch outline segments`);
  } catch (err) {
    toast(`Auto-outline failed: ${err.message}`, true);
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
}

function renderShoppingList() {
  const p = state.current;
  if (!p) return;
  const owned = new Set(p.owned_threads || []);
  const listEl = document.getElementById('shopping-list');
  document.getElementById('shopping-aida-label').textContent = `${p.fabric_count}-ct`;
  listEl.innerHTML = '';

  const used = p.palette.filter((c) => c.stitches > 0).map((c) => ({ ...c, _bsOnly: false }));
  const presentKeys = new Set(used.map((c) => `${c.brand}:${c.code}`));

  // Include any backstitch-only thread colors (e.g. DMC 310 Black outlines) in shopping list!
  for (const seg of p.backstitch || []) {
    const key = `${seg.brand || 'DMC'}:${seg.code || '310'}`;
    if (!presentKeys.has(key)) {
      presentKeys.add(key);
      used.push({
        code: seg.code || '310',
        brand: seg.brand || 'DMC',
        name: seg.name || 'Black',
        hex: seg.hex || '#000000',
        anchor: seg.anchor || '',
        cosmo: seg.cosmo || '',
        jp_coats: seg.jp_coats || '',
        stitches: 0,
        skeins: 0.1,
        _bsOnly: true,
      });
    }
  }
  let ownedCount = 0;

  for (const c of used) {
    const key = `${c.brand}:${c.code}`;
    const isOwned = owned.has(key);
    if (isOwned) ownedCount++;
    const wholeSkeins = Math.max(1, Math.ceil(c.skeins || 0.01));
    const detailText = c._bsOnly
      ? `${escapeHtml(c.name)} · Backstitch outline thread`
      : `${escapeHtml(c.name)} · ${c.stitches.toLocaleString()} stitches`;

    const label = document.createElement('label');
    label.className = `shopping-item${isOwned ? ' owned' : ''}`;
    label.innerHTML = `
      <input type="checkbox" ${isOwned ? 'checked' : ''} />
      <span class="swatch-dot" style="background:${c.hex}"></span>
      <div class="floss-info">
        <div class="floss-code-line">
          <span class="floss-code">${escapeHtml(formatThreadLabel(c, p.thread_brand_display))}</span>
          <span class="mono muted-sm">${wholeSkeins} skein${wholeSkeins > 1 ? 's' : ''}${c._bsOnly ? '' : ` (${c.skeins.toFixed(2)})`}</span>
        </div>
        <div class="floss-name">${detailText}</div>
      </div>
    `;
    label.querySelector('input').addEventListener('change', (e) => {
      if (e.target.checked) owned.add(key);
      else owned.delete(key);
      p.owned_threads = [...owned];
      markDirty('meta');
      renderShoppingList();
    });
    listEl.appendChild(label);
  }

  document.getElementById('shopping-summary').textContent = `${ownedCount} / ${used.length} owned`;
}

function renderFabricSpecs() {
  const p = state.current;
  if (!p) return;
  const eff = p.fabric_count >= 28 ? p.fabric_count / 2 : p.fabric_count;
  const inW = (p.width / eff).toFixed(1);
  const inH = (p.height / eff).toFixed(1);
  const cmW = ((p.width / eff) * 2.54).toFixed(1);
  const cmH = ((p.height / eff) * 2.54).toFixed(1);
  // Recommended cut cloth adds 3 inches margin per side (6 inches total)
  const cutInW = (p.width / eff + 6).toFixed(1);
  const cutInH = (p.height / eff + 6).toFixed(1);

  document.getElementById('studio-spec-cards').innerHTML = `
    <div class="spec-card"><div class="spec-card-label">Stitch Grid</div><div class="spec-card-value mono">${p.width} × ${p.height}</div></div>
    <div class="spec-card"><div class="spec-card-label">Active Colors</div><div class="spec-card-value mono">${p.palette.length}</div></div>
    <div class="spec-card"><div class="spec-card-label">Design Size</div><div class="spec-card-value mono">${inW}" × ${inH}"</div><div class="muted-sm">${cmW} × ${cmH} cm</div></div>
    <div class="spec-card"><div class="spec-card-label">Cut Fabric (+3" border)</div><div class="spec-card-value mono">${cutInW}" × ${cutInH}"</div><div class="muted-sm">Includes framing margin</div></div>
  `;
}

// ===================== OFFICIAL DMC THREAD PICKER / EDITOR MODAL =====================
function bindThreadModalEvents() {
  const searchInput = document.getElementById('thread-search-input');
  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadThreadCatalogList(searchInput.value), 120);
  });

  const colorWell = document.getElementById('thread-custom-color');
  const hexInput = document.getElementById('thread-custom-hex');
  const syncAndMatch = async (hex) => {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
    colorWell.value = hex;
    hexInput.value = hex.toUpperCase();
    await loadClosestDmcMatches(hex);
  };
  colorWell.addEventListener('input', () => syncAndMatch(colorWell.value));
  hexInput.addEventListener('change', () => {
    const cleaned = hexInput.value.trim().startsWith('#') ? hexInput.value.trim() : `#${hexInput.value.trim()}`;
    syncAndMatch(cleaned);
  });

  document.getElementById('btn-use-custom-hex').addEventListener('click', async () => {
    const hex = colorWell.value.toUpperCase();
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    let nearest = null;
    try {
      const res = await api.matchThreads(hex, 1);
      nearest = res.matches?.[0] || null;
    } catch {}
    applyChosenThread({
      code: nearest ? `~${nearest.code}` : hex.slice(1),
      brand: 'Custom',
      name: nearest ? `Custom (near DMC ${nearest.code} ${nearest.name})` : `Custom ${hex}`,
      r, g, b, hex,
      anchor: nearest?.anchor || '',
      cosmo: nearest?.cosmo || '',
      jp_coats: nearest?.jp_coats || '',
      ink: contrastInk(r, g, b),
    });
  });

  // Change symbol for an existing color
  document.getElementById('thread-symbol-select').addEventListener('change', (e) => {
    const p = state.current;
    const idx = state.editingColorIndex;
    if (!p || idx < 0) return;
    pushUndoSnapshot();
    p.palette[idx].symbol = e.target.value;
    markDirty('grid');
    renderFlossLegend();
    updateSpotlightBanner();
    renderCanvas();
    toast(`Symbol changed to ${e.target.value}`);
  });

  // Merge color into another color
  document.getElementById('btn-merge-thread').addEventListener('click', () => {
    const p = state.current;
    const fromIdx = state.editingColorIndex;
    const toIdx = parseInt(document.getElementById('thread-merge-select').value, 10);
    if (!p || fromIdx < 0 || Number.isNaN(toIdx) || fromIdx === toIdx) return;

    pushUndoSnapshot();
    const newTarget = toIdx > fromIdx ? toIdx - 1 : toIdx;
    for (let i = 0; i < p.grid.length; i++) {
      if (p.grid[i] === fromIdx) p.grid[i] = newTarget;
      else if (p.grid[i] > fromIdx) p.grid[i]--;
    }
    p.palette.splice(fromIdx, 1);
    state.activeColorIndex = Math.max(0, Math.min(newTarget, p.palette.length - 1));
    state.spotlightIndex = -1;
    renderer.spotlightIndex = -1;
    recomputeLocalPaletteStats();
    markDirty('grid');
    document.getElementById('modal-thread').classList.add('hidden');
    updateStudioStats();
    renderFlossLegend();
    renderShoppingList();
    updateSpotlightBanner();
    renderCanvas();
    toast('Threads merged cleanly');
  });

  // Remove color (clears its cells to empty fabric)
  document.getElementById('btn-remove-thread').addEventListener('click', () => {
    const p = state.current;
    const idx = state.editingColorIndex;
    if (!p || idx < 0) return;
    const c = p.palette[idx];
    if (c.stitches > 0 && !window.confirm(`Remove ${c.brand} ${c.code} and clear its ${c.stitches} stitches to empty fabric?`)) {
      return;
    }
    pushUndoSnapshot();
    for (let i = 0; i < p.grid.length; i++) {
      if (p.grid[i] === idx) {
        p.grid[i] = -1;
        p.completed[i] = 0;
      } else if (p.grid[i] > idx) {
        p.grid[i]--;
      }
    }
    p.palette.splice(idx, 1);
    state.activeColorIndex = Math.min(state.activeColorIndex, p.palette.length - 1);
    state.spotlightIndex = -1;
    renderer.spotlightIndex = -1;
    recomputeLocalPaletteStats();
    markDirty('grid');
    markDirty('completed');
    document.getElementById('modal-thread').classList.add('hidden');
    updateStudioStats();
    renderFlossLegend();
    renderShoppingList();
    updateSpotlightBanner();
    renderCanvas();
    toast(`Removed ${c.brand} ${c.code}`);
  });
}

async function openOutlineThreadPicker() {
  if (!state.current) return;
  state.pickingOutlineThread = true;
  state.editingColorIndex = -1;
  document.getElementById('thread-modal-title').textContent = 'Choose Backstitch Outline Thread (DMC)';
  document.getElementById('thread-edit-extras').classList.add('hidden');
  document.getElementById('btn-remove-thread').classList.add('hidden');
  document.getElementById('thread-custom-color').value = state.outlineThread.hex;
  document.getElementById('thread-custom-hex').value = state.outlineThread.hex;
  await loadClosestDmcMatches(state.outlineThread.hex);
  document.getElementById('thread-search-input').value = '';
  await loadThreadCatalogList('');
  document.getElementById('modal-thread').classList.remove('hidden');
}

async function openThreadModal(colorIndex) {
  const p = state.current;
  if (!p) return;
  state.pickingOutlineThread = false;
  state.editingColorIndex = colorIndex;
  const isEdit = colorIndex >= 0 && colorIndex < p.palette.length;

  document.getElementById('thread-modal-title').textContent = isEdit
    ? `Edit Floss: ${p.palette[colorIndex].brand} ${p.palette[colorIndex].code} (${p.palette[colorIndex].name})`
    : 'Add Official DMC Thread to Palette';

  const extras = document.getElementById('thread-edit-extras');
  const removeBtn = document.getElementById('btn-remove-thread');
  extras.classList.toggle('hidden', !isEdit);
  removeBtn.classList.toggle('hidden', !isEdit);

  if (isEdit) {
    const cur = p.palette[colorIndex];
    const usedSyms = new Set(p.palette.map((x, i) => (i === colorIndex ? '' : x.symbol)));
    const symSel = document.getElementById('thread-symbol-select');
    symSel.innerHTML = '';
    const allSyms = state.symbols.length ? state.symbols : ['●', '■', '▲', '◆', '★', '♥', '✚', '✖', '○', '□'];
    for (const s of allSyms) {
      if (usedSyms.has(s)) continue;
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      if (s === cur.symbol) opt.selected = true;
      symSel.appendChild(opt);
    }

    const mergeSel = document.getElementById('thread-merge-select');
    mergeSel.innerHTML = '';
    p.palette.forEach((other, i) => {
      if (i === colorIndex) return;
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `${other.symbol} ${other.brand} ${other.code} — ${other.name}`;
      mergeSel.appendChild(opt);
    });

    document.getElementById('thread-custom-color').value = cur.hex;
    document.getElementById('thread-custom-hex').value = cur.hex;
    await loadClosestDmcMatches(cur.hex);
  } else {
    await loadClosestDmcMatches(document.getElementById('thread-custom-color').value);
  }

  document.getElementById('thread-search-input').value = '';
  await loadThreadCatalogList('');
  document.getElementById('modal-thread').classList.remove('hidden');
}

async function loadClosestDmcMatches(hex) {
  const box = document.getElementById('thread-closest-matches');
  try {
    const res = await api.matchThreads(hex, 5);
    box.innerHTML = '';
    for (const t of res.matches || []) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'match-chip';
      chip.innerHTML = `<span class="swatch-dot" style="background:${t.hex}"></span><strong>DMC ${escapeHtml(t.code)}</strong> ${escapeHtml(t.name)} <span class="muted-sm mono">ΔE ${t.delta_e}</span>`;
      chip.addEventListener('click', () => applyChosenThread(t));
      box.appendChild(chip);
    }
  } catch {
    box.innerHTML = '';
  }
}

async function loadThreadCatalogList(query) {
  const list = document.getElementById('thread-catalog-list');
  try {
    const res = await api.searchThreads(query, 80);
    list.innerHTML = '';
    for (const t of res.threads || []) {
      const alts = [
        t.anchor ? `Anchor ${t.anchor}` : '',
        t.cosmo ? `Cosmo ${t.cosmo}` : '',
      ].filter(Boolean).join(' · ');
      const row = document.createElement('div');
      row.className = 'catalog-row';
      row.innerHTML = `
        <span class="catalog-swatch" style="background:${t.hex}"></span>
        <div class="floss-info">
          <div class="floss-code-line">
            <span class="floss-code">DMC ${escapeHtml(t.code)} — ${escapeHtml(t.name)}</span>
            <span class="mono muted-sm">${t.hex}</span>
          </div>
          ${alts ? `<div class="floss-name">${escapeHtml(alts)}</div>` : ''}
        </div>
      `;
      row.addEventListener('click', () => applyChosenThread(t));
      list.appendChild(row);
    }
  } catch (err) {
    list.innerHTML = `<div style="padding:12px">${escapeHtml(err.message)}</div>`;
  }
}

function applyChosenThread(thread) {
  const p = state.current;
  if (!p) return;

  if (state.pickingOutlineThread) {
    state.pickingOutlineThread = false;
    state.outlineThread = {
      code: thread.code,
      brand: thread.brand || 'DMC',
      name: thread.name,
      r: thread.r,
      g: thread.g,
      b: thread.b,
      hex: thread.hex,
      anchor: thread.anchor || '',
      cosmo: thread.cosmo || '',
      jp_coats: thread.jp_coats || '',
    };
    document.getElementById('modal-thread').classList.add('hidden');
    renderOutlinesPanel();
    setTool('backstitch-draw');
    toast(`Outline thread set to ${thread.brand || 'DMC'} ${thread.code}`);
    return;
  }

  pushUndoSnapshot();

  if (state.editingColorIndex >= 0 && state.editingColorIndex < p.palette.length) {
    const existing = p.palette[state.editingColorIndex];
    p.palette[state.editingColorIndex] = {
      ...existing,
      code: thread.code,
      brand: thread.brand || 'DMC',
      name: thread.name,
      r: thread.r,
      g: thread.g,
      b: thread.b,
      hex: thread.hex,
      ink: thread.ink || contrastInk(thread.r, thread.g, thread.b),
      anchor: thread.anchor || '',
      cosmo: thread.cosmo || '',
      jp_coats: thread.jp_coats || '',
    };
    toast(`Swapped to ${thread.brand || 'DMC'} ${thread.code}`);
  } else {
    const used = new Set(p.palette.map((c) => c.symbol));
    const nextSym = (state.symbols || []).find((s) => !used.has(s)) || String(p.palette.length + 1);
    p.palette.push({
      code: thread.code,
      brand: thread.brand || 'DMC',
      name: thread.name,
      r: thread.r,
      g: thread.g,
      b: thread.b,
      hex: thread.hex,
      symbol: nextSym,
      ink: thread.ink || contrastInk(thread.r, thread.g, thread.b),
      anchor: thread.anchor || '',
      cosmo: thread.cosmo || '',
      jp_coats: thread.jp_coats || '',
      stitches: 0,
      skeins: 0,
    });
    state.activeColorIndex = p.palette.length - 1;
    setTool('paint');
    toast(`Added ${thread.brand || 'DMC'} ${thread.code} to palette`);
  }

  recomputeLocalPaletteStats();
  markDirty('grid');
  document.getElementById('modal-thread').classList.add('hidden');
  renderFlossLegend();
  renderShoppingList();
  updateSpotlightBanner();
  renderCanvas();
}

// ===================== EXPORT & PRINT =====================
function bindExportEvents() {
  document.getElementById('btn-export-open').addEventListener('click', () => {
    if (!state.current) return;
    document.getElementById('export-style').value = renderer.chartMode;
    document.getElementById('modal-export').classList.remove('hidden');
  });

  document.getElementById('btn-export-png').addEventListener('click', () => {
    if (!state.current) return;
    recomputeLocalPaletteStats();
    downloadChartPng(state.current, {
      style: document.getElementById('export-style').value,
      includeProgress: document.getElementById('export-include-progress').checked,
    });
    toast('Chart PNG downloaded');
  });

  document.getElementById('btn-export-print').addEventListener('click', () => {
    if (!state.current) return;
    recomputeLocalPaletteStats();
    const ok = printChartSheet(state.current, {
      style: document.getElementById('export-style').value,
      includeProgress: document.getElementById('export-include-progress').checked,
    });
    if (!ok) toast('Allow pop-ups to open print preview', true);
  });

  document.getElementById('btn-export-json').addEventListener('click', () => {
    if (!state.current) return;
    downloadPatternJson(state.current);
    toast('Pattern JSON backup downloaded');
  });
}

// ===================== HELPERS =====================
function contrastInk(r, g, b) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.32 ? '#141210' : '#FFFFFF';
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatRelativeDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

init();
