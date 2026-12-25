# Cross-Stitch Studio

A self-hosted, local-network web application that converts any picture into a cross-stitch pattern of **arbitrary user-defined stitch dimensions**, matches colors to **official embroidery thread standards (454 DMC 6-strand cotton colors with Anchor, Cosmo, and J&P Coats equivalents)**, and provides an **iPad + Apple Pencil–first studio** for creating, saving, editing, and marking off completed stitches.

> ### New here or don't use Git?
> - 📦 **[Download Cross-Stitch Studio (.zip)](https://github.com/tryingtothinkagain/cross-stitch-studio/releases/latest/download/cross-stitch-studio.zip)** — unzip and double-click `start.bat` (Windows) or `start-mac.command` (Mac)
> - 📖 **[Read the Plain-English Instruction Manual (USER_GUIDE.md)](USER_GUIDE.md)** — step-by-step setup for Windows, Mac, and iPad + Apple Pencil (no Git or coding needed!)

---

## Features

### Photo-to-Pattern Conversion
- **Arbitrary stitch dimensions**: Set any custom stitch width and height (from `4 × 4` up to `400 × 400`) with optional aspect-ratio lock and live finished size calculator for 11-, 14-, 16-, 18-, 22-, 28-, and 32-count fabric (inches & cm).
- **Perceptual thread matching (CIEDE2000)**: Uses CIELAB k-means++ quantization and vectorized **CIEDE2000 (ΔE₀₀)** matching against **454 official DMC 6-strand cotton embroidery floss colors** (or exact photo colors annotated with nearest DMC matches).
- **Interactive crop & framing**: Drag and resize the crop box directly on your uploaded photo, adjust brightness/contrast/saturation, control Floyd-Steinberg dithering (`0%–100%`), keep transparent PNG regions unstitched, and clean up isolated "confetti" stitches.

### Standard Cross-Stitch Chart Conventions
- **Unambiguous chart symbols**: Automatically assigns high-contrast, non-confusable traditional chart symbols (`●`, `■`, `▲`, `◆`, `★`, `♥`, `✚`, `○`, `□`, etc.) with WCAG-computed ink contrast.
- **Four canonical chart styles**:
  1. **Color + Symbols** (colored squares with contrasting symbols)
  2. **Black & White Symbols** (classic printed leaflet chart)
  3. **Colored Symbols** (Dimensions-style thread-colored symbols on a clean white grid)
  4. **Realistic Cross-Stitch Preview** (textured `×` embroidery stitches on Aida cloth)
- **Standard chart navigation**: Bold 10×10 counting gridlines, 5×5 mid-lines, sticky top & left 10-stitch coordinate rulers, and center-point arrows (`▼` / `▶`) with center crosshairs.
- **Multi-brand thread reference**: Display codes in **DMC**, **Anchor**, **Cosmo**, or **J&P Coats** equivalents, complete with stitch counts and estimated 8m skein requirements.
- **Backstitch Outlines**: Auto-generate crisp black (or any DMC color) backstitch outlines along high-contrast edges with automatic 45° diagonal curve smoothing, or trace, erase, and mark off outlines manually from stitch hole to stitch hole with Apple Pencil — complete with contrast halos on charts, realistic thread rendering over `×` stitches, and a dedicated Backstitch section in the Floss Key, Shopping List, and printed PNG charts.

### Built for iPad & Apple Pencil
- **Palm Rejection (`Stylus Only` mode)**: Auto-activates the moment an Apple Pencil touches the canvas — your stylus marks/edits stitches cleanly while your palm and fingers only pan (1 finger) and pinch-zoom (2 fingers).
- **Gap-free Bresenham strokes**: Sweeping the stylus quickly across rows marks every stitch without skipping cells.
- **Progress tracking tools**:
  - **Smart Mark ✓**: Swipe open stitches to mark them completed, or swipe completed stitches to unmark.
  - **Working Highlighter**: Classic yellow-highlighter cell state for marking parked threads or the next area to stitch.
  - **Block Mark ✓**: Tap a contiguous color region to mark/unmark the whole block at once.
  - **Color Spotlight + Brush Lock**: Tap any color in the Floss Key to isolate it on the chart and optionally lock your brush so you never accidentally mark neighboring colors.
  - **Four completed styles**: Dim + Checkmark, Cross-Out, Realistic Finished `×` Stitch (watch the pattern stitch itself to life as you mark cells!), or Fade Out.
- **Full pattern editing**: Paint stitches, erase to empty cloth, flood-recolor regions, eyedropper, add/replace colors from the searchable 454-color DMC catalog (with live CIEDE2000 custom color matching), customize symbols, merge colors, and 60-step Undo/Redo.
- **Auto-saving local SQLite library**: Every pattern, edit, completed stitch, owned-thread checkbox, and project note saves automatically to the host PC and syncs across all devices on your LAN.
- **Privacy-First Opt-In Update Checker & One-Click Upgrade**: Makes **zero outbound internet calls by default** (offline unless you click **Check Now** or opt into background checks). When you choose to upgrade, downloads strictly from official GitHub Releases over HTTPS, verifies SHA-256 digest & ZIP integrity with Zip-Slip protection, protects `data/stitchcraft.db`, enforces same-origin CSRF checks, and restarts cleanly.
- **Printable Chart & Backup Export**: Download high-resolution PNG charts with a full Floss Key, print directly from the browser, or export/import portable `.json` backups.

---

## Quick Start

### Prerequisites
- Python 3.10+ (tested on Python 3.13)
- `Pillow` and `numpy`

### Install Dependencies & Run

```bash
pip install -r requirements.txt
python server.py
```

On Windows, you can also double-click **`start.bat`** or run:

```powershell
.\start.ps1
```

The server binds to `0.0.0.0:8080` by default (override with `--port 9000` or `PORT=9000`) and prints your local computer URL and your LAN IP URL for your iPad:

```text
============================================================
  Cross-Stitch Studio is running!
============================================================
  This computer : http://localhost:8080
  iPad / LAN    : http://10.0.10.85:8080
============================================================
```

### Connecting from an iPad on the Same Wi-Fi Network

1. Make sure the iPad is on the same local network as the host computer.
2. Open Safari on the iPad and enter the **iPad / LAN** URL printed by the server (e.g. `http://10.0.10.85:8080`).
3. *(Optional)* In Safari, tap **Share → Add to Home Screen** to launch Cross-Stitch Studio as a full-screen app.
4. **Windows Firewall note**: If Windows classifies your network as **Public**, Windows Defender Firewall may block inbound connections from the iPad until TCP port `8080` is allowed for `LocalSubnet`. Run the included helper script once as Administrator:
   ```powershell
   .\scripts\allow-lan-firewall.ps1
   ```

---

## Running Tests

```bash
pytest
```

---

## Project Structure

```text
cross-stitch-studio/
├── USER_GUIDE.md               # Plain-English instruction manual (no Git required)
├── INSTRUCTIONS.html           # Double-click offline manual for Windows & Mac
├── server.py                   # ThreadingHTTPServer REST API & static host
├── start.bat / start.ps1       # Windows quick-launch scripts (auto-installs deps)
├── start-mac.command           # macOS double-click launcher (auto-installs deps)
├── scripts/
│   ├── allow-lan-firewall.ps1  # Optional Windows Firewall LocalSubnet helper
│   └── build_release.py        # Rebuilds INSTRUCTIONS.html and dist/cross-stitch-studio.zip
├── app/
│   ├── version.py              # Semantic version & GitHub release coordinates
│   ├── updater.py              # Background GitHub release checker & safe ZIP self-updater
│   ├── thread_catalog.json     # 454 official DMC floss colors + Anchor/Cosmo/J&P equivalents
│   ├── symbols.py              # Standard non-confusable chart symbols & WCAG ink helper
│   ├── color_engine.py         # CIELAB k-means++, CIEDE2000 matcher, dithering & confetti cleaner
│   ├── backstitch.py           # Auto-backstitch outline detector & 45° diagonal curve smoother
│   ├── storage.py              # Thread-safe SQLite (WAL) pattern persistence
│   └── network.py              # Local LAN IP discovery
├── static/
│   ├── index.html              # Responsive iPadOS PWA & desktop UI
│   ├── css/styles.css          # Warm Linen Atelier & Midnight Aida themes
│   └── js/
│       ├── app.js              # Library, studio state, undo/redo, auto-save, thread manager
│       ├── canvas_renderer.js  # High-DPI frustum-culled chart & realistic X-stitch renderer
│       ├── pointer_controller.js # Apple Pencil palm rejection, Bresenham strokes & pinch-zoom
│       ├── creator_modal.js    # Photo upload, interactive crop & live pattern converter
│       ├── export_engine.js    # Printable high-res chart PNG, print sheet & JSON export
│       └── api.js              # Backend REST client
└── tests/                      # Automated unit & HTTP API integration tests
```

## License

MIT License — see [LICENSE](LICENSE).
