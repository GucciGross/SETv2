"""Bounded, single-host discovery for operator-approved HTTPS documentation sites."""
from __future__ import annotations

from ipaddress import ip_address
import re
import socket
from urllib.parse import urljoin, urlsplit


def public_host(host):
    try:
        addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
        return bool(addresses) and all(ip_address(entry[4][0]).is_global for entry in addresses)
    except (OSError, ValueError, UnicodeError):
        return False


def canonical(url, hosts):
    if len(url) > 2048 or any(ord(c) <= 32 or c == "\\" for c in url):
        return None
    try:
        parsed = urlsplit(url)
        host = parsed.hostname
        if not host or host not in hosts or parsed.scheme != "https" or parsed.netloc.lower() != host:
            return None
        if parsed.query or not re.fullmatch(r"[a-z0-9.-]+", host):
            return None
        return "https://" + host + (parsed.path or "/")
    except ValueError:
        return None


def crawl(seed, hosts, remaining, fetch, allowed, stop, blocked=lambda _: None):
    start = canonical(seed, hosts)
    if not start:
        blocked(seed)
        return
    host = urlsplit(start).hostname
    queue = [start]
    for index in range(min(5, remaining)):
        if index >= len(queue) or stop():
            return
        url = queue[index]
        if not public_host(host) or not allowed(url):
            blocked(url)
            continue
        if stop():
            return
        result = fetch(url)
        if not result:
            blocked(url)
            continue
        title, markdown, links = result
        yield url, title, markdown
        if index == 0:
            for link in links[:250]:
                if not isinstance(link, str):
                    continue
                try:
                    candidate = canonical(urljoin(start, link), {host})
                except ValueError:
                    continue
                if candidate and candidate not in queue:
                    queue.append(candidate)
                if len(queue) >= 5:
                    break
