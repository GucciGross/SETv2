"""SET teaching companion — the Phase 2 local agent (PLAN.md).

Runs on the USER'S OWN machine. Pairs with their SET instance via a revocable
token, then claims teach tasks and demonstrates IN THEIR REAL BROWSER:
opens a tab, navigates, highlights an element, shows a caption.

Phase 3 added native desktop demos (cua-driver): launch an app, point the
animated agent cursor at an element, caption it. Still visible-actions-only.

Phase 4 added agent computer use: the SET agent's screen_capture / screen_act
tools queue kind='cua' tasks executed here against cua-driver — annotated
captures (numbered element index + screenshot) and, when the companion runs
with SET_ALLOW_INPUT=1, click/type/key/scroll actions (each followed by a
fresh capture). Input is opt-in per machine; without the flag the companion
remains observe-only.

Principles (PLAN.md): visible foreground action only — no headless browsing,
no background operation. The user can quit any time (Ctrl-C) and revoke the
token in SET settings.

Setup (one time):
  1. SET → Settings → Companion → create a pairing token
  2. Enable remote debugging in Chrome/Brave/Edge:
     chrome://inspect/#devices → "Open dedicated DevTools for Node"? No —
     simplest: relaunch the browser with
       chrome --remote-debugging-port=9222
     (Brave: brave --remote-debugging-port=9222)
  3. Run:
       export SET_URL=http://your-set-host:8080
       export COMPANION_TOKEN=<token from step 1>
       uv run companion.py
     One-command health check (token, daemon, AT-SPI, permissions, browser):
       uv run companion.py --doctor
"""
from __future__ import annotations

import json
import os
import platform
import sys
import time
import urllib.parse
import urllib.request

import httpx
import websocket

from window_guard import SelectionRequired, WindowGuard, window_size

SET_URL = os.environ.get("SET_URL", "http://localhost:8080").rstrip("/")
TOKEN = os.environ.get("COMPANION_TOKEN", "")
CDP = os.environ.get("CHROME_CDP", "http://localhost:9222").rstrip("/")
POLL_S = float(os.environ.get("COMPANION_POLL_SECONDS", "3"))

HIGHLIGHT_JS = """
(() => {
  const prev = document.getElementById('__set_demo_ring');
  if (prev) prev.remove();
  const el = document.querySelector(%SELECTOR%);
  const ring = document.createElement('div');
  ring.id = '__set_demo_ring';
  ring.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #6c8cff;border-radius:12px;box-shadow:0 0 0 4000px rgba(10,14,32,0.45);transition:all .4s;';
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;left:50%;transform:translateX(-50%%);bottom:28px;max-width:70vw;background:#101422;color:#e6ebff;padding:12px 18px;border-radius:12px;border:1px solid #2a3350;font:14px/1.4 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5);';
  document.body.append(ring, bar);
  const place = (target) => {
    const r = target.getBoundingClientRect();
    ring.style.left = (r.x - 6) + 'px'; ring.style.top = (r.y - 6) + 'px';
    ring.style.width = (r.width + 12) + 'px'; ring.style.height = (r.height + 12) + 'px';
  };
  if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => place(el), 450); }
  else ring.style.cssText += 'left:-9999px;';
  bar.textContent = %MESSAGE%;
  setTimeout(() => { ring.remove(); bar.remove(); }, 25000);
  return el ? 'highlighted' : 'selector-not-found';
})()
"""


def log(msg: str) -> None:
    print(f"[companion {time.strftime('%H:%M:%S')}] {msg}", flush=True)


