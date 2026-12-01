from hs.long_context import HISTORY_TOKENS, checkpoint_cut, read_history, rendered_history, token_count
from hs.storage import History
import asyncio
import pytest


def test_short_turns_fit_without_an_arbitrary_message_limit():
    rows=[{"role":("user","assistant")[i%2],"run_id":str(i//2),"content":"记下这次对话"} for i in range(400)]
    assert checkpoint_cut(rows)==0

def test_token_limit_includes_dense_inputs_under_260kb():
    from hs.provider import reserve
    dense="0 x"*75_000
    assert len(dense.encode())<260_000 and token_count(dense)>120_000
    with pytest.raises(ValueError,match="120,000"):
        reserve("gpt-6.1-terra",{"content":dense},64)


def test_archive_scope_and_exact_message(tmp_path):
    history = History(tmp_path)
    other, _ = history.begin("archive", "old", "霞影展的旧木箱要送到东门保管，联络人叫苏棋。")
    history.finish(other["id"], "archive", "done", "这次先记在旧物清单。")
    decoy, _ = history.begin("distractor", "same-person", "隔壁琴房的苏棋负责签收新灯架。")
    history.finish(decoy["id"], "distractor", "done", "已经记下。")
    history.begin("current", "active", "苏棋 木箱 保管 霞影展")
    row = history.turns("archive")[0]
    term = "霞影展 木箱 保管人 苏棋"
    assert not read_history(history, "current", "active", term, None, "session", 0)
    hits = read_history(history, "current", "active", term, None, "all", 0)
    assert row["id"] in {hit["id"] for hit in hits}
    assert "current" not in {hit["session"] for hit in hits}
    assert not read_history(history, "current", "active", "", row["id"], "session", 0)
    hit, = read_history(history, "current", "active", "", row["id"], "all", 0)
    assert hit["content"] == row["content"]
    assert hit["date"] == row["created_at"][:10]


def test_long_quote_offset(tmp_path):
    history = History(tmp_path)
    run, _ = history.begin("s", "old", "旧" * 1600 + "末尾原文")
    history.finish(run["id"], "s", "done", "已读。")
    message = history.turns("s")[0]
    first, = read_history(history, "s", "new", "", message["id"], "session", 0)
    last, = read_history(history, "s", "new", "", message["id"], "session", first["next_offset"])
    assert last["content"].removeprefix("…") == "末尾原文"
    assert last["total_chars"] == 1604


def test_tail_respects_budget_after_interruptions():
    rows = [{"id":i, "role":"user", "run_id":str(i), "content":"记录" * 1500} for i in range(38)]
    rows.extend(({"id":38, "role":"user", "run_id":"last", "content":"甲" * 4000},
                 {"id":39, "role":"assistant", "run_id":"last", "content":"乙" * 9000}))
    cut = checkpoint_cut(rows)
    assert cut > 0
    assert rows[cut-1]["run_id"] != rows[cut]["run_id"]
    assert sum(token_count(rendered_history(row))+6 for row in rows[cut:]) <= HISTORY_TOKENS
    rows.append({"id":40,"role":"user","run_id":"new","content":"接着说。"})
    assert checkpoint_cut(rows,rows[cut-1]["id"])==cut

def test_failed_checkpoint_keeps_unarchived_turns(tmp_path, monkeypatch):
    from hs.agent import Secretary
    from hs.long_context import CHECKPOINT_MODE
    from types import SimpleNamespace

    app=Secretary(tmp_path)
    rows=[]
    total=0
    while total<52_000:
        i=len(rows)
        row={"id":i+1,"run_id":str(i//2),"role":("user","assistant")[i%2],
             "content":f"观测记录 {i}："+("核对褐色托盘的螺纹直径。" * 30)}
        rows.append(row)
        total+=token_count(rendered_history(row))+6
    assert checkpoint_cut(rows)>0
    for response in [TimeoutError("超时"),""]:
        class Model:
            def __init__(self,*args):pass
            async def astream_invoke_with_tools(self,*args,**kwargs):
                if isinstance(response,Exception): raise response
                yield SimpleNamespace(content=response)
        monkeypatch.setattr("hs.agent.SecretaryLLM",Model)
        summary,visible=asyncio.run(app.context("公开测试","test","evidence",rows))
        assert not summary and visible==rows
        assert app.history.checkpoint("公开测试",CHECKPOINT_MODE)==(0,"")

def test_history_quote_reports_current_revision_and_undo(tmp_path):
    from hs.business import Business
    from hs.storage import History, dump

    h,b=History(tmp_path),Business(tmp_path)
    for session in ("exhibit","unrelated"):
        run,_=h.begin(session,"one","列个待办")
        h.finish(run["id"],session,"done","等你确认。")
    proposed=b.propose("exhibit","列个待办",[{"type":"add_task","title":"初稿"}],"one")
    draft=proposed["draft"]
    h.event(h.turns("exhibit")[0]["run_id"],"tool_call_finish",details={"name":"propose","result":dump(proposed)})
    # A manual card with the same identifiers and text did not originate in the unrelated chat.
    b.propose("unrelated","列个待办",[{"type":"add_task","title":"别的草案"}],"one")
    revised=b.propose("exhibit","改标题",[{"type":"add_task","title":"定稿"}],"two",draft["id"])["draft"]
    applied=b.decide(revised["id"],"confirm",revised["revision"])
    b.undo(applied["operation"]["id"])
    quote=h.turns("exhibit")[-1]
    original,other=h.link_receipts([quote,h.turns("unrelated")[-1]],b.path)
    assert original["content"]=="等你确认。"
    receipt=original["current_receipt"]
    assert (receipt["quoted_revision"],receipt["current_revision"])==(1,2)
    assert (receipt["draft_status"],receipt["operation_status"])==("applied","undone")
    assert receipt["current_actions"][0]["title"]=="定稿"
    assert "current_receipt" not in other
