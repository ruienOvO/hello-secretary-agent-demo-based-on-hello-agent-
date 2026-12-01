import asyncio
import json

import httpx
from fastapi.testclient import TestClient

from hs import settings
from hs.api import create_app
from hs.calls import call_detail, calls_page
from hs.provider import CallRecording
from hs.storage import History, connect


def test_calls_pair_by_run_and_call_and_keep_legacy_rows(tmp_path):
    history=History(tmp_path)
    a,_=history.begin("A","request","first")
    b,_=history.begin("B","request","second")
    for run in (a,b):
        history.event(run["id"],"model_input",call_id="same",role="主秘书",request={"model":"example","messages":[]})
    history.event(a["id"],"web_request",call_id="w",request={"model":"example","input":"question"})
    history.event(b["id"],"call_error",call_id="same",error="network error")
    history.event(a["id"],"model_output",call_id="same",content="完整正文",tool_calls=[],usage={"total_tokens":100})
    history.event(a["id"],"web_result",call_id="w",response={"output":["item"]},usd=0.1)
    history.event(b["id"],"embedding_input",call_id="e",request={"model":"vector","input":["x"]})
    history.event(b["id"],"embedding",call_id="e",request={"model":"vector","input":["x"]},response={"data":[{"embedding":[0.3]}]})
    with connect(history.path) as db:
        db.execute("INSERT INTO events(run_id,data) VALUES(?,?)",(a["id"],json.dumps({"type":"embedding","request":{"model":"vector"},"usage":{}})))
    first=calls_page(history.path,None,2)
    second=calls_page(history.path,first["previous"],10)
    rows=first["calls"]+second["calls"]
    details=[call_detail(history.path,row["id"]) for row in rows]
    assert len(rows)==5 and len({row["id"] for row in rows})==5 and second["previous"] is None
    assert not any("request" in row or "response" in row for row in rows)
    assert details[0]["output_format"]=="unavailable" and rows[0]["time_precision"]=="run"
    assert details[1]["response"]["data"][0]["embedding"]==[0.3]
    assert details[2]["response"]=={"output":["item"]}
    assert details[3]["status"]=="error" and details[3]["error"]=="network error"
    assert details[4]["output_format"]=="recorded" and details[4]["response"]["content"]=="完整正文"


def test_stream_capture_keeps_payload_and_all_chunks():
    class Stream(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b'data: {"text": "one"}\n\n'
            yield b'data: [DONE]\n\n'
    async def check():
        async def serve(request):
            return httpx.Response(200,headers={"content-type":"text/event-stream"},stream=Stream())
        capture=CallRecording()
        async with httpx.AsyncClient(transport=httpx.MockTransport(serve),event_hooks={"response":[capture.observe]}) as client:
            async with client.stream("POST","https://example.invalid/test",json={"model":"example"}) as response:
                assert await response.aread()==b'data: {"text": "one"}\n\ndata: [DONE]\n\n'
        fields=capture.fields({})
        assert fields["response"]=='data: {"text": "one"}\n\ndata: [DONE]\n\n'
        assert fields["sent_request"]=={"model":"example"} and fields["output_format"]=="stream"
    asyncio.run(check())


def test_saved_key_is_external_and_never_returned(tmp_path,monkeypatch):
    monkeypatch.setattr(settings,"ROOT",tmp_path/"project")
    monkeypatch.setenv("HELLOSECRETARY_CONFIG_DIR",str(tmp_path/"profile"))
    monkeypatch.delenv("HELLOSECRETARY_OPENAI_API_KEY",raising=False)
    monkeypatch.delenv("HELLOSECRETARY_USE_CHAPTER7",raising=False)
    sentinel="local-qa-credential-only"
    with TestClient(create_app(tmp_path/"data"),base_url="http://localhost") as client:
        route="/api/settings/openai-key"
        assert client.get(route).json()["source"]=="none"
        stored=client.put(route,json={"api_key":sentinel})
        assert stored.json()=={"configured":True,"source":"saved","has_saved":True}
        assert settings.key()==sentinel and settings.key_file().is_file()
        if settings.os.name=="nt": assert sentinel.encode() not in settings.key_file().read_bytes()
        state=client.get("/api/state")
        assert state.json()["configured"] and sentinel not in state.text and sentinel not in client.get(route).text
        assert client.put(route,json={"api_key":" "}).status_code==400
        invalid=client.put(route,json={"api_key":{"value":sentinel}})
        assert invalid.status_code==422 and sentinel not in invalid.text
        assert settings.key()==sentinel
        monkeypatch.setenv("HELLOSECRETARY_OPENAI_API_KEY","external-source")
        assert client.delete(route).json()=={"configured":True,"source":"environment","has_saved":False}
        assert not settings.key_file().exists() and settings.key()=="external-source"


def test_trace_redacts_saved_credentials_even_when_streamed_in_pieces(tmp_path,monkeypatch):
    monkeypatch.setenv("HELLOSECRETARY_CONFIG_DIR",str(tmp_path/"profile"))
    secret="public-qa-sentinel-value"
    monkeypatch.setenv("HELLOSECRETARY_OPENAI_API_KEY",secret)
    history=History(tmp_path/"data")
    run,_=history.begin("qa","one","test")
    history.event(run["id"],"model_input",call_id="x",request={"model":"test","input":secret})
    history.event(run["id"],"model_output",call_id="x",content=secret,tool_calls=[],output_format="stream",
                  response="data: public-qa-sentinel\n\ndata: -value")
    row=calls_page(history.path,None,10)["calls"][0]
    detail=call_detail(history.path,row["id"])
    assert detail["output_format"]=="recorded" and secret not in json.dumps(detail)
    with connect(history.path) as db:
        assert all("public-qa-sentinel" not in r[0] for r in db.execute("SELECT data FROM events"))
        db.execute("UPDATE turns SET content=? WHERE session='qa'",("historical message " + secret,))
    assert "public-qa" not in history.sessions()[0]["title"]
