import unittest

from app.endpoints import firecrawl_options


class EndpointTests(unittest.TestCase):
    def test_workspace_credentials_stay_with_override(self):
        url = "https://research.example.invalid"
        self.assertEqual(firecrawl_options(url, "fixture", "http://firecrawl:3002"),
                         {"firecrawl_url": url, "firecrawl_key": "fixture"})

    def test_bundled_and_disabled_endpoints_never_inherit_keys(self):
        for bundled in ("", "http://firecrawl:3002"):
            for override in (None, "", "  "):
                self.assertEqual(firecrawl_options(override, "fixture", bundled),
                                 {"firecrawl_url": bundled, "firecrawl_key": None})
