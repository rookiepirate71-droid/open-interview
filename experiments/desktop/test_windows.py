"""Keep the preview policy separate from the strict transcript verdict."""
import unittest

from unittest.mock import patch

from windows import APPS, RUNS, measurement_environment, validate


def trials():
    return [{"sha256": {}}, {"dictation": {"exact": [False, False]}},
            *(dict(app=app, kind=kind, run=i, audio=True, routing=True,
                   semantic=[True, True], exact=[True, True])
              for app in APPS for kind in ("replay", "corrupt", "voice") for i in range(RUNS+1))]


class Preview(unittest.TestCase):
    @patch.dict("os.environ", {"SYSTEMROOT": "Windows", "PSMODULEPATH": "modules",
                               "GITHUB_OUTPUT": "commands", "SYNTHETIC_SECRET": "private"}, clear=True)
    def test_measurement_environment(self):
        self.assertEqual(measurement_environment(), {"SYSTEMROOT": "Windows", "PSMODULEPATH": "modules"})

    def test_speech_substitution_is_visible_even_in_warmup(self):
        rows = trials()
        self.assertTrue(validate(rows, {}, 0))
        sample = next(x for x in rows if x.get("kind") == "voice")
        sample.update(exact=[False, True], failure="recognition_2")
        self.assertFalse(validate(rows, {}, 1))
        with self.assertRaises(ValueError):
            validate(rows, {}, 0)
        rows[1]["dictation"]["exact"][0] = True
        with self.assertRaises(ValueError):
            validate(rows, {}, 1)

    def test_incomplete_audio_and_routing_are_blocking(self):
        for bad in [dict(audio=False), dict(routing=False), dict(semantic=[False, True]),
                    dict(failure="timeout")]:
            rows = trials()
            rows[-1].update(bad)
            with self.assertRaises(ValueError):
                validate(rows, {}, 1)
        with self.assertRaises(ValueError):
            validate(trials()[:-1], {}, 0)
        with self.assertRaises(ValueError):
            validate(trials(), {"rune": "changed"}, 0)


if __name__ == "__main__":
    unittest.main()
