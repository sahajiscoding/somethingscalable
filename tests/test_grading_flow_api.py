"""End-to-end split grading flow over the Flask API, offline (backend=mock).

Covers extract -> align -> grade-batch -> grade-one -> recheck -> report on the
bundled synthetic sample, so a break anywhere in the checking pipeline fails CI.
"""
import io
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import server  # noqa: E402

BASE = os.path.join(os.path.dirname(__file__), "..", "sample_test_data", "00_synthetic")


def _read(name):
    with open(os.path.join(BASE, name), encoding="utf-8") as fh:
        return fh.read()


class GradingFlowApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = server.app.test_client()
        cls.ext = {}
        for role, name in [("paper", "question_paper.txt"),
                           ("key", "answer_key.txt"),
                           ("student", "student_sheet.txt")]:
            res = cls.client.post(
                "/api/extract",
                data={"file": (io.BytesIO(_read(name).encode()), f"{role}.txt"),
                      "role": role, "backend": "mock"},
                content_type="multipart/form-data",
            )
            assert res.status_code == 200, res.get_data(as_text=True)
            cls.ext[role] = res.get_json()["data"]
        docs = {r: {"file": f"{r}.txt", "kind": "text", "pages": 1} for r in ("paper", "key", "student")}
        res = cls.client.post("/api/align", json={
            "paper": cls.ext["paper"]["questions"],
            "key": cls.ext["key"]["entries"],
            "student": cls.ext["student"]["answers"],
            "documents": docs, "backend": "mock",
        })
        assert res.status_code == 200, res.get_data(as_text=True)
        cls.aligned = res.get_json()["aligned"]
        cls.docs = docs

    def _grade_params(self):
        return {"strict": False, "penalties": [], "marking_mode": "standard", "backend": "mock"}

    def test_extraction_finds_all_questions(self):
        self.assertEqual(len(self.ext["paper"]["questions"]), 5)
        self.assertEqual(len(self.ext["key"]["entries"]), 5)
        self.assertEqual(len(self.ext["student"]["answers"]), 5)

    def test_alignment_covers_every_question(self):
        self.assertEqual(len(self.aligned), 5)
        self.assertTrue(all(q["expected_answer"] for q in self.aligned))

    def test_grade_batch_returns_a_record_per_question(self):
        res = self.client.post("/api/grade-batch", json={**self._grade_params(), "questions": self.aligned})
        self.assertEqual(res.status_code, 200, res.get_data(as_text=True))
        records = res.get_json()["records"]
        self.assertEqual(len(records), 5)
        for rec in records:
            self.assertLessEqual(rec["marks_awarded"], rec["max_marks"])

    def test_grade_one_and_recheck(self):
        one = self.client.post("/api/grade-one", json={**self._grade_params(), "question": self.aligned[0]})
        self.assertEqual(one.status_code, 200)
        rec = one.get_json()["record"]
        recheck = self.client.post("/api/recheck-question", json={
            **self._grade_params(), "question": self.aligned[0], "teacher_instruction": "check again",
        })
        self.assertEqual(recheck.status_code, 200, recheck.get_data(as_text=True))
        self.assertEqual(recheck.get_json()["record"]["number"], rec["number"])

    def test_report_is_built_from_records(self):
        records = self.client.post("/api/grade-batch", json={
            **self._grade_params(), "questions": self.aligned}).get_json()["records"]
        res = self.client.post("/api/report", json={
            **self._grade_params(), "records": records, "documents": self.docs})
        self.assertEqual(res.status_code, 200, res.get_data(as_text=True))
        self.assertIn("Grading Report", res.get_json()["markdown"])


if __name__ == "__main__":
    unittest.main()