class Tab:
    """One reusable tab in the user's browser (created via /json/new)."""

    def __init__(self) -> None:
        self._ws = None
        self._id = 0

    def ensure(self) -> bool:
        if self._ws:
            return True
        try:
            req = urllib.request.Request(f"{CDP}/json/new?about:blank", method="PUT")
            target = json.load(urllib.request.urlopen(req, timeout=5))
            self._ws = websocket.create_connection(target["webSocketDebuggerUrl"], timeout=30, suppress_origin=True)
            self._ws.send(json.dumps({"id": 0, "method": "Page.enable"}))
            return True
        except Exception as e:
            log(f"cannot attach to browser at {CDP}: {e}")
            log("is it running with --remote-debugging-port=9222 ?")
            return False

    def _cmd(self, method: str, params: dict | None = None) -> dict:
        self._id += 1
        self._ws.settimeout(30)
        self._ws.send(json.dumps({"id": self._id, "method": method, "params": params or {}}))
        while True:
            m = json.loads(self._ws.recv())
            if m.get("id") == self._id:
                return m.get("result", m.get("error", {}))

    def demo(self, url: str | None, selector: str | None, message: str | None, guard: WindowGuard) -> str:
        if url:
            guard.authorized()
            self._cmd("Page.navigate", {"url": url})
            time.sleep(2.0)  # the user watches the page load
        # wait for the target element (SPAs render late) before highlighting
        sel = selector or "body"
        for _ in range(10):
            guard.authorized()
            r = self._cmd("Runtime.evaluate", {"expression": f"!!document.querySelector({json.dumps(sel)})"})
            if r.get("result", {}).get("value"):
                break
            time.sleep(0.8)
        # optional spoken narration — browser-local speech, no cloud calls
        narration = ""
        if message:
            guard.authorized()
            try:
                self._cmd("Runtime.evaluate", {
                    "expression": f"try{{const u=new SpeechSynthesisUtterance({json.dumps(message)});u.rate=1.02;speechSynthesis.speak(u);'spoken'}}catch(e){{'no-speech'}}"
                })
                narration = " +narrated"
            except Exception:
                pass
        js = (
            HIGHLIGHT_JS.replace("%SELECTOR%", json.dumps(sel))
            .replace("%MESSAGE%", json.dumps(message or ""))
        )
        guard.authorized()
        r = self._cmd("Runtime.evaluate", {"expression": js})
        return str(r.get("result", {}).get("value", "unknown")) + narration




# ---------------- native desktop demos (Phase 3, cua-driver) ----------------
# Visible actions only: launch the app, point the animated agent cursor at the
# element, show a desktop-notification caption. No clicks, no edits.

def cua(*args: str) -> dict:
    import subprocess as sp
    r = sp.run(["cua-driver", *args], capture_output=True, text=True, timeout=90)
    try:
        return json.loads(r.stdout) if r.stdout.strip() else {"error": r.stderr[:300]}
    except Exception:
        return {"error": (r.stdout + r.stderr)[:300]}


def launch(app: str, guard: WindowGuard) -> dict:
    guard.clear()
    if not app.strip() or not sys.stdin.isatty() or not sys.stdout.isatty():
        raise SelectionRequired("Confirm the app launch in the companion terminal.")
    if input(f"SET wants to open {app!a}. Type open to allow this launch: ").strip() != "open":
        raise SelectionRequired("App launch declined.")
    guard.authorized()
    return cua("launch_app", json.dumps({"name": app}))


