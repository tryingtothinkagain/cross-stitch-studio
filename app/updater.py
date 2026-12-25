"""Background GitHub Release update checker and safe self-updater.

Checks the latest public GitHub Release in a non-blocking background thread
and allows one-click upgrades from the web UI without ever touching the user's
saved patterns (`data/`), local virtual environment (`.venv/`), or `.git/`.
"""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Optional, Tuple

from .version import GITHUB_OWNER, GITHUB_REPO, RELEASE_ASSET_NAME, __version__

LATEST_RELEASE_API = f"https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/releases/latest"
ALLOWED_DOWNLOAD_PREFIX = f"https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases/download/"
MAX_ZIP_BYTES = 25 * 1024 * 1024  # 25 MB safety cap
PROTECTED_TOP_DIRS = {"data", "data_src", ".git", ".venv", "venv", "dist", "__pycache__", ".pytest_cache"}
CHECK_INTERVAL_SECONDS = 6 * 60 * 60  # Re-check gently every 6 hours


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def parse_version(tag: str) -> Tuple[int, ...]:
    """Parse 'v1.2.3' or '1.2.3' into a comparable tuple of ints."""
    cleaned = str(tag or "").strip().lstrip("vV")
    nums = re.findall(r"\d+", cleaned)
    if not nums:
        return (0,)
    parts = [int(n) for n in nums[:4]]
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


def is_newer_version(latest: str, current: str) -> bool:
    """Return True strictly when `latest` > `current`."""
    return parse_version(latest) > parse_version(current)


def _select_zip_asset(release_data: Dict[str, Any]) -> Tuple[str, str, int]:
    """Pick the downloadable ZIP asset (name, url, size) from GitHub release JSON."""
    assets = release_data.get("assets") or []
    # Prefer exact stable filename cross-stitch-studio.zip
    for asset in assets:
        name = str(asset.get("name", ""))
        url = str(asset.get("browser_download_url", ""))
        if name == RELEASE_ASSET_NAME and url.startswith(ALLOWED_DOWNLOAD_PREFIX):
            return name, url, int(asset.get("size", 0) or 0)
    # Fallback: any .zip asset on the official release
    for asset in assets:
        name = str(asset.get("name", ""))
        url = str(asset.get("browser_download_url", ""))
        if name.lower().endswith(".zip") and url.startswith(ALLOWED_DOWNLOAD_PREFIX):
            return name, url, int(asset.get("size", 0) or 0)
    return "", "", 0


