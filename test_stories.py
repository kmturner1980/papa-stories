"""Run in a separate process with a temporary story library."""
import io
import os
import shutil
import subprocess
import unittest
from tempfile import TemporaryDirectory

from docx import Document


class StoryTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which("ffmpeg"), "needs FFmpeg with flite")
    def test_story_to_book(self):
        from fastapi.testclient import TestClient
        with TemporaryDirectory() as folder:
            os.environ["STORY_DIR"] = folder
            import app
            with TestClient(app.app, headers={"X-Papa": "1"}) as client:
                audio = subprocess.check_output([
                    "ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i",
                    "flite=text='When I was a little boy my father took me fishing every Sunday morning. We would sit on the dock and watch the sun rise over the lake.':voice=slt",
                    "-f", "wav", "pipe:1"
                ])
                response = client.post("/api/stories?title=Lake", content=audio,
                                       headers={"content-type": "audio/wav"})
                response.raise_for_status()
                path = "/api/stories/" + response.json()["id"]
                chapter, = client.get("/api/stories").json()
                self.assertIn("fishing", chapter["text"].lower())
                self.assertEqual(client.get(path + "/audio").content, audio)
                changes = {"title": "Fishing with Dad", "text": chapter["text"] + " The end."}
                client.put(path, json=changes).raise_for_status()
                book = Document(io.BytesIO(client.get("/api/book").content))
                self.assertEqual([p.text for p in book.paragraphs[-2:]], list(changes.values()))
                client.delete(path).raise_for_status()
                self.assertEqual(client.get("/api/stories").json(), [])
                self.assertEqual(client.get("/api/book").status_code, 409)
