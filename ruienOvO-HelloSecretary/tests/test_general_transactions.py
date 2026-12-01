from contextlib import closing
import sqlite3

from hs.business import Business


def counts(business):
    with closing(sqlite3.connect(business.path)) as db:
        return tuple(
            db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            for table in ("drafts", "operations", "records", "requests")
        )


def confirm(business, draft):
    return business.decide(draft["id"], "confirm", draft["revision"])


def test_receipts_find_original_targets_of_mixed_changes(tmp_path):
    business = Business(tmp_path)
    initial = business.propose("test", "建立条目", [
        {"type": "add_task", "title": "课程校对"},
        {"type": "log_time", "subject": "整理资料", "minutes": 20},
    ], "initial")
    assert confirm(business, initial["draft"])["status"] == "applied"
    task_id = business.query("tasks")["items"][0]["id"]
    log_id = business.query("logs")["items"][0]["id"]
    mixed = business.propose("test", "调整条目", [
        {"type": "update_task", "id": task_id[:8], "title": "课程提交"},
        {"type": "delete_log", "id": log_id[:8]},
    ], "mixed")
    operation = confirm(business, mixed["draft"])["operation"]
    assert business.query("logs")["items"] == []
    assert business.query("tasks")["items"][0]["title"] == "课程提交"
    assert business.undo(operation["id"][:8])["status"] == "undone"
    assert business.query("logs")["items"][0]["minutes"] == 20
    assert business.query("tasks")["items"][0]["title"] == "课程校对"

    for keyword in ("课程校对", "课程提交", "整理资料", log_id[:8]):
        receipt = next((item for item in business.receipts(keyword)["items"]
                        if item["id"] == operation["id"]), None)
        assert receipt is not None, keyword
        assert receipt["status"] == "undone"
        assert receipt["actions"] == mixed["draft"]["actions"]
    assert [item["id"] for item in business.receipts(operation["id"][:8])["items"]] == [operation["id"]]


def test_pending_cards_find_targets_and_return_closed_state(tmp_path):
    business = Business(tmp_path)
    added = business.propose("test", "安排提醒", [
        {"type": "add_reminder", "title": "Send agenda", "date": "2028-09-04", "time": "09:00"},
    ], "added")
    assert confirm(business, added["draft"])["status"] == "applied"
    reminder_id = business.query("reminders")["items"][0]["id"]
    action = [{"type": "cancel_reminder", "id": reminder_id}]
    pending = business.propose("test", "取消提醒", action, "pending")["draft"]
    other = business.propose("other", "取消提醒", action, "other")["draft"]
    for keyword in ("send agenda", pending["id"][:8]):
        assert [item["id"] for item in business.pending_cards("test", keyword)["items"]] == [pending["id"]]
    cancelled = confirm(business, pending)
    assert cancelled["status"] == "applied"
    assert business.undo(cancelled["operation"]["id"])["status"] == "undone"
    closed = business.pending_cards("test", "send agenda")
    assert closed["items"] == []
    assert closed["last_closed"]["id"] == pending["id"]
    assert closed["last_closed"]["operation_status"] == "undone"
    assert business.pending_cards("other", "send agenda")["items"][0]["id"] == other["id"]


def test_replay_returns_latest_draft_and_operation_without_writing(tmp_path):
    business = Business(tmp_path)
    initial = ("test", "安排条目", [{"type": "add_task", "title": "初稿"}], "initial")
    draft = business.propose(*initial)["draft"]
    changed_actions = [{"type": "add_task", "title": "新版"}]
    changed = business.propose("test", "修订条目", changed_actions, "changed", draft["id"][:8])
    assert business.propose(*initial) == changed
    assert business.propose("test", initial[1], changed_actions, initial[3])["status"] == "error"
    assert confirm(business, draft)["status"] == "error"
    assert counts(business) == (1, 0, 0, 2)

    applied = confirm(business, changed["draft"])
    assert business.propose(*initial) == applied
    assert business.query("tasks")["items"][0]["title"] == "新版"
    assert business.undo(applied["operation"]["id"])["status"] == "undone"
    undone = business.propose(*initial)
    assert undone["status"] == "undone"
    assert undone["operation"]["id"] == applied["operation"]["id"]
    assert business.query("tasks")["items"] == []
    assert counts(business) == (1, 1, 1, 2)


def test_direct_replay_and_rejected_draft_report_final_state(tmp_path):
    business = Business(tmp_path)
    direct = ("test", "记录今天写代码 45 分钟", [{"type": "log_time", "subject": "写代码", "minutes": 45}], "direct")
    applied = business.propose(*direct)
    assert applied["status"] == "applied"
    assert business.propose(*direct) == applied
    undone = business.undo(applied["operation"]["id"])
    assert business.propose(*direct) == undone

    proposal = ("test", "拟定任务", [{"type": "add_task", "title": "草拟条目"}], "proposal")
    draft = business.propose(*proposal)["draft"]
    rejected = business.decide(draft["id"], "reject", draft["revision"])
    assert business.propose(*proposal) == rejected
    assert counts(business) == (1, 1, 1, 2)


def test_invalid_batch_can_be_corrected_with_same_request(tmp_path):
    business = Business(tmp_path)
    task = {"type": "add_task", "title": "提交报告"}
    reminder = {"type": "add_reminder", "title": "检查报告", "date": "2028-09-04", "time": "09:00"}
    for invalid_action, invalid_name, allowed in (
        ({**reminder, "type": "create_reminder"}, "create_reminder", "add_reminder"),
        ({**reminder, "at": "09:00"}, "'at'", "date、time、title"),
    ):
        failed = business.propose("test", "拟定提醒和任务", [task, invalid_action], "retry")
        assert failed["status"] == "error"
        assert invalid_name in failed["message"] and allowed in failed["message"]
    assert counts(business) == (0, 0, 0, 0)
    retry = business.propose("test", "拟定提醒和任务", [task, reminder], "retry")
    assert retry["status"] == "draft"
    assert counts(business) == (1, 0, 0, 1)
    assert confirm(business, retry["draft"])["status"] == "applied"
    assert counts(business) == (1, 1, 2, 1)
