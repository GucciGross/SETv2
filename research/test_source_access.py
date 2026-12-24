import unittest
from unittest.mock import patch
from app.weblayer import WebLayer
from app.crawl import crawl


class SourceAccess(unittest.TestCase):
    @patch("app.weblayer.public_host", return_value=True)
    def test_no_request_before_robots_consent_or_fallback_after_refusal(self, _):
        web = WebLayer(firecrawl_url="https://extractor.invalid")
        with patch.object(web, "_robots_allows", return_value=False) as rules, \
             patch.object(web, "crawl_page", return_value=None) as scrape, \
             patch.object(web, "_http_get") as direct:
            self.assertIsNone(web.fetch_markdown("https://example.invalid/manual"))
            scrape.assert_not_called()
            rules.return_value = True
            self.assertIsNone(web.fetch_markdown("https://example.invalid/manual"))
            scrape.assert_called_once()
            direct.assert_not_called()

    @patch("app.crawl.public_host", return_value=True)
    def test_log_gaps_and_stop_before_fetch(self, _):
        blocked = []
        results = list(crawl("https://site.invalid", {"site.invalid"}, 5, self.fail,
                             lambda _: False, lambda: False, blocked.append))
        self.assertEqual(blocked, ["https://site.invalid/"])
        self.assertEqual(results, [])

    @patch("app.weblayer.public_host", return_value=False)
    def test_bad_destinations_do_not_fetch(self, _):
        web = WebLayer()
        with patch.object(web, "_robots_allows", side_effect=self.fail):
            for url in ["file:///file", "http://localhost/", "https://user@docs.invalid/", "https://[bad"]:
                self.assertIsNone(web.fetch_markdown(url))
