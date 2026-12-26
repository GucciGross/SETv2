"""Exercise SET's actual Copilot popup/slots with a deterministic AG-UI agent.

Only the LLM/decision transport is a fixture. No user accounts or live data are used.
Run against Vite on loopback; production artifacts never import the fixture entry.
"""
import json
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

base = os.environ.get("SET_WEB_TEST_BASE", "http://127.0.0.1:5173")
if urlparse(base).hostname not in {"localhost", "127.0.0.1"}:
    raise RuntimeError("Copilot fixtures must run against a disposable loopback Vite server")
artifacts = Path(os.environ.get("COPILOT_BROWSER_ARTIFACTS", "/tmp/copilot-approvals"))
artifacts.mkdir(parents=True, exist_ok=True)

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    for name, viewport, outcome in [
        ("cards-mobile", {"width": 390, "height": 844}, "approve"),
        ("cards-desktop", {"width": 1440, "height": 1000}, "reject"),
        ("mobile-approve", {"width": 390, "height": 844}, "approve"),
        ("desktop-deny", {"width": 1440, "height": 1000}, "reject"),
        ("mobile-retry", {"width": 390, "height": 844}, "retry"),
        ("mobile-interrupted", {"width": 390, "height": 844}, "interrupted"),
        ("mobile-expire", {"width": 390, "height": 844}, "expired"),
        ("mobile-stop", {"width": 390, "height": 844}, "cancelled"),
        ("voice-mobile-approve", {"width": 390, "height": 844}, "approve"),
        ("voice-desktop-deny", {"width": 1440, "height": 1000}, "reject"),
        ("voice-mobile-stop", {"width": 390, "height": 844}, "cancelled"),
    ]:
        cards = name.startswith("cards-")
        previews = []
        preview_offline = name == "cards-desktop"
        reduced_motion = name.startswith("voice-")
        page = browser.new_page(viewport=viewport, reduced_motion="reduce" if reduced_motion else "no-preference")
        errors = []
        decisions = []
        waiting = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        def transport(route):
            request = route.request
            path = urlparse(request.url).path
            if cards and request.method == "GET" and path.endswith("/h5p/card-source"):
                assert urlparse(request.url).query == "kind=page&id=10000000-0000-4000-8000-000000000003"
                previews.append(request.url)
                if preview_offline:
                    route.fulfill(status=503, json={"error": "Source check offline"})
                else:
                    route.fulfill(json={
                        "origin": {"kind": "page", "id": "10000000-0000-4000-8000-000000000003", "title": "Checking in a return"},
                        "cards": [{"question": "Scan the _____ on the book.", "answer": "Scan the barcode on the book."},
                                  {"question": "Put holds in the _____ tray.", "answer": "Put holds in the blue tray."}],
                    })
            elif request.method == "POST" and path.endswith("/approve"):
                data = request.post_data_json
                assert data.get("callId") and data.get("decision") in {"approve", "reject"}, data
                decisions.append({"path": path, **data})
                if outcome == "retry" and len(decisions) == 1:
                    route.fulfill(status=503, json={"error": "Connection interrupted. Please retry this action."})
                else:
                    # Hold the receipt until the UI has been inspected, without relying on network timing.
                    waiting.append(route)
            elif path.endswith("/agent/receipts"):
                route.fulfill(json={"receipts": [{"callId": decisions[-1]["callId"], "runId": "previous",
                    "requestedAt": 1793977500000, "tool": "h5p_create_draft", "status": "approved",
                    "execution": "uncertain"}] if decisions else []})
            elif "/approvals/" in path and outcome == "interrupted":
                route.fulfill(json={"callId": decisions[-1]["callId"], "status": "approved", "execution": "uncertain"})
            elif "/approvals/" in path:
                # Retry scenario: first submission was not accepted. Keep the card pending.
                route.fulfill(json={"callId": path.rsplit("/", 1)[1], "status": "pending"})
            else:
                # Nonessential welcome/preferences reads have deterministic empty responses.
                route.fulfill(json={})

        page.route("**/api/**", transport)
        try:
            page.goto(base + "/scripts/fixtures/copilot-approvals.html", wait_until="domcontentloaded")
            toggle = page.locator("[data-slot='chat-toggle-button']")
            expect(toggle).to_be_visible(timeout=60000)
            toggle.click()
            popup = page.locator("[data-copilot-popup]")
            expect(popup).to_be_visible()
            if outcome == "expired":
                page.evaluate("window.approvalFixture.timeoutMs = 1500")
            prompt = popup.locator("textarea").last
            expect(prompt).to_be_visible()
            if cards:
                page.evaluate("window.approvalFixture.cards = true")
            prompt.fill("Make recall cards from Checking in a return" if cards else "Create an interactive H5P lesson")
            prompt.press("Enter")
            card = popup.locator("[data-set-approval]").last
            expect(card).to_be_visible(timeout=20000)
            expect(card).to_have_attribute("data-status", "pending")
            assert card.evaluate("el => !!el.closest('.set-chat-assistant')"), "Card is outside the chat message"
            if name.startswith('voice-'):
                popup.get_by_role('button', name='Talk to Copilot', exact=True).click()
                expect(popup.locator('[data-set-voice-orb]')).to_be_visible()
                expect(popup.locator('textarea')).to_have_count(0)
                expect(popup.get_by_role('region', name='Voice action approvals')).to_be_visible()
                expect(card).to_have_attribute('data-status', 'pending')
            assert page.locator("[data-set-approval]").count() == 1, "Duplicate/outside approval card"
            if cards:
                expect(card.get_by_text("Save recall cards as a draft for workspace authors", exact=True)).to_be_visible()
                if name == "cards-desktop":
                    retry_preview = card.get_by_role("button", name="Retry preview")
                    expect(retry_preview).to_be_visible()
                    preview_offline = False
                    retry_preview.click()
                expect(card.get_by_text("Page · Checking in a return", exact=True)).to_be_visible()
                card.get_by_text("Preview 2 cards", exact=True).press("Enter")
                expect(card.get_by_role("list", name="Proposed recall cards")).to_contain_text("Scan the barcode on the book.")
                assert previews and not decisions
            else:
                expect(card.get_by_text("Create an H5P draft", exact=True)).to_be_visible()
            buttons = {label: card.get_by_role("button", name=label, exact=True) for label in ["Approve", "Deny"]}
            widths = {}
            for label, button in buttons.items():
                box = button.bounding_box()
                assert box and box["height"] >= 44, "Touch target is smaller than 44px"
                widths[label] = box["width"]
            page.evaluate("window.approvalFixture.repeat()")
            expect(page.locator("[data-set-approval]")).to_have_count(1)
            bounds = card.bounding_box()
            assert bounds and bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= viewport["width"] + 1, "Approval overflows viewport"
            page.screenshot(path=str(artifacts / f"{name}-pending.png"), full_page=True)

            if outcome == "expired":
                expect(card).to_have_attribute("data-status", "expired", timeout=10000)
                expect(card.get_by_text("Expired without a decision.", exact=False)).to_be_visible()
                expect(card.get_by_role("button", name="Approve", exact=True)).to_have_count(0)
                page.evaluate("window.approvalFixture.finish('expired')")
                assert not decisions, "An expired card submitted a decision"
            elif outcome == "cancelled":
                # Cancel via the real Copilot input's stop button, not by resolving the fixture.
                stop = popup.get_by_role('button', name='Stop Copilot work', exact=True) if name.startswith('voice-') else popup.locator("[data-testid='copilot-send-button']").first
                expect(stop).to_be_visible()
                stop.click()
                if name.startswith('voice-'):
                    expect(popup.get_by_role('region', name='Voice action approvals')).to_have_count(0)
                    popup.get_by_role('button', name='Type to Copilot', exact=True).click()
                expect(card).to_have_attribute("data-status", "cancelled", timeout=10000)
                assert not decisions, "Stop must not imply a human approval/rejection"
            else:
                if outcome == "approve" and not name.startswith("voice-"):
                    # Closing the panel must not render approvals behind it or discard them.
                    # On mobile the popup is fullscreen and covers the FAB; close via the popup's own control.
                    popup.get_by_role("button", name="Close", exact=True).click()
                    expect(page.locator("[data-set-approval]:visible")).to_have_count(0)
                    page.locator("[data-slot='chat-toggle-button']").click()
                    expect(card).to_have_attribute("data-status", "pending")
                choice = "Deny" if outcome == "reject" else "Approve"
                # A double tap before React re-renders must still submit only one decision.
                buttons[choice].evaluate("el => { el.click(); el.click(); }")
                if outcome == "retry":
                    expect(card.get_by_role("alert")).to_contain_text("Connection interrupted")
                    expect(card).to_have_attribute("data-status", "pending")
                    for button in buttons.values():
                        expect(button).to_be_enabled()
                        expect(button).to_have_attribute("aria-busy", "false")
                    buttons[choice].click()
                expect(card).to_have_attribute("data-status", "pending")
                expect(card.get_by_role("status")).to_have_text("Sending denial…" if choice == "Deny" else "Sending approval…")
                expect(card.get_by_role("alert")).to_have_count(0)
                for label, button in buttons.items():
                    expect(button).to_be_disabled()
                    expect(button).to_have_attribute("aria-busy", "true" if label == choice else "false")
                    assert button.bounding_box()["width"] == widths[label], "Button resized while sending"
                    animation = "spin" if label == choice and not reduced_motion else "none"
                    expect(button.locator("svg")).to_have_css("animation-name", animation)
                page.screenshot(path=str(artifacts / f"{name}-sending.png"), full_page=True)
                assert len(waiting) == 1 and decisions[-1]["decision"] == ("reject" if choice == "Deny" else "approve"), decisions
                status = "rejected" if outcome == "reject" else "approved"
                if outcome == "interrupted":
                    waiting.pop().fulfill(status=503, json={"error": "Lost acknowledgement"})
                    expect(card.get_by_text("Copilot lost confirmation", exact=False)).to_be_visible()
                    expect(popup.get_by_text("Working...", exact=True)).to_have_count(0)
                    expect(card.get_by_role("button", name="Approve", exact=True)).to_have_count(0)
                    page.screenshot(path=str(artifacts / "interrupted-action.png"), full_page=True)
                    page.reload(wait_until="domcontentloaded")
                    toggle.click()
                    popup.get_by_role("button", name="Recent actions").click()
                    receipts = popup.get_by_role("region", name="Recent Copilot actions")
                    expect(receipts).to_contain_text("Copilot lost confirmation")
                    expect(receipts.get_by_role("button")).to_have_count(0)
                    receipts.scroll_into_view_if_needed()
                    assert len(decisions) == 1 and not errors
                    page.screenshot(path=str(artifacts / "action-receipts.png"), full_page=True)
                    print("PASS", name, "lost POST response, reload and read-only receipt")
                    continue
                waiting.pop().fulfill(json={"ok": True, "callId": decisions[-1]["callId"], "status": status})
                if name.startswith('voice-'):
                    expect(popup.get_by_role('region', name='Voice action approvals')).to_have_count(0)
                    expect(popup.locator('[data-set-voice-orb]')).to_be_visible()
                    popup.get_by_role('button', name='Type to Copilot', exact=True).click()
                expect(card).to_have_attribute("data-status", status)
                assert len(decisions) == (2 if outcome == "retry" else 1), decisions
                if outcome == "retry":
                    assert decisions[0] == decisions[1], "A retry targeted a different tool call"
                # Receipt is not execution success: the actual tool result arrives separately.
                expect(popup.get_by_role("button", name="Open in H5P Studio")).to_have_count(0)
                page.evaluate("status => window.approvalFixture.finish(status)", status)
                if status == "approved":
                    expect(popup.get_by_role("button", name="Open in H5P Studio")).to_be_visible()
                    if cards:
                        expect(popup.get_by_text("Visible to workspace editors.", exact=True)).to_be_visible()
                        expect(popup.get_by_text("Checking in a return · Recall cards", exact=True)).to_be_visible()
                    else:
                        expect(popup.get_by_text("Empty draft. Add content in Studio.", exact=True)).to_be_visible()
                else:
                    expect(card.get_by_text("Rejected. This action was not run.", exact=True)).to_be_visible()
                    expect(popup.get_by_role("button", name="Open in H5P Studio")).to_have_count(0)
            assert not errors, "Browser errors: " + "; ".join(errors)
            page.screenshot(path=str(artifacts / f"{name}-settled.png"), full_page=True)
            print("PASS", name, "inline chat, exact decision, truthful result and accessible touch controls")
        except Exception:
            page.screenshot(path=str(artifacts / f"{name}-failure.png"), full_page=True)
            (artifacts / f"{name}-errors.json").write_text(json.dumps(errors, indent=2))
            # Fixture content only: useful DOM diagnostics without session tokens or personal data.
            (artifacts / f"{name}-page.html").write_text(page.content())
            raise
        finally:
            page.close()
    browser.close()
