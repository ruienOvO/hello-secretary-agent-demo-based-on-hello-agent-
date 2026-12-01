"""The secretary's local records, draft approval, and undo history."""

from contextlib import contextmanager
from datetime import date, datetime, timedelta
from decimal import Decimal
from itertools import groupby
import json
from pathlib import Path
import re
import sqlite3
from uuid import uuid4


KINDS = ("tasks", "logs", "reminders", "reviews")
MAX_ACTIONS = 15
TASK_STATUSES = ("pending", "done")
LOG_FIELDS = {"subject", "minutes", "date", "notes", "start_time", "end_time"}
ACTION_FIELDS = {
    "add_task": {"title", "date", "time", "notes"},
    "update_task": {"id", "title", "date", "time", "notes", "status"},
    "delete_task": {"id"},
    "log_time": LOG_FIELDS,
    "update_log": LOG_FIELDS | {"id"},
    "delete_log": {"id"},
    "add_reminder": {"title", "date", "time"},
    "cancel_reminder": {"id"},
    "add_review": {"date", "summary"},
}
EDIT_KINDS = {
    "update_task": "tasks", "delete_task": "tasks", "update_log": "logs",
    "delete_log": "logs", "cancel_reminder": "reminders",
}
REQUIRED_FIELDS = {**{name: ("id",) for name in EDIT_KINDS}, "add_task": ("title",),
                   "add_reminder": ("title","date","time"), "log_time": ("subject",), "add_review": ("summary",)}
_HISTORY_MATCH = """
    (instr(lower(history.id), lower(:q)) > 0 OR instr(lower(history.actions), lower(:q)) > 0
     OR EXISTS (
         SELECT 1 FROM json_tree(history.changes) AS target
         WHERE target.key IN ('id', 'title', 'subject', 'summary', 'notes')
           AND target.type = 'text' AND instr(lower(target.value), lower(:q)) > 0
     ))
"""
TIME_LOG = re.compile(
    r"(?:请\s*)?(?:帮我\s*)?(?:记录(?:一下)?|记一下|记下|登记)"
    r"\s*(?:工时\s*)?[：:,，]?\s*(?:我\s*)?(?:(?:今天|今晚|今早|今晨)\s*)?"
    r"(?P<subject>[^\s，,。；;、！？!?：:\r\n](?:[^，,。；;、！？!?：:\r\n]*?))"
    r"\s*(?:(?:花了|用了|耗时|历时|共计|总共)\s*)?"
    r"\s*(?P<amount>[0-9]+(?:\.[0-9]+)?)\s*(?P<unit>分钟|小时)\s*[。！!]?\s*"
)


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False)


def _stamp(now):
    return now.isoformat(timespec="microseconds")


def _text(value, name, *, limit=500, required=True):
    if (not isinstance(value, str) or len(value) > limit or (required and not value.strip())
            or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]", value)):
        raise ValueError(f"{name}需要有效文本，最多 {limit} 字。")
    return value.strip()


def _date(value, *, required=False):
    if value == "" and not required:
        return value
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("日期请用 YYYY-MM-DD。")
    return date.fromisoformat(value).isoformat()


