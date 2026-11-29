"""SSRF guard for outbound connections to user-configured hosts.

Group server profiles let users point the backend at an Olympus /
OlympusLite / SRS host. Without a check, a profile could aim it at the
deployment's own private network or the cloud metadata endpoint. When
deployed, refuse any host that resolves to a non-public address.

Local dev (no Railway env) allows private hosts so a DCS box on the LAN or
localhost still works. Override either way with ALLOW_PRIVATE_HOSTS=1/0.
"""
from __future__ import annotations

import ipaddress
import os
import socket

_RAILWAY_VARS = ("RAILWAY_ENVIRONMENT", "RAILWAY_ENVIRONMENT_NAME", "RAILWAY_PROJECT_ID")


def private_hosts_allowed() -> bool:
    v = os.environ.get("ALLOW_PRIVATE_HOSTS")
    if v is not None:
        return v.strip().lower() not in ("", "0", "false", "no")
    return not any(os.environ.get(k) for k in _RAILWAY_VARS)


def check_public_host(host: str) -> None:
    """Raise ValueError unless every address `host` resolves to is public."""
    if private_hosts_allowed():
        return
    host = (host or "").strip().strip("[]")
    if not host:
        raise ValueError("No host configured")
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as e:
        raise ValueError(f"Can't resolve {host}") from e
    for info in infos:
        ip = ipaddress.ip_address(str(info[4][0]).split("%")[0])
        if not ip.is_global:
            raise ValueError(f"{host} is not a public address")