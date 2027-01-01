"""RedMarker /api/grade: AI marks when a key and sheet image are present, honest demo otherwise."""
import base64
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import server  # noqa: E402

# 1x1 transparent PNG
PNG = "data:image/png;base64," + base64.b64encode(
    bytes.fromhex(
        "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4"
        "890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082"
    )
).decode()

QUESTIONS = [{"id": "Q1", "maxPoints": 10}, {"id": "Q2", "maxPoints": 10}]


class _FakeEngine:
    def __init__(self, reply=None, error=None):
        self.reply = reply
        self.error = error
        self.calls = []

    def generate_json(self, task, document=None, data=None, instruction="", **kw):
        self.calls.append({"task": task, "document": document, "instruction": instruction})
        if self.error:
            raise self.error
        return self.reply


class RedMarkerGradeTests(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client()

    def _post(self, **extra):
        body = {"questions": QUESTIONS, "settings": {"strictMode": False}, **extra}
        return self.client.post("/api/grade", json=body)

    def test_no_key_returns_labelled_demo_marks(self):
        with mock.patch.dict(os.environ, {}, clear=True), \
                mock.patch.object(server, "get_wht_engine_key", return_value=""):
            res = self._post(image=PNG)
        data = res.get_json()
        self.assertEqual(res.status_code, 200)
        self.assertEqual(data["source"], "demo")
        self.assertIn("No Kilo API key", data["warning"])
        self.assertEqual([m["questionId"] for m in data["marks"]], ["Q1", "Q2"])

    def test_ai_marks_are_clamped_and_rounded(self):
        reply = {"marks": [
            {"questionId": "Q1", "pointsDeducted": 2.3, "reason": "Missing step."},
            {"questionId": "Q2", "pointsDeducted": 99, "reason": "Wrong answer."},
        ]}
        fake = _FakeEngine(reply=reply)
        with mock.patch.object(server, "get_wht_engine_key", return_value="k"), \
                mock.patch.object(server, "make_engine", return_value=fake):
            data = self._post(image=PNG).get_json()
        self.assertEqual(data["source"], "ai")
        marks = {m["questionId"]: m for m in data["marks"]}
        self.assertEqual(marks["Q1"]["pointsDeducted"], 2.5)  # rounded to half marks
        self.assertEqual(marks["Q2"]["pointsDeducted"], 10)   # clamped to max
        self.assertEqual(marks["Q1"]["reason"], "Missing step.")
        # The sheet image was actually sent to the model as a document.
        self.assertEqual(fake.calls[0]["document"].kind, "image")

    def test_model_failure_falls_back_to_labelled_demo(self):
        fake = _FakeEngine(error=RuntimeError("gateway down"))
        with mock.patch.object(server, "get_wht_engine_key", return_value="k"), \
                mock.patch.object(server, "make_engine", return_value=fake):
            data = self._post(image=PNG).get_json()
        self.assertEqual(data["source"], "demo")
        self.assertIn("AI grading failed", data["warning"])

    def test_missing_image_uses_demo(self):
        with mock.patch.object(server, "get_wht_engine_key", return_value="k"):
            data = self._post().get_json()
        self.assertEqual(data["source"], "demo")
        self.assertIn("No sheet image", data["warning"])

    def test_no_questions_is_empty(self):
        data = self.client.post("/api/grade", json={"questions": []}).get_json()
        self.assertEqual(data["marks"], [])


if __name__ == "__main__":
    unittest.main()