def _time(value, *, required=False):
    if value == "" and not required:
        return value
    if not isinstance(value, str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", value):
        raise ValueError("时间请用 24 小时制 HH:MM。")
    return value


def _minute_of_day(value):
    hours, minutes = map(int, value.split(":"))
    return hours * 60 + minutes


def _log_fields(raw, before, today):
    fields = {}
    if before is None or "subject" in raw:
        fields["subject"] = _text(raw.get("subject"), "工时主题")
    if before is None or "date" in raw:
        fields["date"] = _date(raw.get("date", today), required=True)
    if before is None or "notes" in raw:
        fields["notes"] = _text(raw.get("notes", ""), "备注", required=False)

    if ("start_time" in raw) != ("end_time" in raw):
        raise ValueError("请同时填写开始与结束时间，或同时留空以清除时段。")
    if "start_time" in raw:
        start = _time(raw["start_time"])
        end = raw["end_time"] if raw["end_time"] == "24:00" else _time(raw["end_time"])
        if bool(start) != bool(end):
            raise ValueError("开始与结束时间需要同时填写或同时留空。")
        if start and start >= end:
            raise ValueError("结束时间应晚于开始时间；跨天请分成两天记录，前一天可在 24:00 结束。")
        fields.update(start_time=start, end_time=end)

    current = {**(before or {}), **fields}
    duration = (_minute_of_day(current["end_time"]) - _minute_of_day(current["start_time"])
                if current.get("start_time") else None)
    if "minutes" in raw:
        minutes = raw["minutes"]
    elif duration is not None:
        minutes = duration
    else:
        minutes = current.get("minutes")
    if type(minutes) is not int or not 1 <= minutes <= 1440:
        raise ValueError("工时需要填写 1 到 1440 的整数分钟。")
    if duration is not None and minutes != duration:
        raise ValueError("工时分钟数需要与开始和结束时间的差值一致。")
    if before is None or "minutes" in raw or minutes != before["minutes"]:
        fields["minutes"] = minutes
    if not fields:
        raise ValueError("没有指定要修改的工时字段。")
    return fields


def _log_totals(items):
    by_subject, intervals = {}, []
    untimed_minutes = timed_recorded_minutes = 0
    for item in items:
        subject, minutes = item["subject"], item["minutes"]
        by_subject[subject] = by_subject.get(subject, 0) + minutes
        if item.get("start_time") and item.get("end_time"):
            intervals.append((item["date"], _minute_of_day(item["start_time"]), _minute_of_day(item["end_time"])))
            timed_recorded_minutes += minutes
        else:
            untimed_minutes += minutes

    timed_unique_minutes, covered_until, current_day = 0, 0, None
    for day, start, end in sorted(intervals):
        if day != current_day:
            current_day, covered_until = day, 0
        timed_unique_minutes += max(0, end - max(start, covered_until))
        covered_until = max(end, covered_until)
    return {
        "total_minutes": timed_recorded_minutes + untimed_minutes,
        "by_subject": by_subject,
        "timed_recorded_minutes": timed_recorded_minutes,
        "timed_unique_minutes": timed_unique_minutes,
        "untimed_minutes": untimed_minutes,
    }


def _error(exc):
    return {"status": "error", "message": str(exc)}


def _public(row):
    item = dict(row)
    item["actions"] = json.loads(item["actions"])
    item.pop("changes")
    return item


def _direct_log(source, actions, today):
    if len(actions) != 1 or actions[0]["type"] != "log_time":
        return False
    action = actions[0]
    match = TIME_LOG.fullmatch(source)
    if not match or action["date"] != today or action["notes"] or action.get("start_time"):
        return False
    subject = match["subject"].strip()
    if re.search(r"别|不要|不必|不用|不许|不想|取消|删除|撤销|修改|再|另外|同时|并且|以及|和|或|昨天|明天|如果|是否|是不是|能否|假设|确认|草案|草稿|差不多|大约|大概|左右|[0-9]+\s*(?:分钟|小时)", subject):
        return False
    minutes = Decimal(match["amount"]) * (60 if match["unit"] == "小时" else 1)
    activity = re.sub(r"^(?:做|进行)\s*", "", subject)
    return action["subject"] in (subject, activity) and minutes == action["minutes"]


class Business:
    def __init__(self, data_dir: Path):
        data_dir.mkdir(parents=True, exist_ok=True)
        self.path = data_dir / "secretary.sqlite3"
        with self._db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS records (
                    id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT, version TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS drafts (
                    id TEXT PRIMARY KEY, session TEXT NOT NULL, source TEXT NOT NULL,
                    revision INTEGER NOT NULL, actions TEXT NOT NULL, changes TEXT NOT NULL,
                    status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                    operation_id TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE IF NOT EXISTS operations (
                    id TEXT PRIMARY KEY, draft_id TEXT NOT NULL, actions TEXT NOT NULL,
                    changes TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
                    undone_at TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE IF NOT EXISTS requests (
                    session TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
                    response TEXT NOT NULL, PRIMARY KEY (session, request_id)
                );
                CREATE INDEX IF NOT EXISTS drafts_by_session_time ON drafts(session,updated_at DESC);
            """)

    @contextmanager
    def _db(self, write=False):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    @staticmethod
    def _items(db, kind):
        rows = db.execute("SELECT payload FROM records WHERE kind = ? AND payload IS NOT NULL", (kind,))
        items = [json.loads(row["payload"]) for row in rows]
        return sorted(items, key=lambda item: (item["date"], item.get("time", ""), item["created_at"]))

    def overview(self):
        with self._db() as db:
            items = {kind: self._items(db, kind) for kind in KINDS}
            return {
                **items,
                "log_totals_by_date": {day: _log_totals(logs)
                                       for day, logs in groupby(items["logs"], key=lambda item: item["date"])},
                "drafts": [_public(row) for row in db.execute("SELECT * FROM drafts ORDER BY updated_at DESC")],
                "operations": [_public(row) for row in db.execute("""
                    SELECT o.*, COALESCE(d.session,(SELECT r.session FROM requests r
                      WHERE json_extract(r.response,'$.operation.id')=o.id LIMIT 1)) session
                    FROM operations o LEFT JOIN drafts d ON o.draft_id=d.id ORDER BY o.created_at DESC""")],
            }

    def receipts(self, keyword="", start="", end=""):
        """查操作发生时间，而不是任务的计划日期。撤销后仍保留原始回执。"""
        start,end=_date(start),_date(end)
        with self._db() as db:
            rows=db.execute(f"""SELECT id,kind,status,actions,created_at,updated_at FROM (
                SELECT id,'operation' AS kind,status,actions,changes,created_at,
                    coalesce(nullif(undone_at,''),created_at) AS updated_at FROM operations
                UNION ALL
                SELECT id,'draft' AS kind,status,actions,changes,created_at,updated_at FROM drafts
            ) AS history WHERE {_HISTORY_MATCH} AND (
              substr(created_at,1,10) BETWEEN :lo AND :hi OR substr(updated_at,1,10) BETWEEN :lo AND :hi)
              ORDER BY CASE WHEN substr(updated_at,1,10) BETWEEN :lo AND :hi THEN updated_at ELSE created_at END DESC
              LIMIT 20""",{"q":keyword,"lo":start or "0001","hi":end or "9999-12-31"}).fetchall()
        items=[]
        for row in rows:
            events=[("applied" if row["kind"]=="operation" else "opened",row["created_at"])]
            if row["updated_at"]!=row["created_at"]:
                events.append((row["status"],row["updated_at"]))
            matches=[{"event":status,"at":at} for status,at in events
                     if (not start or at[:10]>=start) and (not end or at[:10]<=end)]
            items.append({**dict(row),"actions":json.loads(row["actions"]),"events_in_range":matches})
        return {"items":items}

    def latest_card(self,session):
        """提供会话中真实存在的最近操作卡；完整内容仍可通过草案与回执工具读取。"""
        with self._db() as db:
            row=db.execute("""SELECT d.id,d.revision,d.status,d.updated_at,o.status operation_status,
                json_array_length(d.actions) action_count FROM drafts d
                LEFT JOIN operations o ON o.id=d.operation_id WHERE d.session=?
                ORDER BY d.updated_at DESC LIMIT 1""",(session,)).fetchone()
        return dict(row) if row else None

    def pending_cards(self,session,keyword=""):
        with self._db() as db:
            params = {"session": session, "q": keyword}
            rows = db.execute(f"""
                SELECT id, revision, actions, updated_at FROM drafts AS history
                WHERE session = :session AND status = 'open' AND {_HISTORY_MATCH}
                ORDER BY updated_at DESC LIMIT 13
            """, params).fetchall()
            last = db.execute(f"""
                SELECT history.id,history.status,history.actions,history.updated_at,
                       o.status AS operation_status,o.undone_at
                FROM drafts AS history LEFT JOIN operations AS o ON history.operation_id = o.id
                WHERE history.session = :session AND history.status != 'open' AND {_HISTORY_MATCH}
                ORDER BY history.updated_at DESC LIMIT 1
            """, params).fetchone() if not rows else None
        return {"items":[{**dict(r),"actions":json.loads(r["actions"])} for r in rows[:12]],
                "more":len(rows)>12,"last_closed":{**dict(last),"actions":json.loads(last["actions"])} if last else None}

    def query(self, kind, start="", end=""):
        try:
            if kind not in KINDS:
                raise ValueError("查询类型应为 tasks、logs、reminders 或 reviews。")
            start, end = _date(start), _date(end)
            if start and end and start > end:
                raise ValueError("开始日期不能晚于结束日期。")
            with self._db() as db:
                items = [
                    item for item in self._items(db, kind)
                    if (not start or start <= item["date"]) and (not end or item["date"] <= end)
                    and (item["date"] or not (start or end))
                ]
            result = {"status": "ok", "kind": kind, "items": items, kind: items}
            if kind == "logs":
                result.update(_log_totals(items))
            return result
        except ValueError as exc:
            return _error(exc)

    @staticmethod
    def _resolve(db, table, identifier, kind=""):
        if not isinstance(identifier, str) or not re.fullmatch(r"[0-9a-fA-F]{1,32}", identifier):
            raise ValueError("请使用列表中的编号或编号前缀。")
        if table == "records":
            rows = db.execute(
                "SELECT * FROM records WHERE id LIKE ? AND kind = ? AND payload IS NOT NULL LIMIT 2",
                (identifier + "%", kind),
            ).fetchall()
        else:
            rows = db.execute(f"SELECT * FROM {table} WHERE id LIKE ? LIMIT 2", (identifier + "%",)).fetchall()
        if len(rows) != 1:
            raise ValueError("编号有多条匹配，请提供更完整的编号。" if rows else "找不到对应记录，请核对编号。")
        return rows[0]

    def _prepare(self, db, actions, now):
        normalized, changes, touched = [], [], set()
        today, stamp = now.date().isoformat(), _stamp(now)
        for raw in actions:
            if not isinstance(raw, dict):
                raise ValueError("每个动作必须是对象。")
            action_type = raw.get("type", raw.get("kind"))
            if not isinstance(action_type, str) or action_type not in ACTION_FIELDS:
                name = (
                    f" {action_type} " if isinstance(action_type, str)
                    and re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]{0,63}", action_type) else ""
                )
                supported = "、".join(ACTION_FIELDS)
                raise ValueError(f"动作类型{name}不受支持。可用动作：{supported}。")
            supported_fields = ACTION_FIELDS[action_type]
            unknown_fields = raw.keys() - {"type", "kind"} - supported_fields
            if unknown_fields:
                unknown = "、".join(sorted(map(repr, unknown_fields)))
                supported = "、".join(sorted(supported_fields))
                raise ValueError(f"{action_type} 含有不支持的字段 {unknown}。支持的动作字段：{supported}。")
            if raw.get("kind", action_type) != action_type:
                raise ValueError("同一动作的 type 与 kind 需要一致，可以只填写 type。")
            missing=set(REQUIRED_FIELDS[action_type])-raw.keys()
            if missing:
                raise ValueError(f"{action_type} 缺少必填字段：{'、'.join(sorted(missing))}。")

            action = {"type": action_type}
            before, version = None, None
            if action_type in EDIT_KINDS:
                kind = EDIT_KINDS[action_type]
                row = self._resolve(db, "records", raw.get("id"), kind)
                identifier, version = row["id"], row["version"]
                before = json.loads(row["payload"])
                action["id"] = identifier
                after = dict(before)
            else:
                identifier = uuid4().hex
                after = {"id": identifier, "created_at": stamp}

            if action_type == "add_task":
                kind = "tasks"
                action.update(title=_text(raw.get("title"), "任务标题"), date=_date(raw.get("date", today)),
                              time=_time(raw.get("time", "")), notes=_text(raw.get("notes", ""), "备注", required=False))
                after["status"] = "pending"
            elif action_type == "update_task":
                if "title" in raw:
                    action["title"] = _text(raw["title"], "任务标题")
                if "date" in raw:
                    action["date"] = _date(raw["date"])
                if "time" in raw:
                    action["time"] = _time(raw["time"])
                if "notes" in raw:
                    action["notes"] = _text(raw["notes"], "备注", required=False)
                if "status" in raw:
                    if raw["status"] not in TASK_STATUSES:
                        raise ValueError("任务状态应为 pending 或 done。")
                    action["status"] = raw["status"]
                if len(action) == 2:
                    raise ValueError("没有指定要修改的任务字段。")
            elif action_type in ("delete_task", "delete_log"):
                after = None
            elif action_type in ("log_time", "update_log"):
                kind = "logs"
                action.update(_log_fields(raw, before, today))
            elif action_type == "add_reminder":
                kind = "reminders"
                action.update(title=_text(raw.get("title"), "提醒标题"), date=_date(raw.get("date", ""), required=True),
                              time=_time(raw.get("time", ""), required=True))
                after.update(status="pending", sent_at="", late=False)
            elif action_type == "cancel_reminder":
                if before["status"] != "pending":
                    raise ValueError("只有等待发送的提醒可以取消。")
                after["status"] = "cancelled"
            else:
                kind = "reviews"
                action.update(date=_date(raw.get("date", today), required=True),
                              summary=_text(raw.get("summary"), "复盘内容", limit=5000))

            if after is not None:
                after.update({key: value for key, value in action.items() if key not in ("id", "type")})
                if kind == "tasks" and after["time"] and not after["date"]:
                    raise ValueError("填写任务时间时需要计划日期。")
            if identifier in touched:
                raise ValueError("同一批动作中对同一条记录的修改请合并。")
            touched.add(identifier)
            normalized.append(action)
            changes.append({"id": identifier, "kind": kind, "before": before, "after": after, "version": version})
        return normalized, changes

    @staticmethod
    def _write_changes(db, changes, operation_id, *, undo=False):
        for change in changes:
            row = db.execute("SELECT version FROM records WHERE id = ?", (change["id"],)).fetchone()
            current = row["version"] if row else None
            if undo:
                # Restore the previous operation's place in the undo order with a fresh revision.
                current_operation = (current or "").partition(":")[0]
                previous_operation = (change["version"] or "").partition(":")[0]
                matches = current_operation == operation_id
                version = f"{previous_operation}:{uuid4().hex}"
            else:
                matches = current == change["version"]
                version = operation_id
            if not matches:
                raise ValueError("相关记录已经变更，请先查看最新记录。")
            payload = change["before"] if undo else change["after"]
            db.execute(
                "INSERT INTO records VALUES (?, ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, version = excluded.version",
                (change["id"], change["kind"], _json(payload) if payload is not None else None, version),
            )

    def _apply(self, db, draft_id, actions, changes, stamp):
        identifier = uuid4().hex
        self._write_changes(db, changes, identifier)
        db.execute(
            "INSERT INTO operations (id, draft_id, actions, changes, status, created_at) VALUES (?, ?, ?, ?, 'applied', ?)",
            (identifier, draft_id, _json(actions), _json(changes), stamp),
        )
        return identifier

    @staticmethod
    def _applied(db, identifier):
        row = db.execute("SELECT * FROM operations WHERE id = ?", (identifier,)).fetchone()
        status = row["status"]
        return {
            "status": status,
            "message": "已写入本地记录。" if status == "applied" else "该操作已撤销。",
            "operation": _public(row),
        }

    def _draft_response(self, db, draft):
        if draft["status"] == "applied":
            result = self._applied(db, draft["operation_id"])
        elif draft["status"] == "rejected":
            result = {"status": "rejected", "message": "草案已拒绝。"}
        else:
            result = {"status": "draft", "message": "草案已保存，等待确认。"}
        return {**result, "draft": _public(draft)}

    def propose(self, session, source, actions, request_id, draft_id=""):
        try:
            session = _text(session, "会话编号")
            source = _text(source, "原始请求", limit=20000)
            request_id = _text(request_id, "请求编号")
            if not isinstance(draft_id, str):
                raise ValueError("草案编号需要文本。")
            if not isinstance(actions, list) or not 1 <= len(actions) <= MAX_ACTIONS:
                raise ValueError(f"每份草案可包含 1 至 {MAX_ACTIONS} 个动作。")
            fingerprint = _json([source, actions, draft_id])
            with self._db(write=True) as db:
                replay = db.execute(
                    "SELECT * FROM requests WHERE session = ? AND request_id = ?", (session, request_id),
                ).fetchone()
                if replay:
                    if replay["fingerprint"] != fingerprint:
                        raise ValueError("该请求编号已用于其他内容。")
                    receipt = json.loads(replay["response"])
                    if "draft" in receipt:
                        draft = self._resolve(db, "drafts", receipt["draft"]["id"])
                        return self._draft_response(db, draft)
                    return self._applied(db, receipt["operation"]["id"])

                now = datetime.now()
                stamp = _stamp(now)
                actions, changes = self._prepare(db, actions, now)
                if not draft_id and _direct_log(source, actions, now.date().isoformat()):
                    identifier = self._apply(db, "", actions, changes, stamp)
                    result = self._applied(db, identifier)
                else:
                    if draft_id:
                        draft = self._resolve(db, "drafts", draft_id)
                        if draft["session"] != session or draft["status"] != "open":
                            raise ValueError("只能修改当前会话中等待确认的草案。")
                        identifier = draft["id"]
                        db.execute(
                            "UPDATE drafts SET source = ?, revision = revision + 1, actions = ?, changes = ?, updated_at = ? WHERE id = ?",
                            (source, _json(actions), _json(changes), stamp, identifier),
                        )
                    else:
                        identifier = uuid4().hex
                        db.execute(
                            "INSERT INTO drafts (id, session, source, revision, actions, changes, status, created_at, updated_at) "
                            "VALUES (?, ?, ?, 1, ?, ?, 'open', ?, ?)",
                            (identifier, session, source, _json(actions), _json(changes), stamp, stamp),
                        )
                    draft = self._resolve(db, "drafts", identifier)
                    result = self._draft_response(db, draft)
                db.execute("INSERT INTO requests VALUES (?, ?, ?, ?)", (session, request_id, fingerprint, _json(result)))
                return result
        except (ValueError, TypeError) as exc:
            return _error(exc)

    def decide(self, draft_id, decision, revision):
        try:
            if decision not in ("confirm", "reject") or type(revision) is not int:
                raise ValueError("请选择确认或拒绝，并提供草案版本。")
            with self._db(write=True) as db:
                draft = self._resolve(db, "drafts", draft_id)
                if revision != draft["revision"]:
                    raise ValueError("草案已更新，请重新查看后再操作。")
                status = "applied" if decision == "confirm" else "rejected"
                if draft["status"] not in ("open", status):
                    raise ValueError("这份草案已经处理。")
                if draft["status"] == "open":
                    stamp = _stamp(datetime.now())
                    operation_id = ""
                    if status == "applied":
                        operation_id = self._apply(
                            db, draft["id"], json.loads(draft["actions"]), json.loads(draft["changes"]), stamp,
                        )
                    db.execute(
                        "UPDATE drafts SET status = ?, operation_id = ?, updated_at = ? WHERE id = ?",
                        (status, operation_id, stamp, draft["id"]),
                    )
                    draft = self._resolve(db, "drafts", draft["id"])
                return self._draft_response(db, draft)
        except ValueError as exc:
            return _error(exc)

    def undo(self, operation_id):
        try:
            with self._db(write=True) as db:
                operation = self._resolve(db, "operations", operation_id)
                if operation["status"] == "applied":
                    self._write_changes(db, json.loads(operation["changes"]), operation["id"], undo=True)
                    db.execute(
                        "UPDATE operations SET status = 'undone', undone_at = ? WHERE id = ?",
                        (_stamp(datetime.now()), operation["id"]),
                    )
                return self._applied(db, operation["id"])
        except ValueError as exc:
            return _error(exc)

    def deliver_reminder(self, identifier, now, started, send):
        with self._db(write=True) as db:
            row = db.execute("SELECT payload FROM records WHERE id = ? AND kind = 'reminders'", (identifier,)).fetchone()
            if not row or not row["payload"]:
                return False
            reminder = json.loads(row["payload"])
            due = datetime.fromisoformat(reminder["date"] + "T" + reminder["time"])
            if reminder["status"] != "pending" or due > now:
                return False
            late = due < started or now - due > timedelta(minutes=1)
            send(reminder, late)
            reminder.update(status="sent", sent_at=_stamp(now), late=late)
            db.execute("UPDATE records SET payload = ?, version = ? WHERE id = ?", (_json(reminder), uuid4().hex, identifier))
            return True