def native_demo(app: str, element: str, message: str | None, guard: WindowGuard) -> str:
    pid = launch(app, guard).get("pid")
    if not pid:
        return "error: cannot confirm the launched process. Select its window manually."
    for _ in range(12):
        time.sleep(1)
        guard.authorized()
        if any(w.get("pid") == pid for w in _windows()):
            break
    win = guard.select({"pid": pid})
    state = _state(win, guard)
    if state.get("degraded"):
        return "error: accessibility tree unavailable (AT-SPI not exposed for this app)"

    # element match: "role:name" (either side optional) against role+label;
    # GTK populates AT-SPI lazily, so retry the walk a few times
    want_role, _, want_name = element.partition(":")
    want_role = want_role.strip().lower()
    want_name = want_name.strip().lower()
    hit = None
    for _attempt in range(4):
        for el in state.get("elements", []):
            role = str(el.get("role") or "").lower()
            label = str(el.get("label") or "").lower()
            f = el.get("frame") or {}
            try:
                ok_frame = f and isinstance(f.get("x"), (int, float)) and f.get("w", 0) > 0
            except Exception:
                ok_frame = False
            if not ok_frame:
                continue
            if want_role and want_name:
                if want_role in role and want_name in label:
                    hit = el; break
            elif want_role:
                if want_role in role:
                    hit = el; break
            elif want_name and want_name in label:
                hit = el; break
        if hit:
            break
        time.sleep(1.5)
        state = _state(win, guard)
    if not hit:
        roles = sorted({str(e.get("role")) for e in state.get("elements", []) if e.get("role")})[:12]
        return f"error: element '{element}' not found; roles seen: {', '.join(roles)}"

    f = hit["frame"]
    cx = int(f["x"] + f.get("w", 0) / 2)
    cy = int(f["y"] + f.get("h", 0) / 2)
    guard.check(win)
    cua("start_session", json.dumps({"session": "set-teach"}))
    guard.check(win)
    cua("move_cursor", json.dumps({"x": cx, "y": cy, "session": "set-teach"}))
    if message:
        try:
            import subprocess as sp
            sp.run(["notify-send", "-t", "20000", "SET demo", message or hit.get("label") or element], timeout=10)
        except Exception:
            pass  # caption is best-effort; the pointer is the demo
    log(f"pointing at {hit.get('role')} '{hit.get('label')}' @({cx},{cy})")
    time.sleep(6.0)  # the user watches the pointer pulse on the element
    cua("end_session", json.dumps({"session": "set-teach"}))
    return f"pointed at {hit.get('role')} '{hit.get('label') or element}'"


# ---------------- agent computer use (Phase 4, cua-driver) ----------------
# The user confirms one exact target in this terminal. Only a live server
# claim and the same foreground window can reuse that confirmation.
INPUT_ALLOWED = os.environ.get("SET_ALLOW_INPUT", "") in ("1", "true", "yes")
CAPTURE_WALK_LIMIT = 600
CAPTURE_MAX_LINES = 120
SCREENSHOT_LONGEST_EDGE = 1024


def _windows() -> list:
    # Never wait out an empty list and accidentally reuse a stale selection.
    return cua("list_windows", "{}").get("windows") or []


def _state(win: dict, guard: WindowGuard) -> dict:
    guard.check(win)
    data = cua("get_window_state", json.dumps({
        "window_id": win["window_id"], "pid": win["pid"],
        "include_screenshot": False, "max_elements": CAPTURE_WALK_LIMIT,
    }))
    if (data.get("error") or data.get("isError")
            or str(data.get("window_id", win["window_id"])) != str(win["window_id"])
            or data.get("pid", win["pid"]) != win["pid"]):
        raise SelectionRequired("Could not verify the selected window. Select it again.")
    return data


def _downscale_png_b64(b64: str) -> tuple[str, int, int]:
    try:
        import base64
        import io
        from PIL import Image
        img = Image.open(io.BytesIO(base64.b64decode(b64)))
        w, h = img.size
        if max(w, h) > SCREENSHOT_LONGEST_EDGE:
            scale = SCREENSHOT_LONGEST_EDGE / max(w, h)
            img = img.resize((int(w * scale), int(h * scale)))
            buf = io.BytesIO()
            img.save(buf, format="PNG", optimize=True)
            return base64.b64encode(buf.getvalue()).decode(), img.size[0], img.size[1]
        return b64, w, h
    except Exception:
        return b64, 0, 0


