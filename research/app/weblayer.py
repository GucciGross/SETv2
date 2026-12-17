"""Self-hosted web-access layer for SET deep research.

Everything runs inside the compose stack — no cloud keys required:
  - search: SearXNG (in-stack, JSON API)
  - fetch: static HTTP first; JS-heavy pages rendered by the Playwright
    service (Firecrawl's prebuilt image); optional Firecrawl-compatible
    endpoint overrides everything when configured (self-hosted or cloud)

Principles (PLAN.md): no detection evasion, robots.txt respected on every
path we fetch directly, per-domain rate limits, hard page budget. When a
site declines, we record it and move on — never fight it.
"""
from __future__ import annotations

import time
import urllib.robotparser as robotparser
from dataclasses import dataclass, field
from urllib.parse import urlparse

import httpx
import trafilatura

from .cdp import ChromeTab

USER_AGENT = "SET-Research/1.0 (self-hosted knowledge assistant; +https://github.com/GucciGross/SETv2)"
MIN_DOMAIN_INTERVAL_S = 2.0
FETCH_TIMEOUT_S = 25.0
RENDER_TIMEOUT_S = 45.0
MAX_BYTES = 2_000_000
MIN_EXTRACT_CHARS = 300  # below this, try the JS renderer


@dataclass
class WebLayer:
    searxng_url: str = ""               # http://searxng:8080 (in-stack)
    chrome_url: str = ""                # http://chrome:9222 — real Chrome over raw CDP (in-stack)
    playwright_url: str = ""            # optional fallback renderer; not shipped by default
    firecrawl_url: str = ""             # optional Firecrawl-compatible endpoint (self-host or cloud)
    firecrawl_key: str | None = None
    # vision transcription (OpenAI-compatible): reads JS/SPA pages as images
    # when every text extractor fails — perfect job for a vision-tuned model
    vision_config: dict | None = None   # {base_url, api_key, model}
    _tab: object = None
    _last_hit: dict = field(default_factory=dict)
    _robots_cache: dict = field(default_factory=dict)
    _blocked: set = field(default_factory=set)   # URLs that already failed; don't re-fetch
    _domain_fails: dict = field(default_factory=dict)  # domain -> failure count
    _domain_blocked: set = field(default_factory=set)  # domains given up on (challenges etc.)

    # ---- primitives -----------------------------------------------------
    def _throttle(self, url: str) -> None:
        domain = urlparse(url).netloc
        last = self._last_hit.get(domain, 0.0)
        wait = MIN_DOMAIN_INTERVAL_S - (time.monotonic() - last)
        if wait > 0:
            time.sleep(wait)
        self._last_hit[domain] = time.monotonic()

    def _robots_allows(self, url: str) -> bool:
        """Direct-fetch paths only (a configured Firecrawl governs itself)."""
        parsed = urlparse(url)
        base = f"{parsed.scheme}://{parsed.netloc}"
        rp = self._robots_cache.get(base)
        if rp is None:
            rp = robotparser.RobotFileParser()
            try:
                with httpx.Client(timeout=8, follow_redirects=True, headers={"user-agent": USER_AGENT}) as c:
                    r = c.get(f"{base}/robots.txt")
                rp.parse(r.text.splitlines() if r.status_code == 200 else [])
            except Exception:
                rp.parse([])  # unreachable robots → allow
            self._robots_cache[base] = rp
        return rp.can_fetch(USER_AGENT, url)

    # ---- search ----------------------------------------------------------
    @property
    def has_search(self) -> bool:
        return bool(self.searxng_url or self.firecrawl_url)

    def search(self, query: str, limit: int = 8) -> list[dict]:
        """[{url, title, snippet}] — SearXNG (self-hosted) with Firecrawl fallback."""
        results = self._searxng_search(query, limit) if self.searxng_url else []
        if not results and self.firecrawl_url:
            results = self._firecrawl_search(query, limit)
        return results

    def _searxng_search(self, query: str, limit: int) -> list[dict]:
        try:
            r = httpx.get(
                f"{self.searxng_url.rstrip('/')}/search",
                params={"q": query, "format": "json"},
                headers={"user-agent": USER_AGENT},
                timeout=FETCH_TIMEOUT_S,
            )
            r.raise_for_status()
            out = []
            for hit in r.json().get("results", [])[:limit]:
                url = hit.get("url")
                if not url or not url.startswith("http"):
                    continue
                out.append({
                    "url": url,
                    "title": hit.get("title") or url,
                    "snippet": (hit.get("content") or "")[:220],
                })
            return out
        except Exception:
            return []

    def _firecrawl_search(self, query: str, limit: int) -> list[dict]:
        if not self.firecrawl_url:
            return []
        try:
            r = httpx.post(
                f"{self.firecrawl_url.rstrip('/')}/v1/search",
                headers={"Authorization": f"Bearer {self.firecrawl_key or 'self-hosted'}"},
                json={"query": query, "limit": limit, "scrapeOptions": {"formats": []}},
                timeout=FETCH_TIMEOUT_S,
            )
            r.raise_for_status()
            out = []
            for hit in r.json().get("data", []):
                url = hit.get("url") or hit.get("link")
                if url:
                    out.append({"url": url, "title": hit.get("title") or url, "snippet": hit.get("description") or ""})
            return out
        except Exception:
            return []

    # ---- fetch -----------------------------------------------------------
    last_images: list = None  # images from the most recent fetch

    def fetch_markdown(self, url: str) -> tuple[str, str] | None:
        """(title, markdown) or None when blocked/unreachable. Images found on
        the page are exposed via self.last_images for the flow to collect."""
        self.last_images = []
        if url in self._blocked or self._domain_of(url) in self._domain_blocked:
            return None
        self._throttle(url)
        if self.firecrawl_url:
            got = self._firecrawl_scrape(url)
            if got is not None:
                return got
        html, _, _ = self._http_get(url)
        if html:
            self.last_images = self._page_images(html, url)
        return self._direct_fetch(url)

    def crawl_page(self, url: str):
        """Use only the configured extractor, with no direct fallback on refusal."""
        self._throttle(url)
        try:
            with httpx.stream(
                "POST", f"{self.firecrawl_url.rstrip('/')}/v1/scrape",
                headers={"Authorization": f"Bearer {self.firecrawl_key or 'self-hosted'}"},
                json={"url": url, "formats": ["markdown", "links"], "onlyMainContent": True},
                timeout=45,
            ) as response:
                response.raise_for_status()
                raw = bytearray()
                for chunk in response.iter_bytes():
                    if len(raw) + len(chunk) > MAX_BYTES:
                        return None
                    raw.extend(chunk)
            import json
            data = json.loads(raw)["data"]
            metadata = data.get("metadata") or {}
            if metadata.get("url", url) != url or metadata.get("statusCode", 200) != 200:
                return None
            if isinstance(data.get("markdown"), str) and data["markdown"].strip():
                links = data.get("links")
                return str(metadata.get("title") or url), data["markdown"][:60000], links if isinstance(links, list) else []
        except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError):
            return None

    def _firecrawl_scrape(self, url: str) -> tuple[str, str] | None:
        try:
            r = httpx.post(
                f"{self.firecrawl_url.rstrip('/')}/v1/scrape",
                headers={"Authorization": f"Bearer {self.firecrawl_key or 'self-hosted'}"},
                json={"url": url, "formats": ["markdown"], "onlyMainContent": True},
                timeout=90,
            )
            if r.status_code in (402, 403, 429):
                return None  # quota/blocked — fall through to direct fetch
            r.raise_for_status()
            data = r.json().get("data", {})
            md = data.get("markdown")
            if md:
                return (data.get("metadata", {}).get("title") or url, md)
            return None
        except Exception:
            return None

    def _direct_fetch(self, url: str) -> tuple[str, str] | None:
        if not self._robots_allows(url):
            self._blocked.add(url)
            return None
        html, final_url, ctype = self._http_get(url)
        if html is None:
            return None
        extracted = self._extract(html, final_url)
        if extracted and len(extracted[1]) >= MIN_EXTRACT_CHARS:
            return extracted
        # JS-shell suspicion (or non-HTML): render if we can, once
        if ctype.startswith("text/html") or html.startswith("<"):
            for renderer in (self._render_cdp, self._render_playwright):
                rendered = renderer(url)
                if rendered:
                    got = self._extract(rendered, url)
                    if got and len(got[1]) >= MIN_EXTRACT_CHARS:
                        return got
                    # trafilatura can't parse some SPA/web-component DOMs;
                    # fall back to crude text so the researcher gets content
                    crude = self._html_to_text(rendered)
                    if len(crude) >= MIN_EXTRACT_CHARS:
                        return (url, crude)
            # last resort: let the vision model read the rendered page
            if self.vision_config:
                seen = self._vision_read(url)
                if seen and len(seen) >= MIN_EXTRACT_CHARS:
                    return (url, seen)
        got = extracted if extracted and extracted[1].strip() else None
        if got is None:
            self._register_failure(url)  # challenge pages, dead links — move on
        else:
            self._domain_fails.pop(self._domain_of(url), None)
        return got

    @staticmethod
    def _domain_of(url: str) -> str:
        return urlparse(url).netloc.lower()

    def _register_failure(self, url: str) -> None:
        """Block the URL immediately; after 3 failures, give up on the domain
        for the rest of the run (anti-bot walls etc. — we never fight them)."""
        self._blocked.add(url)
        domain = self._domain_of(url)
        self._domain_fails[domain] = self._domain_fails.get(domain, 0) + 1
        if self._domain_fails[domain] >= 3:
            self._domain_blocked.add(domain)

    def _vision_read(self, url: str) -> str | None:
        """Render the page, screenshot it, have the vision model transcribe it."""
        if not self.chrome_url:
            return None
        try:
            if self._tab is None:
                self._tab = ChromeTab(self.chrome_url)
            if self._tab.render(url) is None:
                return None
            shot = self._tab.screenshot()
            if not shot:
                return None
            cfg = self.vision_config
            r = httpx.post(
                f"{cfg['base_url'].rstrip('/')}/chat/completions",
                headers={"authorization": f"Bearer {cfg.get('api_key') or 'unset'}"},
                timeout=90,
                json={
                    "model": cfg["model"],
                    "max_tokens": 3000,
                    "messages": [{
                        "role": "user",
                        "content": [
                            {"type": "text", "text":
                                "Transcribe the readable content of this web page screenshot into "
                                "concise markdown (headings, facts, data). Ignore navigation and ads. "
                                "If it is an error/empty page, reply exactly: EMPTY."},
                            {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{shot}"}},
                        ],
                    }],
                },
            )
            if r.status_code != 200:
                return None
            text = r.json()["choices"][0]["message"]["content"]
            return None if (not text or text.strip().upper().startswith("EMPTY")) else text
        except Exception:
            return None

    @staticmethod
    def _html_to_text(html: str) -> str:
        """Dependency-free HTML → readable text (last-resort extractor)."""
        import re

        text = re.sub(r"(?is)<(script|style|noscript|svg|nav|footer|header|aside)[^>]*>.*?</\1>", " ", html)
        text = re.sub(r"(?is)<br\s*/?>", "\n", text)
        text = re.sub(r"(?is)</(p|div|h[1-6]|li|tr|section)>", "\n", text)
        text = re.sub(r"(?is)<h([1-6])[^>]*>", lambda m: "\n" + "#" * int(m.group(1)) + " ", text)
        text = re.sub(r"(?is)<li[^>]*>", "- ", text)
        text = re.sub(r"(?is)<[^>]+>", "", text)
        text = (
            text.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<")
            .replace("&gt;", ">").replace("&quot;", '"').replace("&#39;", "'")
            .replace("&mdash;", "—").replace("&ndash;", "–")
        )
        text = re.sub(r"[ \t]+", " ", text)
        text = re.sub(r"\n{3,}", "\n\n", text)
        return text.strip()

    def _render_cdp(self, url: str) -> str | None:
        """Primary: the in-stack real Chrome over raw CDP (browser-harness pattern)."""
        if not self.chrome_url:
            return None
        try:
            if self._tab is None:
                self._tab = ChromeTab(self.chrome_url)
            return self._tab.render(url)
        except Exception:
            self._tab = None
            return None

    def shutdown(self) -> None:
        if self._tab is not None:
            try:
                self._tab.close()
            except Exception:
                pass
            self._tab = None

    @staticmethod
    def _page_images(html: str, page_url: str) -> list[dict]:
        """og:image + first content <img>s, absolutized against the page URL."""
        import re
        from urllib.parse import urljoin

        out: list[str] = []
        og = re.search(r'(?is)<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)', html) or re.search(
            r'(?is)<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:image["\']', html)
        if og:
            out.append(og.group(1))
        for m in re.finditer(r'(?is)<img[^>]+src=["\']([^"\']+)["\']', html):
            src = m.group(1)
            if any(src.lower().endswith(e) for e in (".png", ".jpg", ".jpeg", ".webp")) and "logo" not in src.lower() and "icon" not in src.lower():
                out.append(src)
            if len(out) >= 3:
                break
        urls = [urljoin(page_url, u) for u in out]
        return [{"url": u} for u in urls if u.startswith("http")]

    def _http_get(self, url: str) -> tuple[str | None, str, str]:
        try:
            with httpx.Client(
                timeout=FETCH_TIMEOUT_S, follow_redirects=True, headers={"user-agent": USER_AGENT}
            ) as c:
                r = c.get(url)
            if r.status_code != 200 or len(r.content) > MAX_BYTES:
                return None, url, ""
            ctype = r.headers.get("content-type", "")
            if ctype.startswith("text/html") or not ctype:
                return r.text, str(r.url), ctype
            if ctype.startswith("text/") or "json" in ctype or "xml" in ctype:
                return f"<pre>{r.text[:MAX_BYTES]}</pre>", str(r.url), ctype
            return None, url, ctype
        except Exception:
            return None, url, ""

    def _render_playwright(self, url: str) -> str | None:
        """Optional fallback renderer (PLAYWRIGHT_URL); not shipped in the stack."""
        if not self.playwright_url:
            return None
        try:
            r = httpx.post(
                f"{self.playwright_url.rstrip('/')}/scrape",
                json={"url": url, "timeout": RENDER_TIMEOUT_S * 1000},
                timeout=RENDER_TIMEOUT_S + 15,
            )
            r.raise_for_status()
            return r.json().get("content")
        except Exception:
            return None

    @staticmethod
    def _extract(html: str, url: str) -> tuple[str, str] | None:
        try:
            md = trafilatura.extract(
                html, output_format="markdown", include_links=True, include_tables=True, url=url
            )
            if not md:
                return None
            meta = trafilatura.extract_metadata(html) or {}
            title = (meta.as_dict().get("title") if hasattr(meta, "as_dict") else None) or url
            return (title, md)
        except Exception:
            return None
