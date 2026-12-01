from datetime import date, datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from hs.business import Business
from hs.reminders import ReminderService


class BusinessTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.business = Business(self.directory)

    def propose(self, request, actions, source="请整理这个安排", draft_id=""):
        return self.business.propose("test", source, actions, request, draft_id)

    def confirm(self, proposal):
        draft = proposal["draft"]
        return self.business.decide(draft["id"], "confirm", draft["revision"])

    def test_direct_log_checks_original_request_and_replay(self):
        exact = [{"type": "log_time", "subject": "写代码", "minutes": 45}]
        source = "记录今天写代码 45 分钟"
        first = self.propose("first", exact, source)
        self.assertEqual(first["status"], "applied")
        self.business = Business(self.directory)
        self.assertEqual(first, self.propose("first", exact, source))
        self.assertEqual("error", self.propose("first", exact, "记录今天写代码 1 小时")["status"])
        cases = [
            ("记录今天写代码 1 小时", exact),
            ("记录今天画图 45 分钟", exact),
            ("帮我看看写代码 45 分钟合不合适", exact),
            ("记录今天写代码 45 分钟，再安排任务", exact),
            ("记录今天写代码 45 分钟", [*exact, {"type": "add_task", "title": "另一个任务"}]),
            ("记录今天写代码 45 分钟", [{**exact[0], "date": "2025-09-01"}]),
            ("记录今天写代码 45 分钟", [{**exact[0], "notes": "额外的备注"}]),
        ]
        for index, (text, actions) in enumerate(cases):
            with self.subTest(text=text, actions=actions):
                self.assertEqual("draft", self.propose(f"check-{index}", actions, text)["status"])
        self.assertEqual(45, self.business.query("logs", start=date.today().isoformat())["total_minutes"])
        self.assertEqual("undone", self.business.undo(first["operation"]["id"])["status"])
        self.assertEqual(0, self.business.query("logs")["total_minutes"])
        evening = self.propose(
            "evening", [{"type": "log_time", "subject": "记忆检索实验", "minutes": 40}],
            "记一下，今晚做记忆检索实验用了40分钟。",
        )
        self.assertEqual("applied", evening["status"])
        self.assertEqual({"记忆检索实验": 40}, self.business.query("logs")["by_subject"])

    def test_draft_revision_confirmation_and_rejection(self):
        first = self.propose("task", [{"type": "add_task", "title": "原安排"}])
        draft = first["draft"]
        changed = self.propose(
            "change", [{"type": "add_task", "title": "新安排", "date": "2026-12-02", "time": "10:00"}],
            draft_id=draft["id"],
        )
        self.assertEqual(draft["revision"] + 1, changed["draft"]["revision"])
        self.assertEqual("error", self.confirm(first)["status"])
        self.assertEqual([], self.business.overview()["tasks"])
        operation = self.confirm(changed)
        self.assertEqual(operation, self.confirm(changed))
        self.assertEqual("新安排", self.business.overview()["tasks"][0]["title"])
        self.assertEqual([], self.business.query("tasks", end="2026-12-01")["items"])
        rejected = self.propose("review", [{"type": "add_review", "summary": "周末复盘"}])["draft"]
        for _ in range(2):
            result = self.business.decide(rejected["id"], "reject", rejected["revision"])
            self.assertEqual("rejected", result["status"])
        self.assertEqual("error", self.confirm({"draft": rejected})["status"])
        self.assertEqual([], self.business.overview()["reviews"])

    def test_stale_confirm_rolls_back_and_old_undo_cannot_overwrite(self):
        added = self.confirm(self.propose("add", [{"type": "add_task", "title": "课程报告"}]))
        task = self.business.overview()["tasks"][0]
        stale = self.propose("old", [
            {"type": "add_review", "summary": "不应写入"},
            {"type": "update_task", "id": task["id"], "title": "旧改动"},
        ])
        new = self.confirm(self.propose("update", [{"type": "update_task", "id": task["id"], "status": "done"}]))
        self.assertEqual("error", self.confirm(stale)["status"])
        self.assertEqual([], self.business.overview()["reviews"])
        self.assertEqual("error", self.business.undo(added["operation"]["id"])["status"])
        undo = self.business.undo(new["operation"]["id"])
        self.assertEqual("undone", undo["status"])
        self.assertEqual(undo, self.business.undo(new["operation"]["id"]))
        self.assertEqual("pending", self.business.overview()["tasks"][0]["status"])
        self.assertEqual("error", self.confirm(stale)["status"])
        self.assertEqual("undone", self.business.undo(added["operation"]["id"])["status"])
        self.assertEqual([], self.business.overview()["tasks"])

    def test_ambiguous_record_prefix_requires_fuller_id(self):
        batch = self.propose("batch", [{"type": "add_task", "title": f"课程 {n}"} for n in range(9)])
        self.confirm(batch)
        self.confirm(self.propose("more", [{"type": "add_task", "title": f"课程 {n}"} for n in range(9, 17)]))
        ids = [task["id"] for task in self.business.overview()["tasks"]]
        prefix = next(identifier[0] for identifier in ids if sum(other[0] == identifier[0] for other in ids) > 1)
        result = self.propose("ambiguous", [{"type": "delete_task", "id": prefix}])
        self.assertEqual("error", result["status"])
        self.assertIn("多条匹配", result["message"])

    def test_reminder_catchup_cancellation_and_retry(self):
        scheduled = "2026-12-02"
        self.confirm(self.propose("reminders", [
            {"type": "add_reminder", "title": "提前到期", "date": scheduled, "time": "09:00"},
            {"type": "add_reminder", "title": "当前到期", "date": scheduled, "time": "10:00"},
            {"type": "add_reminder", "title": "已取消", "date": scheduled, "time": "09:15"},
        ]))
        cancelled = next(row for row in self.business.overview()["reminders"] if row["title"] == "已取消")
        self.confirm(self.propose("cancel", [{"type": "cancel_reminder", "id": cancelled["id"]}]))
        self.business = Business(self.directory)
        delivered = []
        fail_once = True

        def sender(reminder, late):
            nonlocal fail_once
            if fail_once and reminder["title"] == "提前到期":
                fail_once = False
                raise RuntimeError("临时发送失败")
            delivered.append((reminder["title"], late))

        service = ReminderService(self.business, sender=sender)
        now = datetime.fromisoformat("2026-12-02T10:00:00")
        service.started = now - timedelta(minutes=20)
        self.assertEqual(1, service.poll(now))
        self.assertIn("临时发送失败", service.last_error)
        self.assertEqual(1, service.poll(now))
        self.assertEqual(0, service.poll(now))
        self.assertEqual([("当前到期", False), ("提前到期", True)], delivered)
        self.assertEqual(["sent", "cancelled", "sent"], [
            row["status"] for row in self.business.overview()["reminders"]
        ])


if __name__ == "__main__":
    unittest.main()