def cua_capture(win: dict, op: dict, guard: WindowGuard) -> dict:
    state = _state(win, guard)
    elements = state.get("elements") or []
    title = win.get("title") or win.get("app_name") or win.get("app") or "window"
    lines = [f"capture {title} (window_id={win['window_id']}) — {len(elements)} interactable element(s):"]
    max_lines = 500 if op.get("detail") else CAPTURE_MAX_LINES
    shown = 0
    for el in elements:
        f = el.get("frame") or {}
        if not (isinstance(f.get("x"), (int, float)) and (f.get("w") or 0) > 0):
            continue  # unaddressable elements only confuse the model
        if shown >= max_lines:
            continue
        shown += 1
        label = str(el.get("label") or "")[:60]
        flag = "" if el.get("enabled", True) else " [disabled]"
        lines.append(f"  [{el.get('element_index')}] {el.get('role')} \"{label}\" "
                     f"({int(f['x'])},{int(f['y'])} {int(f['w'])}x{int(f['h'])}){flag}")
    out: dict = {"summary": "\n".join(lines), "window_id": win["window_id"],
                 "window_title": title, "total_elements": len(elements)}
    if shown >= max_lines and len(elements) > shown:
        out["summary"] += "\n  (capture with detail=true for more elements)"
    width, height = window_size(win)
    png = None
    if width > 0 and height > 0:
        guard.check(win)
        shot = cua("zoom", json.dumps({"window_id": win["window_id"], "pid": win["pid"],
                                       "x1": 0, "y1": 0, "x2": width, "y2": height}))
        png = shot.get("screenshot_png_b64")
    guard.check(win)
    guard.remember(elements)
    if png:
        b64, w, h = _downscale_png_b64(png)
        out.update(png_b64=b64, width=w, height=h)
    else:
        out["summary"] += "\n  (no screenshot available — AT-SPI tree only)"
    return out


def cua_action(op: dict, guard: WindowGuard) -> dict:
    """Run only the requested action. Never fall back to unscoped input."""
    try:
        guard.authorized()
        action = op.get("action")
        if action == "list_windows":
            return {"windows": _windows()}
        if action == "list_apps":
            return cua("list_apps", "{}")
        if action == "launch_app":
            return launch(str(op.get("app") or ""), guard)
        if action == "capture":
            return cua_capture(guard.select(op), op, guard)
        commands = {"click": "click", "type": "type_text", "key": "hotkey",
                    "scroll": "scroll", "set_value": "set_value"}
        if action not in commands:
            raise SelectionRequired("Unknown desktop operation.")
        if not guard.allow_input:
            raise SelectionRequired("Input is off. Start with SET_ALLOW_INPUT=1 to allow input.")
        win = guard.select(op, acting=True)
        args = {"window_id": win["window_id"], "pid": win["pid"], "delivery_mode": "foreground"}
        index = op.get("element_index")
        if index is not None:
            elements = _state(win, guard).get("elements") or []
            matches = [el for el in elements if el.get("element_index") == index and el.get("enabled", True)]
            if (len(matches) != 1 or not matches[0].get("element_token")
                    or guard.signature(matches[0]) != guard.elements.get(index)):
                raise SelectionRequired("Element changed. Request a new confirmed capture.")
            args.update(element_index=index, element_token=matches[0]["element_token"])
        if action == "click":
            if index is None:
                # Legacy Linux pixel clicks require window_id without PID.
                width, height = window_size(win)
                x, y = op.get("x"), op.get("y")
                if not (type(x) is int and type(y) is int and 0 <= x < width and 0 <= y < height):
                    raise SelectionRequired("Choose coordinates inside the confirmed window.")
                del args["pid"]
                args.update(x=x, y=y)
            args.update(button=op.get("button", "left"), count=op.get("count", 1))
        elif action == "type":
            args["text"] = str(op.get("text") or "")
        elif action == "key":
            args["keys"] = [k.strip() for k in str(op.get("keys") or "").split("+") if k.strip()]
        elif action == "scroll":
            args.update(direction=op.get("direction", "down"), amount=int(op.get("amount") or 3))
        elif action == "set_value":
            if index is None:
                raise SelectionRequired("Select an element from the confirmed capture.")
            args.pop("delivery_mode")
            args["value"] = str(op.get("value") or "")

        guard.check(win)
        res = cua(commands[action], json.dumps(args))
        guard.observed = False
        if res.get("error") or res.get("isError"):
            raise SelectionRequired("Driver could not confirm the action. Check the window before continuing.")
        try:
            follow = cua_capture(win, op, guard)
        except SelectionRequired:
            guard.clear()
            return {"action_result": "Input dispatched. Follow-up capture stopped. Check locally before retrying."}
        return {"action_result": "ok", "effect": res.get("effect") or "delivered",
                "after": {k: v for k, v in follow.items() if k != "png_b64"},
                "png_b64": follow.get("png_b64"), "width": follow.get("width"), "height": follow.get("height")}
    except SelectionRequired as exc:
        guard.clear()
        return {"error": str(exc)}


