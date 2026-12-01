from hs.business import Business

def test_created_then_undone_another_day(tmp_path):
    app=Business(tmp_path)
    receipt=app.propose("历史","记一下，读书用了45分钟。",[{"type":"log_time","subject":"读书","minutes":45}],"q")
    oid=receipt["operation"]["id"]
    app.undo(oid)
    with app._db(write=True) as db:
        db.execute("UPDATE operations SET created_at=?,undone_at=? WHERE id=?",
                   ("2026-05-02T21:00","2026-05-03T08:00",oid))
    a=app.receipts("读书","2026-05-02","2026-05-02")["items"][0]
    b=app.receipts("读书","2026-05-03","2026-05-03")["items"][0]
    assert a["status"]=="undone"
    assert [e["event"] for e in a["events_in_range"]]==["applied"]
    assert [e["event"] for e in b["events_in_range"]]==["undone"]

