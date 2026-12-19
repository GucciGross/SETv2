"""Check browser and installed-app artwork after regenerating icons."""
import json
from pathlib import Path
from struct import unpack

web = Path(__file__).resolve().parents[1]
public = web / "public"
manifest = json.loads((public / "manifest.webmanifest").read_text(encoding="utf8"))
html = (web / "index.html").read_text(encoding="utf8")
for icon in manifest["icons"]:
    path = public / icon["src"].split("?")[0].lstrip("/")
    size = int(icon["sizes"].split("x")[0])
    assert unpack(">II", path.read_bytes()[16:24]) == (size, size), path
    if icon.get("purpose") == "maskable":
        assert path.read_bytes() != (public / f"icon-{size}.png").read_bytes()
for name, size in [("apple-touch-icon", 180), ("favicon-16", 16), ("favicon-32", 32)]:
    path = public / (name + ".png")
    assert path.name in html
    assert unpack(">II", path.read_bytes()[16:24]) == (size, size), path
assert (public / "lookout.svg").is_file()
assert (public / "lookout-small.svg").is_file()
assert unpack(">II", (web.parent / "mobile" / "icon.png").read_bytes()[16:24]) == (1024, 1024)