# ---------------- diagnostics: doctor + heartbeat ----------------
# Failures here should surface to the HUMAN first (Settings → Companion),
# never as agent-facing errors mid-task. `--doctor` is the one-command local
# check; the heartbeat keeps Settings continuously informed while running.

VERSION = "2.2.0-rc.1"
HEARTBEAT_S = float(os.environ.get("COMPANION_HEARTBEAT_SECONDS", "45"))


def collect_health(check_browser: bool = False) -> dict:
    """Cheap machine-side health snapshot. Shared by `--doctor` (full,
    including the browser check) and the periodic heartbeat (daemon/AT-SPI
    only — attaching to the browser opens a tab, so it must not run on a
    timer)."""
    h: dict = {"version": VERSION, "host": platform.node(), "pid": os.getpid(),
               "allow_input": INPUT_ALLOWED}
    try:
        st = cua("status")
        running = "running" in str(st).lower()
        detail = st.get("status") if isinstance(st, dict) else None
        h["daemon"] = {"running": running, **({"detail": str(detail)[:120]} if detail else {})}
    except Exception as e:
        h["daemon"] = {"running": False, "error": str(e)[:200]}
    try:
        wins = _windows()
        h["atspi"] = {"ok": bool(wins), "windows": len(wins)}
    except Exception as e:
        h["atspi"] = {"ok": False, "error": str(e)[:200]}
    if check_browser:
        h["browser"] = {"cdp_ok": Tab().ensure()}
    return h


def doctor() -> int:
    print(f"SET companion doctor — {time.strftime('%Y-%m-%d %H:%M:%S')}")
    print(f"  SET_URL          {SET_URL}")
    print(f"  COMPANION_TOKEN  {TOKEN[:6] + '…' if TOKEN else 'NOT SET'}")
    fatal = 0

    if not TOKEN:
        print("  [FAIL] pairing token — COMPANION_TOKEN is not set (Settings → Companion → Create token)")
        fatal += 1
    else:
        try:
            r = httpx.get(f"{SET_URL}/api/companion/ping",
                          headers={"authorization": f"Bearer {TOKEN}"}, timeout=10)
            if r.status_code == 200:
                print("  [ ok ] pairing token accepted by server")
            elif r.status_code == 401:
                print("  [FAIL] pairing token rejected — revoke + recreate it in Settings → Companion")
                fatal += 1
            else:
                print(f"  [FAIL] server answered HTTP {r.status_code} — check SET_URL ({SET_URL})")
                fatal += 1
        except Exception as e:
            print(f"  [FAIL] cannot reach {SET_URL}: {e}")
            fatal += 1

    h = collect_health(check_browser=True)
    d = h.get("daemon", {})
    if d.get("running"):
        print("  [ ok ] cua-driver daemon running")
    else:
        why = f" ({d.get('error') or d.get('detail')})" if (d.get("error") or d.get("detail")) else ""
        print(f"  [FAIL] cua-driver daemon not running{why} — start it with `cua-driver serve`")
        fatal += 1
    a = h.get("atspi", {})
    if a.get("ok"):
        print(f"  [ ok ] AT-SPI accessibility — {a.get('windows')} window(s) visible")
    else:
        print(f"  [FAIL] AT-SPI unavailable ({a.get('error') or 'no windows listed'}) — "
              "try `gsettings set org.gnome.desktop.interface toolkit-accessibility true`, "
              "then restart the target app")
        fatal += 1
    if h.get("browser", {}).get("cdp_ok"):
        print("  [ ok ] browser remote debugging (CDP) attachable")
    else:
        print("  [warn] browser not attachable — relaunch with --remote-debugging-port=9222 "
              "(only needed for in-browser demos)")
    if INPUT_ALLOWED:
        print("  [ ok ] input actions ENABLED (SET_ALLOW_INPUT=1) — click/type/key/scroll permitted")
    else:
        print("  [warn] input actions disabled — companion is observe-only "
              "(restart with SET_ALLOW_INPUT=1 to permit them)")
    print("  doctor: " + ("healthy" if fatal == 0 else f"{fatal} critical problem(s)"))
    return 0 if fatal == 0 else 1


