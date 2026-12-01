"""Browse individual provider calls in the existing per-run trace, including older event formats."""
import json

from .storage import connect
from .settings import hide_secrets


KINDS = {"model_input": "model", "web_request": "web", "embedding_input": "embedding", "embedding": "embedding"}


def _query(db, event_id=None, before=None, limit=30):
    # Only legacy embeddings have no separate request event. Never put full payloads in a listing.
    where = """json_extract(i.data,'$.type') IN ('model_input','web_request','embedding_input','embedding')
               AND (json_extract(i.data,'$.type')!='embedding' OR json_extract(i.data,'$.call_id') IS NULL)"""
    args = []
    if event_id is not None:
        where += " AND i.id=?"
        args.append(event_id)
    elif before is not None:
        where += " AND i.id<?"
        args.append(before)
    detail = ",i.data input_event,o.data output_event" if event_id is not None else ""
    return db.execute(f"""WITH page AS (
        SELECT i.id FROM events i WHERE {where} ORDER BY i.id DESC LIMIT ?
    )
    SELECT i.id,i.run_id,r.session,r.status run_status,r.started,
           json_extract(i.data,'$.type') input_type,json_extract(o.data,'$.type') output_type,
           json_extract(i.data,'$.at') call_time,json_extract(i.data,'$.role') role,
           json_extract(i.data,'$.request.model') model,
           coalesce(json_extract(o.data,'$.error'),
              CASE WHEN json_extract(o.data,'$.response.status') IN ('failed','incomplete','cancelled')
                   THEN json_extract(o.data,'$.response.status') END) call_error {detail}
    FROM page JOIN events i ON page.id=i.id JOIN runs r ON r.id=i.run_id
    LEFT JOIN events o ON o.id=(
      SELECT last.id FROM events last
      WHERE last.run_id=i.run_id AND json_extract(last.data,'$.call_id')=json_extract(i.data,'$.call_id')
        AND last.id>i.id AND json_extract(last.data,'$.type') IN ('model_output','web_result','embedding','call_error')
      ORDER BY last.id DESC LIMIT 1)
    ORDER BY i.id DESC""", (*args,limit)).fetchall()


def _summary(row):
    kind=KINDS[row["input_type"]]
    status=("error" if row["output_type"]=="call_error" or row["call_error"] else "completed" if row["output_type"] or row["input_type"]=="embedding"
            else "running" if row["run_status"]=="running" else "incomplete")
    return {"id":row["id"],"run_id":row["run_id"],"session":row["session"],"kind":kind,
            "role":row["role"] or {"embedding":"语义检索","web":"联网搜索","model":"模型"}[kind],
            "model":row["model"],"status":status,"created_at":row["call_time"] or row["started"],
            "time_precision":"call" if row["call_time"] else "run"}


def calls_page(path,before,limit):
    with connect(path) as db:
        rows=_query(db,before=before,limit=limit+1)
    items=[_summary(r) for r in rows[:limit]]
    return {"calls":items,"previous":items[-1]["id"] if len(rows)>limit else None}


def call_detail(path,ident):
    with connect(path) as db:
        rows=_query(db,event_id=ident,limit=1)
    if not rows: raise KeyError(ident)
    row=rows[0]
    start=hide_secrets(json.loads(row["input_event"]))
    end=hide_secrets(json.loads(row["output_event"] or "{}")) if start["type"]!="embedding" else start
    if "response" in end:
        response=end["response"]
        form=end.get("output_format","response")
    elif end.get("type")=="model_output":
        response={k:end[k] for k in ("content","tool_calls","usage") if k in end}
        form="recorded"
    else:
        response,form=None,"unavailable"
    return {**_summary(row),"request":end.get("sent_request",start["request"]),"response":response,
            "output_format":form,"error":end.get("error") or hide_secrets(row["call_error"]),"usage":end.get("usage") or
            (response.get("usage") if isinstance(response,dict) else None),"seconds":end.get("seconds"),
            "usd":end.get("usd"),"content":end.get("content"),"tool_calls":end.get("tool_calls")}
