"""Local network discovery utilities for Cross-Stitch Studio."""

from __future__ import annotations

import socket
from typing import Dict, List


def _is_virtual_like_ip(ip: str) -> bool:
    """Heuristic for common VMware / VirtualBox / WSL host-only adapters."""
    return (
        ip.startswith("169.254.")
        or ip.startswith("127.")
        or ip.startswith("192.168.56.")  # VirtualBox
    )


def get_primary_lan_ip() -> str:
    """Discover the primary LAN IPv4 address used for outbound routing."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            # Does not actually transmit packets; asks OS routing table for egress IP
            s.connect(("192.0.2.1", 80))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
    except OSError:
        pass
    return "127.0.0.1"


def get_all_lan_ips() -> List[str]:
    """Return all detected non-loopback IPv4 addresses, primary first."""
    primary = get_primary_lan_ip()
    ips: List[str] = []
    if primary and not primary.startswith("127."):
        ips.append(primary)

    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = str(info[4][0])
            if ip not in ips and not _is_virtual_like_ip(ip):
                ips.append(ip)
    except OSError:
        pass
    return ips


def get_network_info(port: int) -> Dict[str, object]:
    """Return structured local & LAN connection URLs for the UI and banner."""
    hostname = socket.gethostname()
    primary_ip = get_primary_lan_ip()
    all_ips = get_all_lan_ips()

    lan_urls = [f"http://{ip}:{port}" for ip in all_ips]
    primary_url = lan_urls[0] if lan_urls else f"http://localhost:{port}"
    return {
        "hostname": hostname,
        "port": port,
        "primary_ip": primary_ip,
        "primary_url": primary_url,
        "local_url": f"http://localhost:{port}",
        "hostname_url": f"http://{hostname}:{port}",
        "mdns_url": f"http://{hostname}.local:{port}",
        "lan_urls": lan_urls,
    }
