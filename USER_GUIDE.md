# Cross-Stitch Studio — User Guide & Setup Manual

Welcome to **Cross-Stitch Studio**! This guide is written for everyone — **no Git, coding, or command-line experience needed.**

Cross-Stitch Studio runs privately on your home computer and lets you open it from your **iPad, tablet, phone, or computer** over your home Wi-Fi to turn any picture into a cross-stitch pattern (matched to official **DMC embroidery floss** colors) and mark off stitches with your **Apple Pencil** or finger.

---

## Quick Download (No Git Required)

1. Download the latest ZIP file directly:
   👉 **[Download Cross-Stitch Studio (ZIP)](https://github.com/tryingtothinkagain/cross-stitch-studio/releases/latest/download/cross-stitch-studio.zip)**
   *(Or visit the [Releases Page](https://github.com/tryingtothinkagain/cross-stitch-studio/releases/latest) to see all downloads.)*
2. **Unzip the folder** onto your computer (for example, into your **Documents** or **Desktop** folder):
   - **Windows:** Right-click `cross-stitch-studio.zip` → click **Extract All...** → click **Extract**. *(Important: Don't try to run it from inside the ZIP preview — always extract it first!)*
   - **Mac:** Double-click `cross-stitch-studio.zip` to unpack the folder.

---

## Step 1: One-Time Python Setup (Takes ~2 Minutes)

Cross-Stitch Studio runs on Python 3 (free and official). If you already have Python 3.10 or newer installed, you can skip right to **Step 2**.

### On Windows
1. Go to **[python.org/downloads](https://www.python.org/downloads/)** and click the big yellow **Download Python** button.
2. Open the downloaded installer.
3. **IMPORTANT:** Before clicking *Install Now*, check the box at the very bottom that says:
   ✅ **`Add python.exe to PATH`**
4. Click **Install Now** and wait for it to finish.

### On Mac
1. Go to **[python.org/downloads](https://www.python.org/downloads/)** and download the macOS installer (`.pkg`).
2. Double-click the installer and follow the prompts to finish.

---

## Step 2: Start Cross-Stitch Studio

### On Windows
1. Open the extracted `cross-stitch-studio` folder.
2. Double-click **`start.bat`**.
   - *First time only:* It will automatically install the two small image libraries it needs (`Pillow` and `NumPy`) — this takes about 20 seconds and needs an internet connection once. After that, it works completely offline on your home Wi-Fi!
   - *Windows SmartScreen pop-up?* If Windows says "Windows protected your PC," click **More info** → **Run anyway**.

### On Mac
1. Open the extracted `cross-stitch-studio` folder.
2. Double-click **`start-mac.command`** (or **Right-click → Open** the first time if macOS asks to confirm opening a downloaded script).
   - *If macOS says you don't have permission to run `start-mac.command`:* Open **Terminal**, type `chmod +x `, drag `start-mac.command` into the Terminal window, press **Enter**, and then double-click `start-mac.command`.

### Keep the Server Window Open
When it starts, you will see a small window displaying your addresses, similar to this:

```text
============================================================
  Cross-Stitch Studio is running!
============================================================
  This computer : http://localhost:8080
  iPad / LAN    : http://192.168.1.42:8080
  Hostname      : http://MY-PC:8080
============================================================
```

- **Leave this window open** while you or your iPad are using the website.
- When you are finished for the day, you can simply close the window (all your patterns and progress are already auto-saved!).

---

## Step 3: Open It on Your Computer or iPad

### On the Same Computer
Open your web browser (Chrome, Safari, Edge, or Firefox) and go to:
**`http://localhost:8080`**

### On Your iPad (or Phone / Another Computer on the Same Wi-Fi)
1. Make sure your iPad is connected to the **same home Wi-Fi network** as the computer running Cross-Stitch Studio.
2. Open **Safari** on your iPad.
3. Type the **`iPad / LAN`** address shown in the server window into Safari's address bar — for example: **`http://192.168.1.42:8080`** (use the exact numbers shown on *your* computer!).
4. **Pro Tip — Make It Feel Like a Native iPad App:**
   In Safari on your iPad, tap the **Share button** (square with upward arrow) → tap **Add to Home Screen** → tap **Add**. Now you'll have a dedicated **Stitch Studio** icon on your iPad home screen that opens full-screen without Safari toolbars!

### If Your iPad Can't Connect (Windows Firewall)
Windows sometimes blocks incoming connections from other devices on your Wi-Fi if your network is marked **Public**.
1. In the extracted `cross-stitch-studio` folder, open the **`scripts`** folder.
2. Right-click **`allow-lan-firewall.ps1`** → click **Run with PowerShell** (and click **Yes** when Windows asks for Administrator permission).
3. This adds a safe local-network-only firewall rule for port `8080`. Refresh Safari on your iPad and it will load right away!

*(On Mac: if macOS pops up asking *"Do you want the application 'Python' to accept incoming network connections?"*, click **Allow**.)*

---

## How to Use Cross-Stitch Studio

### 1. Turning Any Photo into a Cross-Stitch Pattern
1. Tap **From Photo** (you can do this right from your iPad using your Photo Library or Camera, or from your computer!).
2. Choose any picture (JPEG, PNG, WebP, GIF, or iPhone/iPad HEIC photos).
3. **Optional — Crop your photo:** Tap the **Crop Original** tab and drag the box or corners to zoom in tightly on a face, pet, or flower.
4. **Choose your exact stitch size:**
   - Type any **Width** and **Height** (from `4` to `400` stitches).
   - Keep **Lock aspect** checked so your picture doesn't stretch, or uncheck it for completely custom dimensions.
   - Pick your **Fabric Count** (`11`, `14`, `16`, `18`, or `22-ct` Aida) to see the exact finished size in **inches and centimeters**.
5. **Choose your thread colors & style:**
   - **Official DMC Floss (454 colors):** Automatically matches every color to real DMC embroidery thread using perceptual CIEDE2000 matching.
   - **Maximum Floss Colors:** Slide between `2` and `72` colors (15–30 colors is a sweet spot for most charts).
   - **Dithering:** Keep at `0%` for clean solid blocks of color, or turn up to `25–50%` for softer shading in portraits and skies.
   - **Clean Confetti:** Raise to `2–6` to automatically remove tiny isolated single-stitch speckles!
   - **Add Backstitch Outlines (Optional):** Check **Add Backstitch Outlines (DMC 310 Black)** to automatically add crisp dark outlines around high-contrast edges (with adjustable **Outline Detail** and **Smooth diagonal curves** so curved petals and shapes look organic instead of stair-stepped!). You can also add, edit, or draw outlines anytime later in the Studio.
6. Preview how it will look sewn by tapping the **Stitch Simulation** tab, name your pattern, and tap **Save & Open in Studio**.

---

### 2. Stitching & Marking Off Cells with Apple Pencil (or Finger)

Once inside the **Studio**, every stroke auto-saves to your computer within a second (watch the green **Saved** badge in the top bar).

#### Apple Pencil Palm Rejection (`Stylus Only`)
- As soon as your **Apple Pencil** touches the pattern, **Stylus Only** mode turns on automatically (you can also toggle it manually in the top bar).
- When **Stylus Only** is active:
  - **Apple Pencil:** Draws and marks stitches cleanly.
  - **Fingers & Palm:** Never leave stray marks! Use **1 finger to pan/scroll** around the chart and **2 fingers to pinch-zoom** in and out.
- If you aren't using a stylus, turn **Stylus Only** off so 1 finger marks cells and 2 fingers pan/pinch-zoom.

#### Left Tool Dock — Progress Tracking Tools
- **Mark ✓ (Recommended everyday tool):** Swipe across unstitched cells to mark them **Completed** (shaded bright emerald green with a crisp checkmark). Swipe across already-completed cells to unmark them.
- **Add ✓:** Strictly marks cells as completed without accidentally unmarking cells you already finished.
- **Unmark:** Removes completed or highlighted marks.
- **Highlight:** Yellow highlighter mark — great for marking the next section you plan to stitch or where you parked a thread.
- **Block ✓:** Tap any contiguous block of one color to mark (or unmark) the whole block in a single tap!

#### Left Tool Dock — Backstitch Outline Tools (Making Details Pop!)
Near the end of a cross-stitch project, stitchers often add **backstitch outlines** (crisp straight, 45° diagonal, or slanted thread lines stitched from corner to corner of the fabric squares, typically in 1 strand of **DMC 310 Black** or **DMC 3371 Black Brown**) to make eyes, petals, lettering, and shapes stand out sharply.
- **Draw ╱:** Press on any stitch corner (hole A) and **drag straight to any other stitch corner (hole B)** — you'll see a live preview line! Drag horizontally, vertically, at **45° diagonally** (across 1 or multiple squares), or at a **fractional slant** (like 2-over-1 for gentle curves and whiskers), then lift to place the outline cleanly. Drag back onto the starting hole to cancel.
- **Done ╱:** Hover or tap/swipe along any outline line to mark it stitched — completed outlines light up in **bright emerald green** and tick up the outline counter (`╱`) in the top progress bar. Tap a completed green outline again to unmark it.
- **Erase ╱:** Hover and tap/swipe over any outline segment you want to remove.
- **Outlines Tab (Right Sidebar):**
  - Tap **Auto-Outline** to automatically detect crisp outlines around high-contrast edges (with an **Edge Detail** slider and **Smooth 45° diagonals** toggle — and you can always tap **Undo** if you want to adjust the sensitivity!).
  - Pick **1 strand** (classic crisp outline) or **2 strands** (bold accent) and choose from quick classic colors (`DMC 310 Black`, `DMC 3371 Black Brown`, `DMC 3799 Charcoal`, `DMC 823 Navy`, `DMC 938 Coffee`, `DMC B5200 Snow White`) or tap **Pick DMC** to choose any of the 454 official DMC colors!
  - Toggle **Outlines** on/off anytime from the bottom-right HUD. Any outline thread color is automatically included in your **Shopping List** and **Printable Chart Floss Key**.

#### Left Tool Dock — Pattern Editing Tools
Want to tweak a few stray stitches, fix an eye, or draw your own pattern from scratch?
- **Paint:** Draw with the currently selected floss color from the Floss Key.
- **Erase:** Turn a stitch back into empty unstitched fabric.
- **Recolor:** Tap a contiguous region to recolor the entire area with your active thread.
- **Pick (Eyedropper):** Tap any square on the chart to jump straight to that thread color.
- **Pan:** Drag the chart around with one finger or mouse.
- **Undo / Redo:** Tap the curved arrows in the top bar (or press `Ctrl+Z` / `Cmd+Z`) — keeps up to 60 steps of history!

#### Color Spotlight + Brush Lock (Stitcher's Secret Weapon!)
- Tap any color in the **Floss Key** on the right to **Spotlight** it. All cells of that thread pop clearly while every other color softly dims.
- Keep **Lock brush to color** checked in the floating top pill: now you can sweep your Apple Pencil freely across a busy section and it will **only mark stitches of that exact thread color** — zero accidental marks on neighboring colors!

---

### 3. Standard Chart Views & Completed Styles
- **Top bar — Chart View selector:**
  - **Color + Symbols:** Colored squares with high-contrast chart symbols (great on iPad).
  - **B&W Symbols:** Classic printed black-and-white symbol chart.
  - **Colored Symbols:** Clean white grid with thread-colored symbols (Dimensions style).
  - **Realistic Stitches:** Preview actual `×` embroidery stitches on woven Aida fabric!
- **Bottom-right HUD — Completed Style selector:**
  - **Done: Dim + ✓** — Softly shades completed cells with a crisp checkmark.
  - **Done: Cross-Out** — Traditional diagonal pencil cross-out marks.
  - **Done: Show × Stitch** — Turns every completed chart symbol into a finished embroidered `×` stitch so you can watch your project stitch itself to life as you go!
  - **Done: Fade Out** — Fades finished stitches away so only remaining work stays visible.
- **10×10 Grid & Center Arrows:** Toggle **Grid** (bold 10×10 counting lines + numbered margins) and **Center** (the standard `▼` and `▶` center arrows for starting from the middle of your fabric).

---

### 4. Floss Key, Thread Equivalents, Shopping List & Printing
- **Switch Thread Brand Labels:** At the top of the **Floss Key**, switch between **DMC**, **Anchor**, **Cosmo**, and **J&P Coats** equivalents anytime.
- **Edit, Replace, or Merge Colors:** Tap the **✎** icon on any thread row to:
  - Change its chart symbol to any standard cross-stitch symbol
  - Swap it to any of the **454 official DMC colors** (or pick a custom color and see the closest DMC matches with ΔE accuracy!)
  - **Merge** two nearly identical colors into one to simplify your thread list
  - **Remove** a color completely
- **Shopping & Notes Tab:** Check off threads you already own, see estimated 8m skeins needed for your chosen Aida count, and jot down fabric color, needle size, or gift notes.
- **Export / Print:** Tap **Export** in the top bar to:
  - Download a **High-Res Printable Chart + Floss Key (PNG)** in any of the 4 chart styles
  - **Print** directly from your browser
  - Download a portable **`.json` backup** to share a pattern with a friend (they can click **Import** in their Library to open it!).

---

## Keeping Up to Date (Privacy-First & Opt-In)
- **Zero outbound internet calls by default:** Cross-Stitch Studio runs 100% locally on your home Wi-Fi and does **not** contact GitHub or any outside server unless you ask it to.
- **Manual Check Anytime:** Click the version pill (e.g., `v1.2.1`) in the top-right corner of the Library and click **Check Now**.
- **Optional Automatic Background Checks:** Inside the **Software Updates** window, you can check **Automatically check GitHub in the background (opt-in)** if you'd like the app to notify you automatically whenever a new version is published.
- **One-Click Upgrade:** When a newer release is available, click **Upgrade to vX.Y.Z** to download the official release ZIP over HTTPS, verify its SHA-256 integrity, update the app files, and restart the server automatically.
- **Your saved patterns (`data/stitchcraft.db`) are never touched or erased during an upgrade.**
- *Security tip:* Always run Cross-Stitch Studio on a **personal computer on your private home Wi-Fi** (not on a work-managed computer or public/corporate Wi-Fi).

---

## Where Your Data Lives & How to Back It Up
- Everything is saved locally inside the `data` folder (`data/stitchcraft.db`) inside your `cross-stitch-studio` directory. Nothing is ever sent to any external server.
- To back up your entire library, simply copy the `data/stitchcraft.db` file somewhere safe (or export individual patterns as `.json` files).

---

## Troubleshooting

| Issue | Fix |
| :--- | :--- |
| **"Python was not found"** on Windows | Install Python from [python.org/downloads](https://www.python.org/downloads/) and make sure to check **`Add python.exe to PATH`** during installation. |
| **iPad says "Safari could not open the page"** | 1. Make sure the computer's server window is still open.<br>2. Confirm both devices are on the same Wi-Fi network (not Guest Wi-Fi).<br>3. On Windows, right-click `scripts\allow-lan-firewall.ps1` → **Run with PowerShell** to open port `8080` for your home network. |
| **Port 8080 is already in use** | Run the server on another port — on Windows: `py server.py --port 8085`, or on Mac: `python3 server.py --port 8085`, then use `:8085` on your iPad. |
| **Mac says `start-mac.command` is from an unidentified developer** | Right-click (or Control-click) `start-mac.command` → click **Open** → click **Open** again. |
| **Need a fresh copy of a pattern to stitch twice** | Open the pattern → go to the **Fabric & Grid** tab → click **Duplicate (Fresh Progress)**. |
