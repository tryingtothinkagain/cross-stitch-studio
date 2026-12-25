"""Opt-in GitHub Release update checker and safe self-updater.

Privacy & Security Design:
- Background update checks are OFF by default: Cross-Stitch Studio makes ZERO
  outbound internet calls unless the user manually clicks "Check Now" or
  explicitly opts into automatic background checks.
- Downloads strictly from the official GitHub release URL over HTTPS.
- Verifies SHA-256 digest when provided by GitHub Releases API (or companion
  .sha256 file), checks ZIP integrity, blocks Zip-Slip path traversal, and
  never touches user data (`data/`), `.venv/`, or `.git/`.
- Never silently runs `pip install` against PyPI during an in-app upgrade.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import re
import threading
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
CHECK_INTERVAL_SECONDS = 6 * 60 * 60  # Re-check every 6 hours ONLY if opted in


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


def _select_zip_asset(release_data: Dict[str, Any]) -> Tuple[str, str, int, str]:
    """Pick the downloadable ZIP asset (name, url, size, expected_sha256)."""
    assets = release_data.get("assets") or []

    def _extract_digest(asset: Dict[str, Any]) -> str:
        raw = str(asset.get("digest") or "").strip().lower()
        if raw.startswith("sha256:") and len(raw) == 7 + 64:
            return raw[7:]
        return ""

    for asset in assets:
        name = str(asset.get("name", ""))
        url = str(asset.get("browser_download_url", ""))
        if name == RELEASE_ASSET_NAME and url.startswith(ALLOWED_DOWNLOAD_PREFIX):
            return name, url, int(asset.get("size", 0) or 0), _extract_digest(asset)
    for asset in assets:
        name = str(asset.get("name", ""))
        url = str(asset.get("browser_download_url", ""))
        if name.lower().endswith(".zip") and url.startswith(ALLOWED_DOWNLOAD_PREFIX):
            return name, url, int(asset.get("size", 0) or 0), _extract_digest(asset)
    return "", "", 0, ""


def apply_zip_update_bytes(
    zip_bytes: bytes,
    base_dir: Path,
    expected_sha256: str = "",
) -> Dict[str, Any]:
    """Safely validate and apply a release ZIP into `base_dir`.

    Never touches protected user directories (`data/`, `.venv/`, `.git/`, etc.),
    verifies SHA-256 if provided, and rejects Zip-Slip traversal entries.
    """
    base_resolved = base_dir.resolve()
    if len(zip_bytes) > MAX_ZIP_BYTES:
        raise ValueError("Update archive exceeds maximum safe size limit")

    actual_sha256 = hashlib.sha256(zip_bytes).hexdigest()
    if expected_sha256:
        clean_expected = expected_sha256.strip().lower().removeprefix("sha256:")
        if actual_sha256 != clean_expected:
            raise ValueError(
                f"SHA-256 integrity mismatch (expected {clean_expected[:12]}..., got {actual_sha256[:12]}...)"
            )

    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            raise ValueError(f"Corrupt file in update archive: {bad}")

        infos = [info for info in zf.infolist() if not info.is_dir()]
        if not infos:
            raise ValueError("Update archive is empty")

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

        if "server.py" not in rel_names or "app/version.py" not in rel_names:
            raise ValueError("Archive does not appear to be a valid Cross-Stitch Studio release")

        req_before = (
            (base_resolved / "requirements.txt").read_text(encoding="utf-8")
            if (base_resolved / "requirements.txt").is_file()
            else ""
        )

        updated_files = 0
        for info, target, rel_posix in planned:
            target.parent.mkdir(parents=True, exist_ok=True)
            data = zf.read(info)
            tmp_target = target.with_name(f".{target.name}.upd_tmp")
            tmp_target.write_bytes(data)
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

        ver_text = (base_resolved / "app" / "version.py").read_text(encoding="utf-8")
        m = re.search(r'__version__\s*=\s*["\']([^"\']+)["\']', ver_text)
        installed_version = m.group(1) if m else "unknown"

        return {
            "updated_files": updated_files,
            "installed_version": installed_version,
            "deps_changed": deps_changed,
            "sha256": actual_sha256,
            "sha256_verified": bool(expected_sha256),
        }


class UpdateManager:
    """Manages opt-in background update checks and one-click upgrade execution."""

    def __init__(
        self,
        base_dir: Path,
        current_version: str = __version__,
        api_url: str = LATEST_RELEASE_API,
        auto_check_enabled: bool = False,
        on_restart_requested: Optional[Callable[[], None]] = None,
        on_auto_check_changed: Optional[Callable[[bool], None]] = None,
    ) -> None:
        self.base_dir = Path(base_dir).resolve()
        self.current_version = current_version
        self.api_url = api_url
        self.on_restart_requested = on_restart_requested
        self.on_auto_check_changed = on_auto_check_changed
        self._lock = threading.RLock()
        self._apply_lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None

        self._state: Dict[str, Any] = {
            "status": "idle",  # idle | checking | up_to_date | update_available | upgrading | restarting | error
            "auto_check_enabled": bool(auto_check_enabled),
            "current_version": current_version,
            "latest_version": current_version,
            "update_available": False,
            "release_name": "",
            "release_notes": "",
            "release_url": f"https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases",
            "download_url": "",
            "asset_name": "",
            "asset_size": 0,
            "expected_sha256": "",
            "published_at": "",
            "checked_at": "",
            "error": "",
            "is_git_repo": (self.base_dir / ".git").exists(),
        }

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            return dict(self._state)

    def set_auto_check(self, enabled: bool) -> Dict[str, Any]:
        """Enable or disable opt-in background update checks."""
        enabled = bool(enabled)
        with self._lock:
            self._state["auto_check_enabled"] = enabled
        if self.on_auto_check_changed:
            self.on_auto_check_changed(enabled)
        if enabled:
            self.start_background_checks(initial_delay=0.5)
        else:
            self.stop()
        return self.get_status()

    def start_background_checks(self, initial_delay: float = 2.0) -> None:
        """Start daemon thread ONLY when user has opted into background checks."""
        with self._lock:
            if not self._state["auto_check_enabled"]:
                return
            if self._thread and self._thread.is_alive():
                return
            self._stop_event.clear()

            def _loop() -> None:
                if self._stop_event.wait(initial_delay):
                    return
                while not self._stop_event.is_set():
                    with self._lock:
                        still_enabled = bool(self._state["auto_check_enabled"])
                    if not still_enabled:
                        break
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
        asset_name, download_url, asset_size, expected_sha256 = _select_zip_asset(data)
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
                    "expected_sha256": expected_sha256,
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
            expected_sha256 = str(status.get("expected_sha256") or "")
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

            result = apply_zip_update_bytes(raw, self.base_dir, expected_sha256=expected_sha256)

            with self._lock:
                self._state["status"] = "restarting" if trigger_restart else "up_to_date"
                self._state["update_available"] = False
                self._state["error"] = ""

            if trigger_restart and self.on_restart_requested:
                threading.Timer(0.45, self.on_restart_requested).start()

            return {
                "ok": True,
                "status": "restarting" if trigger_restart else "updated",
                "from_version": self.current_version,
                "to_version": result["installed_version"],
                "updated_files": result["updated_files"],
                "sha256_verified": result["sha256_verified"],
                "deps_changed": result["deps_changed"],
            }
        except Exception as exc:
            with self._lock:
                self._state["status"] = "error"
                self._state["error"] = str(exc)
            raise
        finally:
            self._apply_lock.release()
