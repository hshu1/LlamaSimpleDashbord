import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import download_worker as worker


class Response(io.BytesIO):
    def __init__(self, data, status, etag, total, offset=0):
        super().__init__(data)
        self.status = status
        self.headers = {"ETag": etag, "Content-Length": str(total - offset)}
        if status == 206:
            self.headers["Content-Range"] = f"bytes {offset}-{total - 1}/{total}"

    def getcode(self):
        return self.status

    def geturl(self):
        return "https://mirror.example/file"


class DownloadResumeTests(unittest.TestCase):
    def check_resume(self, first_etag, mode, expected_range):
        old, new = b"12345678", b"ABCDEFGH"
        current = old if mode == "same" else new
        requests = []

        def serve(request, timeout):
            requests.append((request.get_header("Range"), request.get_header("If-range")))
            if len(requests) == 1:
                return Response(old[:4], 200, first_etag, len(old))
            if requests[-1][0] and mode in ("same", "bad206"):
                return Response(current[4:], 206, '"v1"' if mode == "same" else '"v2"', 8, 4)
            return Response(current, 200, '"v2"', 8)

        with tempfile.TemporaryDirectory() as root, contextlib.redirect_stdout(io.StringIO()), \
                patch.object(worker.urllib.request, "build_opener") as opener, \
                patch.object(worker, "download_via_huggingface_hub", return_value=False):
            opener.return_value.open.side_effect = serve
            args = ("owner/model", "weights.gguf", root, "https://mirror.example")
            self.assertFalse(worker.download_stream(*args))
            self.assertTrue(worker.download_stream(*args))
            self.assertEqual(Path(root, "weights.gguf").read_bytes(), current)
            self.assertEqual(requests[1], ("bytes=4-", '"v1"') if expected_range else (None, None))
            self.assertEqual(len(requests), 3 if mode == "bad206" else 2)
            self.assertEqual(len(list(Path(root).iterdir())), 1)

    def test_same_version(self):
        self.check_resume('"v1"', "same", True)

    def test_changed_version(self):
        self.check_resume('"v1"', "new", True)

    def test_mismatched_partial_response_restarts(self):
        self.check_resume('"v1"', "bad206", True)

    def test_weak_or_absent_validator(self):
        for tag in ('W/"v1"', None):
            with self.subTest(tag=tag):
                self.check_resume(tag, "new", False)


if __name__ == "__main__":
    unittest.main()
