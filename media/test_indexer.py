"""Exercise local extraction without model credentials, media files or network access."""
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import indexer


class Extraction(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_transcription_is_local_and_timestamped(self):
        whisper = Mock()
        whisper.return_value.transcribe.return_value = (
            [SimpleNamespace(text="  Synthetic lesson  ", start=3.75)], None
        )
        with patch.dict("sys.modules", {"faster_whisper": SimpleNamespace(WhisperModel=whisper)}), \
                patch.object(Path, "exists", return_value=True), \
                patch.object(indexer, "command", side_effect=[b"0", b""]) as command:
            parts = indexer.extract(self.root, "audio")
        self.assertEqual(parts, [{"kind": "speech", "text": "Synthetic lesson", "seconds": 3.75}])
        self.assertTrue(whisper.call_args.kwargs["local_files_only"])
        self.assertEqual(whisper.call_args.args[0], "/model")
        args = command.call_args.args[0]
        self.assertEqual(args[args.index("-t") + 1], "1800")
        self.assertEqual(args[args.index("-protocol_whitelist") + 1], "file")

    def test_missing_model_does_not_attempt_download(self):
        with patch.object(Path, "exists", return_value=False), patch.object(indexer, "command") as command:
            self.assertEqual(indexer.extract(self.root, "audio"), [])
            command.assert_not_called()

    def test_video_keeps_timing_when_first_frame_is_blank(self):
        for name in ["frame0001.png", "frame0002.png"]:
            (self.root / name).touch()
        with patch.object(Path, "exists", return_value=False), \
                patch.object(indexer, "command", side_effect=[b"", b"", b"Lesson"]):
            parts = indexer.extract(self.root, "video")
        self.assertEqual(parts, [{"kind": "frame", "text": "Lesson", "seconds": 15}])

    def test_scan_keeps_page_number(self):
        (self.root / "scan-08.png").touch()
        with patch.object(indexer, "command", side_effect=[b"", b"Lesson"]):
            parts = indexer.extract(self.root, "scan")
        self.assertEqual(parts, [{"kind": "ocr", "text": "Lesson", "page": 8}])
