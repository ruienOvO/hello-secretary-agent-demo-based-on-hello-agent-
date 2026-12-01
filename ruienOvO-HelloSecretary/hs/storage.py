"""会话、原文与运行记录。业务数据和知识库由各自的组件维护。"""
import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime
from uuid import uuid4
from .settings import hide_secrets

def dump(value):
    return json.dumps(value, ensure_ascii=False, default=str)

@contextmanager
def connect(path):
    with closing(sqlite3.connect(path, timeout=15)) as db:
        db.row_factory = sqlite3.Row
        with db:
            yield db

class History:
    def __init__(self, directory):
        directory.mkdir(parents=True, exist_ok=True)
        self.path = directory / "chat.sqlite"
        with connect(self.path) as db:
            db.executescript("""
            CREATE TABLE IF NOT EXISTS turns(id INTEGER PRIMARY KEY,session TEXT,role TEXT,content TEXT,run_id TEXT);
            CREATE INDEX IF NOT EXISTS by_session ON turns(session,id);
            CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, session TEXT, request_id TEXT, message TEXT,
              status TEXT, answer TEXT DEFAULT '', started TEXT, UNIQUE(session,request_id));
            CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,run_id TEXT,data TEXT);
            CREATE INDEX IF NOT EXISTS events_by_run ON events(run_id);
            CREATE INDEX IF NOT EXISTS events_by_call ON events(run_id,json_extract(data,'$.call_id'),id);
            CREATE INDEX IF NOT EXISTS call_starts ON events(id) WHERE json_extract(data,'$.type') IN ('model_input','web_request','embedding_input','embedding');
            CREATE TABLE IF NOT EXISTS prompts(run_id TEXT PRIMARY KEY,rendered TEXT);
            CREATE TABLE IF NOT EXISTS summaries(session TEXT,mode TEXT,through_id INTEGER,content TEXT,
              PRIMARY KEY(session, mode));
            """)

    def begin(self,session,request_id,message):
        message=hide_secrets(message)
        with connect(self.path) as db:
            db.execute("BEGIN IMMEDIATE")
            row=db.execute("SELECT * FROM runs WHERE session=? AND request_id=?",(session,request_id)).fetchone()
            if row:
                if hide_secrets(row["message"]) != message: raise ValueError("请求编号已用于另一条消息")
                return dict(row),False
            rid=uuid4().hex
            db.execute("INSERT INTO runs(id,session,request_id,message,status,started) VALUES(?,?,?,?,'running',?)",(rid,session,request_id,message,datetime.now().isoformat()))
            db.execute("INSERT INTO turns(session,role,content,run_id) VALUES(?,'user',?,?)",(session,message,rid))
            return {"id":rid},True

    def finish(self,rid,session,status,answer):
        answer=hide_secrets(answer)
        with connect(self.path) as db:
            db.execute("UPDATE runs SET status=?,answer=? WHERE id=?",(status,answer,rid))
            if status=="done":
                db.execute("INSERT INTO turns(session,role,content,run_id) VALUES(?,'assistant',?,?)",(session,answer,rid))

    def event(self,rid,kind,**fields):
        if kind=="model_output" and fields.get("output_format")=="stream":
            assembled=dump([fields.get("content"),fields.get("tool_calls")])
            if hide_secrets(assembled)!=assembled:
                # A credential can straddle several SSE deltas. Keep the sanitized assembled result.
                fields.pop("response",None)
                fields.pop("output_format",None)
        with connect(self.path) as db:
            data=hide_secrets({"type":kind,"at":datetime.now().astimezone().isoformat(),**fields})
            db.execute("INSERT INTO events(run_id,data) VALUES(?,?)",(rid,dump(data)))

    def trace(self,rid):
        with connect(self.path) as db:
            row=db.execute("SELECT * FROM runs WHERE id=?",(rid,)).fetchone()
            if not row: raise KeyError(rid)
            return hide_secrets({**dict(row),"events":[json.loads(x[0]) for x in db.execute("SELECT data FROM events WHERE run_id=? ORDER BY id",(rid,))]})

    def sessions(self):
        with connect(self.path) as db:
            return [{"id":r["id"],"title":hide_secrets(r["content"])[:36]} for r in db.execute("""SELECT t.session id,t.content FROM turns t
                JOIN (SELECT session,min(id) first,max(id) last FROM turns GROUP BY session) s ON t.id=s.first ORDER BY s.last DESC""")]

    def link_receipts(self, sources, business_path):
        """Attach current business receipts to retrieved quotes without rewriting the original chat."""
        if not sources: return sources
        by_id={row["id"]:row for row in sources}
        with connect(self.path) as db:
            db.execute("ATTACH DATABASE ? AS business",(str(business_path.resolve()),))
            hits=db.execute(f"""WITH proposals AS (
                    SELECT t.id,t.session,CASE WHEN json_valid(json_extract(e.data,'$.details.result'))
                        THEN json_extract(e.data,'$.details.result') ELSE '{{}}' END AS receipt
                    FROM turns t JOIN events e ON e.run_id=t.run_id
                    WHERE t.id IN ({','.join('?' for _ in by_id)}) AND json_extract(e.data,'$.type')='tool_call_finish'
                      AND json_extract(e.data,'$.details.name')='propose'
                )
                SELECT p.id AS message_id,d.id AS draft_id,d.status AS draft_status,
                       json_extract(p.receipt,'$.draft.revision') AS quoted_revision,d.revision AS current_revision,
                       o.id AS operation_id,o.status AS operation_status,d.actions
                FROM proposals p
                LEFT JOIN business.drafts d ON d.id=json_extract(p.receipt,'$.draft.id') AND d.session=p.session
                LEFT JOIN business.operations o ON o.id=coalesce(nullif(d.operation_id,''),json_extract(p.receipt,'$.operation.id'))
                """,tuple(by_id))
            for hit in hits:
                receipt={k:hit[k] for k in ("draft_id","draft_status","quoted_revision","current_revision","operation_id","operation_status") if hit[k] is not None}
                if hit["quoted_revision"]!=hit["current_revision"] and hit["actions"]:
                    receipt["current_actions"]=json.loads(hit["actions"])
                if receipt: by_id[hit["message_id"]]["current_receipt"]=receipt
        return sources

    def proposal_runs(self):
        """Find replies with a recorded proposal for a specific draft revision or operation."""
        drafts, operations = {}, {}
        with connect(self.path) as db:
            events = db.execute("""
                SELECT t.session, t.run_id, json_extract(e.data,'$.details.result') AS receipt
                FROM turns t JOIN events e ON e.run_id=t.run_id
                WHERE t.role='assistant' AND json_extract(e.data,'$.type')='tool_call_finish'
                    AND json_extract(e.data,'$.details.name')='propose'
                ORDER BY t.id, e.id
            """)
            for event in events:
                try:
                    receipt = json.loads(event["receipt"])
                except (TypeError, ValueError):
                    continue
                if not isinstance(receipt, dict):
                    continue
                session, run_id = event["session"], event["run_id"]
                status, draft, operation = receipt.get("status"), receipt.get("draft"), receipt.get("operation")
                if status == "draft" and isinstance(draft, dict) and draft.get("session") == session:
                    draft_id, revision = draft.get("id"), draft.get("revision")
                    if isinstance(draft_id, str) and type(revision) is int:
                        drafts[session, draft_id, revision] = run_id
                elif status in ("applied", "undone") and isinstance(operation, dict) and not operation.get("draft_id"):
                    operation_id = operation.get("id")
                    if isinstance(operation_id, str):
                        previous = operations.get(operation_id, (session, run_id))
                        operations[operation_id] = (session, run_id) if previous and previous[0] == session else None
        return drafts, operations

    def turns(self,session):
        with connect(self.path) as db:
            return hide_secrets([dict(r) for r in db.execute("""SELECT t.id,t.role,t.content,t.run_id,r.started created_at
                FROM turns t LEFT JOIN runs r ON t.run_id=r.id WHERE t.session=? ORDER BY t.id""",(session,))])

    def rendered(self,session,run_ids=None):
        with connect(self.path) as db:
            sql="SELECT p.run_id,p.rendered FROM prompts p JOIN runs r ON p.run_id=r.id WHERE r.session=?"
            args=[session]
            if run_ids is not None:
                ids=list(set(run_ids))
                if not ids: return {}
                sql+=" AND p.run_id IN ("+",".join("?" for _ in ids)+")"
                args.extend(ids)
            return hide_secrets(dict(db.execute(sql,args)))

    def page(self,session,before=None,limit=60):
        sql="""SELECT t.id,t.role,t.content,t.run_id,r.started created_at
               FROM turns t LEFT JOIN runs r ON r.id=t.run_id WHERE t.session=?"""
        args=[session]
        if before is not None:
            sql+=" AND t.id<?"
            args.append(before)
        with connect(self.path) as db:
            rows=db.execute(sql+" ORDER BY t.id DESC LIMIT ?",(*args,limit+1)).fetchall()
        page=[dict(row) for row in reversed(rows[:limit])]
        return {"messages":hide_secrets(page),"previous":page[0]["id"] if len(rows)>limit else None}

    def source(self,ident):
        with connect(self.path) as db:
            row=db.execute("""SELECT role,content,started FROM turns t
                LEFT JOIN runs r ON t.run_id=r.id WHERE t.id=?""",(ident,)).fetchone()
        if row is None: raise KeyError(ident)
        speaker="你" if row["role"]=="user" else "小序"
        return {"source_id":f"message:{ident}","source":"历史消息","active":True,
                "citation":f"消息 {ident} · {speaker} · {str(row['started'] or '')[:16]}","content":hide_secrets(row["content"])}

    def remember_prompt(self,rid,prompt):
        with connect(self.path) as db:
            db.execute("INSERT OR REPLACE INTO prompts VALUES(?,?)",(rid,hide_secrets(prompt)))

    def checkpoint(self,session,mode,through=0,content=""):
        with connect(self.path) as db:
            if through: db.execute("INSERT OR REPLACE INTO summaries VALUES(?,?,?,?)",(session,mode,through,content))
            row=db.execute("SELECT through_id,content FROM summaries WHERE session=? AND mode=?",(session,mode)).fetchone()
            return tuple(row) if row else (0,"")

