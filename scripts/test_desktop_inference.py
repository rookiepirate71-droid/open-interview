"""Oracle tests only. These fixtures do not run either desktop."""
import json
import unittest

import desktop_inference as qa
from first_turn_diagnostic import summarize


class Gates(unittest.TestCase):
    def test_fixture_arguments_rejected_before_speech(self):
        for voice, rate in [("unexpected", 0), (None, -3), (qa.VOICES[0], "1"), (None, True)]:
            with self.assertRaises(ValueError):
                qa.fixtures(None, voice, rate)

    def test_numeric_variant_and_meters(self):
        qa.check_events(["Input|70", *(x.replace("two", "2") for x in qa.EVENTS)])

    def test_windows_dictation_tense_changes_stay_strict_failures(self):
        events = qa.EVENTS.copy()
        events[2] = "Answer|I save my team 2 hours every week"
        events[5] = "Answer|I check the numbers every day"
        row = {}
        with self.assertRaisesRegex(qa.GateFailure, "recognition_2"):
            qa.check_events(events, row)
        self.assertEqual(row, dict(exact=[False, False], semantic=[True, True], routing=True))
        events[2] = qa.EVENTS[2]
        with self.assertRaisesRegex(qa.GateFailure, "recognition_5"):
            qa.check_events(events, row)
        events[2] = "Answer|I save my team 3 hours every week"
        events[3] = "Speaking|Wrong question"
        with self.assertRaisesRegex(qa.GateFailure, "routing"):
            qa.check_events(events, row)
        self.assertEqual(row["semantic"], [False, True])
        self.assertFalse(row["routing"])

    def test_first_turn_alternatives_cannot_rescue_baseline(self):
        miss = "I save my team 2 hours every week"
        hit = qa.ANSWERS[0]

        def inspect(top, alternatives, ranks=False, high=None):
            data = [dict(top=miss), dict(top=top, alternatives=alternatives),
                    high or dict(supported=False)]
            return summarize("\r\n".join(map(json.dumps, data)).encode(), ranks=ranks)

        row = inspect(miss, [miss, miss.replace("2", "two"), hit])
        self.assertEqual(row, dict(baseline_exact=False, probe_exact=False, top_changed=False,
                                   distinct_candidates=2, exact_position=2, high_effort_exact=None))
        budget = inspect(miss, [], high=dict(top=hit))
        self.assertTrue(budget["high_effort_exact"])
        self.assertFalse(budget["baseline_exact"])
        self.assertIsNone(inspect(miss, [])["exact_position"])
        ranked = inspect(miss, [miss, "I saved", hit], ranks=True)
        self.assertEqual(ranked["verb_positions"], [2, 3])
        self.assertEqual(ranked["stem_positions"], [1])
        self.assertEqual(ranked["exact_position"], 3)
        self.assertEqual(ranked["hypotheses"][1], "i saved")
        changed = inspect(hit, [miss])
        self.assertTrue(changed["top_changed"])
        self.assertFalse(changed["baseline_exact"])

    def test_bad_events(self):
        for index, bad in [(2, "Answer|two hours"), (3, "Speaking|Next?"),
                           (5, qa.EVENTS[2]), (7, "Error|failed")]:
            events = qa.EVENTS.copy()
            events[index] = bad
            with self.assertRaises(qa.GateFailure):
                qa.check_events(events)
        with self.assertRaises(qa.GateFailure):
            qa.check_events(qa.EVENTS + [qa.EVENTS[-1]])

    def test_agent_contract(self):
        for app in ("blood", "rune"):
            rows = []
            for n, (_, active, count, ok) in enumerate(qa.REPLAY, 1):
                state = dict(mode="interview", active=active, answers=count,
                             scoring=False, rate=0, status="")
                if n == len(qa.REPLAY) - 1:
                    state["status"] = ("Complete: " + qa.FEEDBACK if app == "rune"
                                       else "Practice complete")
                rows.append(dict(n=n, ok=ok, state=state))

            def check():
                qa.check_agent(app, "\n".join(map(json.dumps, rows)), 1)

            check()
            for index in (3, -1):
                rows[index]["state"]["answers"] = 1
                with self.assertRaises(qa.GateFailure):
                    check()
                rows[index]["state"]["answers"] = 0


if __name__ == "__main__":
    unittest.main()