def apply_zip_update_bytes(zip_bytes: bytes, base_dir: Path) -> Dict[str, Any]:
    """Safely validate and apply a release ZIP into `base_dir`.

    Never touches protected user directories (`data/`, `.venv/`, `.git/`, etc.)
    and rejects any archive containing path traversal entries (Zip-Slip).
    """
    base_resolved = base_dir.resolve()
    if len(zip_bytes) > MAX_ZIP_BYTES:
        raise ValueError("Update archive exceeds maximum safe size limit")

    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            raise ValueError(f"Corrupt file in update archive: {bad}")

        infos = [info for info in zf.infolist() if not info.is_dir()]
        if not infos:
            raise ValueError("Update archive is empty")

        # Detect common top-level wrapper folder (e.g. 'cross-stitch-studio/')
        first_parts = {Path(info.filename).parts[0] for info in infos if Path(info.filename).parts}
        strip_prefix = len(first_parts) == 1 and next(iter(first_parts)) in ("cross-stitch-studio",)

        planned: list[Tuple[zipfile.ZipInfo, Path, str]] = []
        rel_names: set[str] = set()

        for info in infos:
            raw_parts = Path(info.filename).parts
            if strip_prefix:
                raw_parts = raw_parts[1:]
            if not raw_parts:
                continue

            # Reject absolute paths or traversal attempts
            if any(part in ("..", "") or ":" in part for part in raw_parts):
                raise ValueError(f"Unsafe path in update archive: {info.filename}")

            top = raw_parts[0]
            if top in PROTECTED_TOP_DIRS:
                continue
            if raw_parts[-1].lower().endswith((".db", ".db-wal", ".db-shm")):
                continue

            rel_path = Path(*raw_parts)
            target = (base_resolved / rel_path).resolve()
            try:
                target.relative_to(base_resolved)
            except ValueError as exc:
                raise ValueError(f"Path escapes installation folder: {info.filename}") from exc

            rel_posix = rel_path.as_posix()
            rel_names.add(rel_posix)
            planned.append((info, target, rel_posix))

        # Sanity-check that the archive actually contains Cross-Stitch Studio
        if "server.py" not in rel_names or "app/version.py" not in rel_names:
            raise ValueError("Archive does not appear to be a valid Cross-Stitch Studio release")

        req_before = (
            (base_resolved / "requirements.txt").read_text(encoding="utf-8")
            if (base_resolved / "requirements.txt").is_file()
            else ""
        )

        # Write files safely (write to .tmp then atomic os.replace per file)
        updated_files = 0
        for info, target, rel_posix in planned:
            target.parent.mkdir(parents=True, exist_ok=True)
            data = zf.read(info)
            tmp_target = target.with_name(f".{target.name}.upd_tmp")
            tmp_target.write_bytes(data)
            # Preserve executable bit on Unix/macOS scripts
            unix_mode = (info.external_attr >> 16) & 0o777
            if unix_mode and os.name != "nt":
                try:
                    os.chmod(tmp_target, unix_mode)
                except OSError:
                    pass
            os.replace(tmp_target, target)
            updated_files += 1

        req_after = (
            (base_resolved / "requirements.txt").read_text(encoding="utf-8")
            if (base_resolved / "requirements.txt").is_file()
            else ""
        )
        deps_changed = req_before.strip() != req_after.strip()

        # Extract the newly installed version string from app/version.py
        ver_text = (base_resolved / "app" / "version.py").read_text(encoding="utf-8")
        m = re.search(r'__version__\s*=\s*["\']([^"\']+)["\']', ver_text)
        installed_version = m.group(1) if m else "unknown"

        return {
            "updated_files": updated_files,
            "installed_version": installed_version,
            "deps_changed": deps_changed,
        }


