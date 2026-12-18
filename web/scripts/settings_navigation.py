"""Shared navigation for browser checks that start on the default Settings tab."""
from playwright.sync_api import expect


def open_ai_providers(page):
    sections = page.get_by_role('navigation', name='Settings sections')
    expect(sections).to_be_visible(timeout=60000)
    providers = page.get_by_role('region', name='AI Providers', exact=True)
    if not providers.is_visible():
        picker = sections.locator('button[aria-controls="settings-sections"]')
        if picker.is_visible():
            picker.click()
        sections.get_by_role('button', name='AI Providers', exact=True).click()
    expect(providers).to_be_visible()
