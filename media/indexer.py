"""Local-only extraction. The server supplies bytes, never a remote URL or path."""
import json
import subprocess
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

LIMIT = 100 * 1024 * 1024


def command(args):
    return subprocess.run(args, timeout=50, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, check=True).stdout


def extract(root, kind):
    source = str(root / "source")
    segments = []

    def text(path, tag, **location):
        content = command(["tesseract", str(path), "stdout", "-l", "eng"]).decode().strip()
        if content:
            segments.append(dict(kind=tag, text=content[:5000], **location))

    if kind == "image":
        text(source, "ocr")
    elif kind == "scan":
        command(["pdftoppm", "-f", "1", "-l", "40", "-scale-to", "1600", "-png", source, str(root / "scan")])
        for path in sorted(root.glob("scan-*.png")):
            text(path, "ocr", page=int(path.stem.split("-")[-1]))
    elif kind in ("audio", "video"):
        flags = ["-v", "error", "-protocol_whitelist", "file", "-format_whitelist",
                 "mov,matroska,webm,wav,mp3,ogg,flac,aac"]
        ff = ["ffmpeg", "-nostdin", *flags, "-i", source]
        if kind == "video":
            command(ff + ["-vf", "fps=1/15:round=up,scale=1280:-2", "-frames:v", "80", str(root / "frame%04d.png")])
            for index, path in enumerate(sorted(root.glob("frame*.png"))):
                text(path, "frame", seconds=index * 15)
        if Path("/model/model.bin").exists():
            from faster_whisper import WhisperModel
            tracks = command(["ffprobe", *flags, "-select_streams", "a",
                              "-show_entries", "stream=index", "-of", "csv=p=0", source])
            if tracks.strip():
                model = WhisperModel("/model", device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True)
                audio = str(root / "speech.wav")
                command(ff + ["-t", "1800", "-vn", "-ac", "1", "-ar", "16000", audio])
                transcript, _ = model.transcribe(audio, beam_size=1)
                for segment in transcript:
                    segments.append(dict(kind="speech", text=segment.text.strip(), seconds=segment.start))
                    if len(segments) >= 1000:
                        break
    return segments


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 < size <= LIMIT or self.path not in ("/audio", "/video", "/scan", "/image"):
            self.send_error(400)
            return
        try:
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder)
                (path / "source").write_bytes(self.rfile.read(size))
                segments = extract(path, self.path[1:])
                data = json.dumps(segments).encode()
                if not segments or len(data) > 2000000:
                    self.send_error(422)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
        except Exception:
            self.send_error(422)


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8091), Handler).serve_forever()