def claim_active(task_id: str) -> bool:
    try:
        r = httpx.get(f"{SET_URL}/api/companion/tasks/{task_id}/active",
                      headers={"authorization": f"Bearer {TOKEN}"}, timeout=5)
        return r.status_code == 200 and r.json().get("active") is True
    except (httpx.HTTPError, ValueError, AttributeError):
        return False


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] in ("--doctor", "doctor"):
        return doctor()
    if not TOKEN:
        print(__doc__)
        print("ERROR: COMPANION_TOKEN is not set.")
        return 2
    tab = Tab()
    guard = WindowGuard(_windows, allow_input=INPUT_ALLOWED)
    log(f"paired with {SET_URL} — watching for teach tasks (Ctrl-C to stop)")
    last_hb = 0.0
    while True:
        try:
            # heartbeat keeps Settings → Companion informed (daemon, AT-SPI,
            # input permission); fires immediately, then every HEARTBEAT_S
            if time.time() - last_hb > HEARTBEAT_S:
                last_hb = time.time()
                try:
                    httpx.post(f"{SET_URL}/api/companion/heartbeat",
                               headers={"authorization": f"Bearer {TOKEN}"},
                               json={"health": collect_health()}, timeout=10)
                except Exception as e:
                    log(f"heartbeat failed: {e}")
            r = httpx.get(
                f"{SET_URL}/api/companion/next",
                headers={"authorization": f"Bearer {TOKEN}"},
                timeout=15,
            )
            if r.status_code == 401:
                log("pairing token rejected — revoke + recreate it in SET Settings → Companion")
                return 2
            task = (r.json() if r.status_code == 200 else {}).get("task")
            if task:
                log(f"teach task: {task['title']!a} (Ctrl+C to stop)")
                result_data: dict | None = None
                try:
                    guard.begin(task["user_id"], lambda task_id=task["id"]: claim_active(task_id))
                    if task.get("kind") == "cua":
                        outcome = cua_action(task.get("op") or {}, guard)
                        status = "error" if "error" in outcome else "done"
                        result = outcome.get("error") or "ok"
                        result_data = outcome
                    elif task.get("kind") == "native":
                        outcome = native_demo(task.get("app") or "", task.get("element") or "window",
                                              task.get("message") or task["title"], guard)
                        status = "error" if outcome.startswith("error") else "done"
                        result = outcome
                    else:
                        if not tab.ensure():
                            raise RuntimeError("companion cannot attach to the browser (remote debugging off?)")
                        url = task.get("url") or "/"
                        if url.startswith("/"):
                            url = SET_URL + url
                        outcome = tab.demo(url, task.get("selector"), task.get("message") or task["title"], guard)
                        status, result = "done", outcome
                except Exception as e:
                    guard.clear()
                    status, result = "error", str(e)[:300]
                    result_data = {"error": result}
                if not claim_active(task["id"]):
                    guard.clear()
                    log("Task stopped or disconnected. No result sent.")
                    continue
                post_body = {"status": status, "result": result}
                if task.get("kind") == "cua" and result_data:
                    post_body["result_data"] = result_data
                httpx.post(
                    f"{SET_URL}/api/companion/tasks/{task['id']}/result",
                    headers={"authorization": f"Bearer {TOKEN}"},
                    json=post_body,
                    timeout=60,  # capture payloads carry a screenshot
                )
                log(f"task {status}: {result}")
            time.sleep(POLL_S)
        except KeyboardInterrupt:
            guard.stop()
            try:
                httpx.post(f"{SET_URL}/api/companion/stop",
                           headers={"authorization": f"Bearer {TOKEN}"}, timeout=5).raise_for_status()
            except httpx.HTTPError:
                log("Could not cancel the server queue. Stop pending work in Settings → Companion.")
            log("stopped by user")
            return 0
        except Exception as e:
            log(f"poll error: {e} — retrying")
            time.sleep(POLL_S)


if __name__ == "__main__":
    sys.exit(main())