class UpdateManager:
    """Manages background update checks and one-click upgrade execution."""

    def __init__(
        self,
        base_dir: Path,
        current_version: str = __version__,
        api_url: str = LATEST_RELEASE_API,
        on_restart_requested: Optional[Callable[[], None]] = None,
    ) -> None:
        self.base_dir = Path(base_dir).resolve()
        self.current_version = current_version
        self.api_url = api_url
        self.on_restart_requested = on_restart_requested
        self._lock = threading.RLock()
        self._apply_lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None

        self._state: Dict[str, Any] = {
            "status": "idle",  # idle | checking | up_to_date | update_available | upgrading | restarting | error
            "current_version": current_version,
            "latest_version": current_version,
            "update_available": False,
            "release_name": "",
            "release_notes": "",
            "release_url": f"https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases",
            "download_url": "",
            "asset_name": "",
            "asset_size": 0,
            "published_at": "",
            "checked_at": "",
            "error": "",
            "is_git_repo": (self.base_dir / ".git").exists(),
        }

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            return dict(self._state)

    def start_background_checks(self, initial_delay: float = 2.0) -> None:
        """Start daemon thread that checks once shortly after boot, then periodically."""
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()

        def _loop() -> None:
            if self._stop_event.wait(initial_delay):
                return
            while not self._stop_event.is_set():
                try:
                    self.check_for_updates()
                except Exception:
                    pass
                if self._stop_event.wait(CHECK_INTERVAL_SECONDS):
                    break

        self._thread = threading.Thread(target=_loop, name="UpdateChecker", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()

    def check_for_updates(self, timeout: float = 8.0) -> Dict[str, Any]:
        """Query GitHub Releases API for the newest published version."""
        with self._lock:
            if self._state["status"] in ("upgrading", "restarting"):
                return dict(self._state)
            self._state["status"] = "checking"
            self._state["error"] = ""

        req = urllib.request.Request(
            self.api_url,
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": f"Cross-Stitch-Studio/{self.current_version}",
            },
            method="GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            msg = f"GitHub check failed (HTTP {exc.code})"
            if exc.code == 403:
                msg = "GitHub rate limit reached; try again in a few minutes"
            with self._lock:
                self._state["status"] = "error"
                self._state["error"] = msg
                self._state["checked_at"] = _utc_now()
                return dict(self._state)
        except Exception as exc:
            with self._lock:
                self._state["status"] = "error"
                self._state["error"] = f"Offline or could not reach GitHub ({exc})"
                self._state["checked_at"] = _utc_now()
                return dict(self._state)

        tag = str(data.get("tag_name", "")).strip()
        latest_clean = tag.lstrip("vV") or self.current_version
        asset_name, download_url, asset_size = _select_zip_asset(data)
        newer = is_newer_version(latest_clean, self.current_version) and bool(download_url)

        with self._lock:
            self._state.update(
                {
                    "status": "update_available" if newer else "up_to_date",
                    "latest_version": latest_clean,
                    "update_available": newer,
                    "release_name": str(data.get("name") or tag),
                    "release_notes": str(data.get("body") or ""),
                    "release_url": str(
                        data.get("html_url")
                        or f"https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases"
                    ),
                    "download_url": download_url,
                    "asset_name": asset_name,
                    "asset_size": asset_size,
                    "published_at": str(data.get("published_at") or ""),
                    "checked_at": _utc_now(),
                    "error": "",
                }
            )
            return dict(self._state)

    def apply_update(self, trigger_restart: bool = True) -> Dict[str, Any]:
        """Download the latest verified GitHub release ZIP and upgrade in place."""
        if not self._apply_lock.acquire(blocking=False):
            raise RuntimeError("An upgrade is already in progress")

        try:
            status = self.get_status()
            if not status.get("download_url") or not status.get("update_available"):
                status = self.check_for_updates()
            if not status.get("update_available") or not status.get("download_url"):
                raise ValueError("Already running the latest version")

            download_url = str(status["download_url"])
            if not download_url.startswith(ALLOWED_DOWNLOAD_PREFIX):
                raise ValueError("Refusing to download update from untrusted URL")

            with self._lock:
                self._state["status"] = "upgrading"
                self._state["error"] = ""

            req = urllib.request.Request(
                download_url,
                headers={"User-Agent": f"Cross-Stitch-Studio/{self.current_version}"},
                method="GET",
            )
            with urllib.request.urlopen(req, timeout=30.0) as resp:
                raw = resp.read(MAX_ZIP_BYTES + 1)
                if len(raw) > MAX_ZIP_BYTES:
                    raise ValueError("Downloaded archive exceeds maximum safe size")

            result = apply_zip_update_bytes(raw, self.base_dir)

            # If requirements.txt changed in a future release, install new packages cleanly
            if result.get("deps_changed"):
                try:
                    subprocess.run(
                        [sys.executable, "-m", "pip", "install", "-r", str(self.base_dir / "requirements.txt")],
                        cwd=str(self.base_dir),
                        check=False,
                        timeout=120,
                        capture_output=True,
                    )
                except Exception:
                    pass

            with self._lock:
                self._state["status"] = "restarting" if trigger_restart else "up_to_date"
                self._state["update_available"] = False
                self._state["error"] = ""

            if trigger_restart and self.on_restart_requested:
                # Delay restart slightly so this HTTP JSON response flushes cleanly to the browser/iPad
                threading.Timer(0.45, self.on_restart_requested).start()

            return {
                "ok": True,
                "status": "restarting" if trigger_restart else "updated",
                "from_version": self.current_version,
                "to_version": result["installed_version"],
                "updated_files": result["updated_files"],
            }
        except Exception as exc:
            with self._lock:
                self._state["status"] = "error"
                self._state["error"] = str(exc)
            raise
        finally:
            self._apply_lock.release()
