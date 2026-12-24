"""Run with uv run --frozen python -m unittest. No real desktop or server."""
import json
import unittest
from copy import deepcopy
from unittest.mock import patch

import companion
from window_guard import SelectionRequired, WindowGuard

WINDOW = {"window_id": "17", "pid": 1701, "app_name": "Catalog", "title": "Returns",
          "focused": True, "bounds": {"width": 780, "height": 540}}
CAPTURE = {"action": "capture", "window_id": "17"}
CLICK = {"action": "click", "window_id": "17", "element_index": 7}
INPUTS = {"click", "hotkey", "type_text", "set_value", "scroll"}


class FakeDesktop(unittest.TestCase):
    def setUp(self):
        self.windows = [deepcopy(WINDOW)]
        self.calls = []
        self.live = True
        self.confirm = True
        self.change_after = {}
        self.element = {"role": "button", "label": "Return", "element_index": 7, "element_token": "sample",
                        "frame": {"x": 5, "y": 10, "w": 40, "h": 30}}
        self.driver = patch.object(companion, "cua", self.fake)
        self.driver.start()
        self.addCleanup(self.driver.stop)
        self.guard = WindowGuard(companion._windows, lambda *_: self.confirm)
        self.guard.begin("requester", lambda: self.live)

    def fake(self, command, data):
        args = json.loads(data)
        if command == "list_windows":
            return {"windows": deepcopy(self.windows)}
        self.calls.append(command)
        if command in INPUTS or command in ("get_window_state", "zoom"):
            self.assertEqual(args["window_id"], "17")
        self.change_after.get(command, lambda: None)()
        if command == "get_window_state":
            self.assertFalse(args["include_screenshot"])
            return {"elements": [deepcopy(self.element)]}
        if command == "zoom":
            return {"screenshot_png_b64": "sample"}
        return {"effect": "delivered"}

    def act(self, op):
        return companion.cua_action(op, self.guard)

    def approve(self):
        self.guard.allow_input = True
        self.assertEqual(self.act(CAPTURE)["window_id"], "17")
        self.assertEqual(self.calls, ["get_window_state", "zoom"])
        self.calls.clear()

    def assertBlocked(self, op):
        self.assertIn("error", self.act(op))
        self.assertEqual(self.calls, [])

    def test_missing_ambiguous_mismatched_or_unconfirmed_target_never_read(self):
        self.windows.append(dict(WINDOW, window_id="18", focused=False))
        for target in ({}, {"app": "Other"}, {"app": "Catalog"}, {"pid": 1701}, {"window_id": "19"},
                       {"window_id": "17", "pid": 33}, {"window_id": "17", "app": "Other"}):
            self.assertBlocked({"action": "capture", **target})
        self.confirm = False
        self.assertBlocked(CAPTURE)
        self.confirm = True
        self.approve()
        self.windows.clear()
        self.assertBlocked(CAPTURE)
        self.assertBlocked(CLICK)

    def test_no_focus_evidence_no_read(self):
        self.windows[0].pop("focused")
        with patch.dict("os.environ", {"DISPLAY": ""}), patch("window_guard.time.monotonic", side_effect=[0, 9]):
            self.assertBlocked(CAPTURE)

    def test_default_observation_no_input_and_no_input_before_capture(self):
        self.assertIn("summary", self.act({"action": "capture", "app": "catalog"}))
        self.calls.clear()
        self.assertBlocked(CLICK)
        self.guard.allow_input = True
        self.assertBlocked(CLICK)
        self.approve()
        self.assertBlocked({"action": "key", "keys": "enter", "app": "Catalog"})

    def test_approved_window_and_scoped_input(self):
        for op, command in [(CLICK, "click"), ({"action": "type", "text": "book"}, "type_text"),
                            ({"action": "click", "x": 30, "y": 20}, "click"),
                            ({"action": "key", "keys": "enter"}, "hotkey"), ({"action": "scroll"}, "scroll"),
                            ({"action": "set_value", "element_index": 7, "value": "book"}, "set_value")]:
            self.approve()
            result = self.act({**op, "window_id": "17"})
            self.assertEqual(result["after"]["window_id"], "17")
            self.assertEqual(self.calls.count(command), 1)
            self.assertEqual(self.calls[-2:], ["get_window_state", "zoom"])
            self.calls.clear()

    def test_changed_target_and_requester_drop_input(self):
        for changes in [{"pid": 99}, {"title": "Private"}, {"focused": False}, {"minimized": True},
                        {"window_id": "28"}, {"bounds": {"width": 240, "height": 120}}]:
            self.windows = [deepcopy(WINDOW)]
            self.approve()
            self.windows[0].update(changes)
            self.assertBlocked(CLICK)
        self.windows = [deepcopy(WINDOW)]
        self.approve()
        self.guard.begin("someone else", lambda: True)
        self.assertBlocked(CLICK)

    def test_no_follow_up_after_focus_loss(self):
        self.approve()
        self.change_after["click"] = lambda: self.windows[0].update(focused=False)
        result = self.act(CLICK)
        self.assertNotIn("png_b64", result)
        self.assertEqual(self.calls, ["get_window_state", "click"])
        self.windows[0].update(focused=True)
        self.calls.clear()
        self.assertBlocked(CLICK)

    def test_lose_focus_between_tree_and_screenshot(self):
        self.change_after["get_window_state"] = lambda: self.windows[0].update(focused=False)
        self.assertIn("error", self.act(CAPTURE))
        self.assertEqual(self.calls, ["get_window_state"])

    def test_stale_or_changed_element_cannot_fall_back_to_global_input(self):
        for change in [{"element_token": None}, {"label": "Erase"}, {"enabled": False}]:
            self.element.update(label="Return", enabled=True, element_token="sample")
            self.approve()
            self.element.update(change)
            self.assertIn("error", self.act(CLICK))
            self.assertEqual(self.calls, ["get_window_state"])
            self.calls.clear()

    def test_stop_or_revoke_during_token_refresh(self):
        self.approve()
        self.change_after["get_window_state"] = lambda: setattr(self, "live", False)
        self.assertIn("error", self.act(CLICK))
        self.assertEqual(self.calls, ["get_window_state"])
        self.calls.clear()
        self.assertBlocked(CAPTURE)
        self.live = True
        self.change_after.clear()
        self.approve()
        self.change_after["get_window_state"] = self.guard.stop
        self.assertIn("error", self.act(CLICK))
        self.assertEqual(self.calls, ["get_window_state"])
        self.calls.clear()
        self.assertBlocked(CLICK)
        self.assertBlocked(CAPTURE)
        with self.assertRaises(SelectionRequired):
            self.guard.begin("requester", lambda: True)

    def test_missed_claim_or_invalid_coordinates(self):
        self.approve()
        self.assertBlocked({"action": "click", "x": 780, "y": 20, "window_id": "17"})
        self.approve()
        self.live = False
        self.assertBlocked({"action": "key", "keys": "enter", "window_id": "17"})

    def test_native_demo_cannot_pick_unrelated_new_window(self):
        with (patch.object(companion, "launch", return_value={"pid": 11}), patch("companion.time.sleep"),
              self.assertRaises(SelectionRequired)):
            companion.native_demo("Catalog", "window", None, self.guard)
        self.assertEqual(self.calls, [])
