"""Deterministic steps must not require an API key; AI calls must still fail clearly."""
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import engine  # noqa: E402


class LazyEngineKeyTests(unittest.TestCase):
    def test_constructor_does_not_require_key(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            client = engine.WhtEngine()  # must not raise
        self.assertEqual(client._keys, [])

    def test_model_call_without_key_raises_clear_error(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            client = engine.WhtEngine()
            with self.assertRaisesRegex(engine.EngineError, "No WHT Engine API key"):
                client._chat([{"role": "user", "content": "hi"}], 0.1, wall_budget=30)


if __name__ == "__main__":
    unittest.main()
