from functools import lru_cache
import ipaddress
import logging

from fastapi import Request
from slowapi import Limiter
from slowapi.util import get_remote_address

from app.core.config import get_settings

logger = logging.getLogger(__name__)


@lru_cache
def _trusted_networks(raw_ips: str) -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
    networks = []
    for item in raw_ips.split(","):
        token = item.strip()
        if not token:
            continue
        try:
            networks.append(ipaddress.ip_network(token, strict=False))
        except ValueError:
            logger.warning("Ignoring invalid trusted proxy entry", extra={"proxy_entry": token})
    return tuple(networks)


def _is_trusted_proxy(peer_ip: str, trusted_raw: str) -> bool:
    if not trusted_raw.strip():
        return False
    try:
        address = ipaddress.ip_address(peer_ip)
    except ValueError:
        return False
    return any(address in network for network in _trusted_networks(trusted_raw))


def _valid_ip(candidate: str) -> str | None:
    cleaned = candidate.strip()
    if not cleaned:
        return None
    try:
        return str(ipaddress.ip_address(cleaned))
    except ValueError:
        return None


def client_address(request: Request) -> str:
    """Resolve the client IP, honoring proxy headers only when explicitly trusted."""
    peer_ip = get_remote_address(request) or "127.0.0.1"
    settings = get_settings()
    if not settings.trust_proxy_headers:
        return peer_ip
    if not _is_trusted_proxy(peer_ip, settings.trusted_proxy_ips):
        return peer_ip

    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        candidates = [ip for part in forwarded.split(",") if (ip := _valid_ip(part))]
        if candidates:
            if settings.trusted_proxy_ips.strip():
                for candidate in reversed(candidates):
                    if not _is_trusted_proxy(candidate, settings.trusted_proxy_ips):
                        return candidate
            return peer_ip

    real_ip = _valid_ip(request.headers.get("x-real-ip", ""))
    return real_ip or peer_ip


def build_limiter() -> Limiter:
    settings = get_settings()
    storage_uri = settings.redis_url.strip() if settings.redis_url and settings.redis_url.strip() else "memory://"
    if storage_uri != "memory://":
        try:
            return Limiter(
                key_func=client_address,
                storage_uri=storage_uri,
                in_memory_fallback_enabled=True,
            )
        except Exception as exc:
            logger.warning("Redis rate-limit storage unavailable, falling back to memory: %s", exc)
    return Limiter(key_func=client_address, storage_uri="memory://")


limiter = build_limiter()


def api_rate_limit() -> str:
    return f"{get_settings().rate_limit_per_minute}/minute"
