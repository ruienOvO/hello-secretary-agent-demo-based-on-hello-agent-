from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from uuid import uuid4

from hs.business import Business


class TimeOverlapTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.business = Business(Path(temporary.name))

    def propose(self, *actions, source="手动录入"):
        return self.business.propose("test", source, list(actions), uuid4().hex)

    def apply(self, *actions):
        proposal = self.propose(*actions)
        self.assertEqual("draft", proposal["status"], proposal)
        draft = proposal["draft"]
        result = self.business.decide(draft["id"], "confirm", draft["revision"])
        self.assertEqual("applied", result["status"], result)
        return result["operation"]["id"]

    def log(self, subject, *, day="2026-11-17", **fields):
        return {"type": "log_time", "subject": subject, "date": day, **fields}

    def test_parallel_nested_disjoint_and_next_day_intervals(self):
        self.apply(
            self.log("读资料", start_time="14:00", end_time="15:00"),
            self.log("回消息", start_time="14:00", end_time="15:00"),
            self.log("读资料", start_time="14:45", end_time="15:30"),
            self.log("记要点", start_time="14:45", end_time="15:00"),
            self.log("休息", start_time="15:45", end_time="16:00"),
            self.log("回消息", minutes=10),
            self.log("读资料", day="2026-11-18", start_time="14:00", end_time="14:30"),
        )
        result = self.business.query("logs", "2026-11-17", "2026-11-17")
        expected = {
            "total_minutes": 205, "timed_recorded_minutes": 195, "timed_unique_minutes": 105,
            "untimed_minutes": 10, "by_subject": {"读资料": 105, "回消息": 70, "记要点": 15, "休息": 15},
        }
        self.assertEqual(expected, {key: result[key] for key in expected})
        self.assertEqual(6, len(result["items"]))
        self.assertEqual(135, self.business.query("logs")["timed_unique_minutes"])
        self.assertEqual(expected, self.business.overview()["log_totals_by_date"]["2026-11-17"])

    def test_edit_and_delete_targeted_log_and_restore_with_undo(self):
        self.apply(self.log("正确记录", minutes=40), self.log("错字", minutes=30))
        before = {item["subject"]: item for item in self.business.query("logs")["items"]}
        identifier = before["错字"]["id"]
        amended = self.apply({"type": "update_log", "id": identifier, "subject": "写报告",
                              "start_time": "23:45", "end_time": "24:00"})
        corrected = next(item for item in self.business.query("logs")["items"] if item["id"] == identifier)
        self.assertEqual(("写报告", 15, before["错字"]["created_at"]),
                         (corrected["subject"], corrected["minutes"], corrected["created_at"]))
        deleted = self.apply({"type": "delete_log", "id": identifier[:8]})
        self.assertEqual([before["正确记录"]], self.business.query("logs")["items"])
        self.assertEqual("undone", self.business.undo(deleted)["status"])
        self.assertEqual("undone", self.business.undo(amended)["status"])
        self.assertEqual(list(before.values()), self.business.query("logs")["items"])

    def test_bad_ranges_never_create_drafts_and_ranges_can_be_cleared(self):
        for fields in (
            {"start_time": "14:00", "minutes": 15},
            {"start_time": "14:00", "end_time": "", "minutes": 15},
            {"start_time": "14:15", "end_time": "14:00"},
            {"start_time": "22:00", "end_time": "02:00"},
            {"start_time": "14:00", "end_time": "14:00"},
            {"start_time": "14:00", "end_time": "14:30", "minutes": 15},
            {"minutes": True},
        ):
            with self.subTest(fields=fields):
                self.assertEqual("error", self.propose(self.log("读资料", **fields))["status"])
        self.assertEqual([], self.business.overview()["drafts"])
        self.apply(self.log("读资料", start_time="14:00", end_time="14:30"))
        identifier = self.business.query("logs")["items"][0]["id"]
        self.assertEqual("error", self.propose({"type": "update_log", "id": identifier,
                                               "minutes": 15})["status"])
        self.apply({"type": "update_log", "id": identifier, "start_time": "", "end_time": ""})
        result = self.business.query("logs")
        self.assertEqual((0, 30), (result["timed_unique_minutes"], result["untimed_minutes"]))

    def test_timed_fields_cannot_auto_apply_from_duration_only_input(self):
        timed = {"type": "log_time", "subject": "读资料", "start_time": "14:00", "end_time": "14:30"}
        result = self.propose(timed, source="记录今天读资料30分钟")
        self.assertEqual("draft", result["status"])
        self.assertEqual([], self.business.query("logs")["items"])


if __name__ == "__main__":
    unittest.main()
