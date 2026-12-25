"""Build INSTRUCTIONS.html and the clean downloadable dist/cross-stitch-studio.zip."""

from __future__ import annotations

import hashlib
import pathlib
import stat
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.version import RELEASE_ASSET_NAME, __version__  # noqa: E402


def rebuild_instructions_html() -> pathlib.Path:
    """Render USER_GUIDE.md into a styled, standalone offline INSTRUCTIONS.html."""
    from markdown_it import MarkdownIt

    md_text = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
    md = MarkdownIt("commonmark", {"html": True, "linkify": False}).enable("table")
    body_html = md.render(md_text)

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Cross-Stitch Studio v{__version__} — User Guide &amp; Setup Manual</title>
  <style>
    :root {{ --bg:#f3ede2; --surface:#fbf8f2; --border:#ddd3c0; --text:#241f1a; --muted:#6c6257; --accent:#b35436; }}
    * {{ box-sizing: border-box; }}
    body {{ margin:0; padding:28px 16px 56px; background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,sans-serif; font-size:15px; line-height:1.65; }}
    main {{ max-width:820px; margin:0 auto; background:var(--surface); border:1px solid var(--border); border-radius:16px; padding:36px 40px; box-shadow:0 10px 30px rgba(36,31,26,0.08); }}
    h1,h2,h3,h4 {{ font-family:Georgia,"Iowan Old Style","Palatino Linotype",serif; color:var(--text); line-height:1.25; }}
    h1 {{ font-size:28px; margin-top:0; border-bottom:2px solid var(--border); padding-bottom:12px; }}
    h2 {{ font-size:21px; margin-top:32px; color:var(--accent); }}
    h3 {{ font-size:17px; margin-top:22px; }}
    a {{ color:var(--accent); font-weight:600; }}
    hr {{ border:none; border-top:1px solid var(--border); margin:26px 0; }}
    code {{ font-family:ui-monospace,"SF Mono",Consolas,monospace; background:#efe8da; padding:2px 6px; border-radius:5px; font-size:0.9em; }}
    pre {{ background:#241f1a; color:#f6f1e7; padding:14px 18px; border-radius:10px; overflow-x:auto; line-height:1.45; }}
    pre code {{ background:transparent; padding:0; color:inherit; }}
    table {{ width:100%; border-collapse:collapse; margin:16px 0; font-size:14px; }}
    th,td {{ border:1px solid var(--border); padding:10px 12px; text-align:left; vertical-align:top; }}
    th {{ background:#efe8da; font-weight:700; }}
    ul,ol {{ padding-left:22px; }}
    li {{ margin:6px 0; }}
    @media (max-width:640px) {{ main {{ padding:22px 18px; }} }}
  </style>
</head>
<body>
  <main>
{body_html}
  </main>
</body>
</html>
"""
    out = ROOT / "INSTRUCTIONS.html"
    out.write_text(html_doc, encoding="utf-8")
    return out


def build_release_zip() -> tuple[pathlib.Path, int]:
    """Create dist/cross-stitch-studio.zip cleanly without user data or caches."""
    # Ensure OS-appropriate line endings for double-click launchers
    mac_cmd = ROOT / "start-mac.command"
    mac_cmd.write_bytes(mac_cmd.read_text(encoding="utf-8").replace("\r\n", "\n").encode("utf-8"))
    win_bat = ROOT / "start.bat"
    win_bat.write_bytes(win_bat.read_text(encoding="utf-8").replace("\r\n", "\n").replace("\n", "\r\n").encode("utf-8"))

    dist_dir = ROOT / "dist"
    dist_dir.mkdir(exist_ok=True)
    zip_path = dist_dir / RELEASE_ASSET_NAME

    exclude_dirs = {".git", "data", "data_src", "dist", "__pycache__", ".pytest_cache", ".venv", "venv"}
    exclude_suffixes = {".pyc", ".pyo", ".db", ".db-wal", ".db-shm", ".zip"}

    count = 0
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for p in sorted(ROOT.rglob("*")):
            if not p.is_file():
                continue
            rel = p.relative_to(ROOT)
            if any(part in exclude_dirs for part in rel.parts):
                continue
            if p.suffix.lower() in exclude_suffixes or p.name == ".gitignore":
                continue
            arcname = f"cross-stitch-studio/{rel.as_posix()}"
            info = zipfile.ZipInfo(arcname)
            info.compress_type = zipfile.ZIP_DEFLATED
            mode = 0o755 if rel.as_posix() == "start-mac.command" else 0o644
            info.external_attr = (stat.S_IFREG | mode) << 16
            zf.writestr(info, p.read_bytes())
            count += 1
    return zip_path, count


def main() -> None:
    html_path = rebuild_instructions_html()
    zip_path, count = build_release_zip()
    digest = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    sha_path = zip_path.with_name(zip_path.name + ".sha256")
    sha_path.write_text(f"{digest}  {zip_path.name}\n", encoding="utf-8")
    print(f"Built {html_path.name} ({html_path.stat().st_size} bytes)")
    print(f"Built {zip_path} for v{__version__} ({zip_path.stat().st_size} bytes, {count} files)")
    print(f"SHA-256: {digest}")


if __name__ == "__main__":
    main()
