"""Select Firecrawl credentials without mixing workspace and operator settings."""


def firecrawl_options(url: str | None, key: str | None, bundled_url: str) -> dict:
    if url and url.strip():
        return {"firecrawl_url": url.strip(), "firecrawl_key": key}
    return {"firecrawl_url": bundled_url, "firecrawl_key": None}
