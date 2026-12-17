import unittest
from unittest.mock import patch

from app.crawl import canonical, crawl


class CrawlTests(unittest.TestCase):
    def test_only_approved_origins(self):
        for url in ("http://docs.test/", "https://evil.test/", "https://user@docs.test",
                    "https://docs.test:8080/", "https://docs.test/?key=test", "https://docs.test\\@evil.test"):
            self.assertIsNone(canonical(url, {"docs.test"}))

    @patch("app.crawl.public_host", return_value=True)
    def test_deduplication_robots_budget_and_depth(self, _):
        def fetch(url):
            links = ["/a", "/a#x", "/b", "//other.test/", "/c", "/d", "/e"] if url.endswith("/") else ["/nested"]
            return "Title", "Body", links
        def run(limit):
            return [r[0] for r in crawl("https://docs.test", {"docs.test"}, limit, fetch,
                                         lambda u: not u.endswith("/b"), lambda: False)]
        self.assertEqual(run(2), ["https://docs.test/", "https://docs.test/a"])
        self.assertEqual(run(100), ["https://docs.test/", "https://docs.test/a", "https://docs.test/c", "https://docs.test/d"])

    @patch("app.crawl.public_host", return_value=False)
    def test_private_address_or_cancelled_never_fetches(self, _):
        for stopped in (True, False):
            self.assertEqual(list(crawl("https://docs.test", {"docs.test"}, 5, self.fail, self.fail, lambda: stopped)), [])
