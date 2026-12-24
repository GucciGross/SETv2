"""Local desktop consent. Never infer permission or focus from stacking order."""
from __future__ import annotations

import os
import subprocess
import sys
import time
from collections.abc import Callable


class SelectionRequired(Exception):
    """The caller must stop and offer a fresh local selection."""


def confirm(window: dict, allow_input: bool) -> bool:
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        return False
    title = ascii(str(window.get("title") or window.get("app_name") or window.get("app") or "")[:120])
    wid = str(window["window_id"])
    mode = "share and allow input in" if allow_input else "share"
    print(f"\nSET wants to {mode} {title} (PID {window['pid']}).")
    print("Desktop content may be saved in SET and sent to your configured model.")
    print("Press Enter to decline or Ctrl+C to stop. After confirming, focus the chosen window within 8 seconds.")
    try:
        return input(f"Type window ID {wid!a} to confirm: ").strip() == wid
    except EOFError:
        return False


def window_size(win: dict) -> tuple[int, int]:
    bounds = win.get("bounds") or win
    return tuple(int(bounds.get(key) or 0) for key in ("width", "height"))


def _identity(win: dict) -> tuple:
    return (str(win.get("window_id")), win.get("pid"), win.get("app_name") or win.get("app"),
            win.get("title"), window_size(win))


def _focused(win: dict, windows: list[dict]) -> bool:
    if win.get("minimized") or win.get("is_on_screen") is False:
        return False
    for field in ("is_focused", "focused", "is_active", "active"):
        if field in win:
            return win[field] is True and sum(w.get(field) is True for w in windows) == 1
    # Older X11 drivers only list geometry. Never assume the topmost row is active.
    if sys.platform.startswith("linux") and os.getenv("DISPLAY") and not os.getenv("WAYLAND_DISPLAY"):
        try:
            result = subprocess.run(["xprop", "-root", "_NET_ACTIVE_WINDOW"], capture_output=True,
                                    check=True, text=True, timeout=1)
            return int(result.stdout.split()[-1], 0) == int(str(win["window_id"]), 0) > 0
        except (OSError, ValueError, IndexError, subprocess.SubprocessError):
            pass
    return False


def resolve(op: dict, windows: list[dict]) -> dict:
    wid, pid = op.get("window_id"), op.get("pid")
    app = str(op.get("app") or "").strip().casefold()
    if not (wid or pid or app):
        raise SelectionRequired("Select a window by its exact window_id before capture.")
    matches = [w for w in windows if (wid is None or str(w.get("window_id")) == str(wid))
               and (pid is None or w.get("pid") == pid)
               and (not app or any(app in str(w.get(k) or "").casefold() for k in ("app", "app_name", "title")))]
    if len(matches) != 1:
        reason = "Multiple matching windows" if matches else "Window missing or changed"
        raise SelectionRequired(f"{reason}. Ask the user to select an exact window_id.")
    win = matches[0]
    if not win.get("window_id") or not win.get("pid"):
        raise SelectionRequired("Window identity unavailable. Select a window with a verified process ID.")
    return win


class WindowGuard:
    """One in-memory grant for one requester and one exact foreground window."""
    def __init__(self, windows: Callable, choose: Callable = confirm, allow_input: bool = False):
        self.windows = windows
        self.choose = choose
        self.allow_input = allow_input
        self.stopped = False
        self.user = None
        self.active = lambda: False
        self.clear()

    def clear(self):
        self.target = None
        self.observed = False
        self.elements = {}

    def stop(self):
        self.stopped = True
        self.clear()

    def begin(self, user: str, active: Callable[[], bool]):
        if not user or user != self.user:
            self.clear()
        self.user = user
        self.active = active
        self.authorized()

    def authorized(self):
        valid = self.user and not self.stopped and self.active()
        if not valid or self.stopped:
            self.clear()
            raise SelectionRequired("Task ended or was revoked. Request a new demonstration.")

    def select(self, op: dict, *, acting=False) -> dict:
        self.authorized()
        win = resolve(op, self.windows())
        identity = _identity(win)
        if acting and (not self.allow_input or not self.observed or not op.get("window_id")
                       or self.target != identity):
            raise SelectionRequired("Input needs a confirmed capture and the same exact window_id.")
        if self.target != identity:
            changed = self.target and self.target[0] == identity[0]
            self.clear()
            if changed:
                raise SelectionRequired("Selected window changed. Confirm it again before sharing.")
            if not self.choose(win, self.allow_input):
                raise SelectionRequired("Select and confirm the requested window in the companion terminal.")
            self.target = identity
            deadline = time.monotonic() + 8
            while True:
                windows = self.windows()
                current = resolve(op, windows)
                if _identity(current) != identity or _focused(current, windows) or time.monotonic() >= deadline:
                    break
                time.sleep(0.2)
        self.check(win)
        return win

    def check(self, win: dict):
        # Check the live task first. The potentially slow network round trip must
        # never come between the last local focus check and the driver command.
        self.authorized()
        windows = self.windows()
        current = resolve({"window_id": win["window_id"]}, windows)
        if (self.stopped or self.target != _identity(current) or self.target != _identity(win)
                or not _focused(current, windows)):
            self.clear()
            raise SelectionRequired("Window changed or lost focus. Select and confirm it again.")

    def remember(self, elements: list[dict]):
        self.elements = {el["element_index"]: self.signature(el) for el in elements
                         if el.get("element_index") is not None and el.get("enabled", True)}
        self.observed = True

    @staticmethod
    def signature(el: dict):
        return (el.get("role"), el.get("label"), el.get("frame"))
