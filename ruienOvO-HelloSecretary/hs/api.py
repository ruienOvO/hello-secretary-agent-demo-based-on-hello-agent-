import asyncio
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, File, HTTPException, UploadFile, Request, Query
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.responses import StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, SecretStr
from .agent import Secretary
from .reminders import ReminderService
from .settings import ROOT,data_dir,key_status,save_key
from .provider import Embeddings
from .storage import dump
from .calls import calls_page, call_detail

class Chat(BaseModel):
    session:str
    message:str
    request_id:str

class Draft(BaseModel):
    actions:list[dict]
    session:str="manual"
    request_id:str=""
    source:str=""

class Decision(BaseModel):
    revision:int

class OpenAIKey(BaseModel):
    api_key:SecretStr

def create_app(directory=None):
    secretary=Secretary(directory or data_dir())
    service=ReminderService(secretary.business)

    @asynccontextmanager
    async def lifespan(app):
        service.start()
        try: yield
        finally: service.stop()

    app=FastAPI(title="HelloSecretary",lifespan=lifespan)
    @app.exception_handler(RequestValidationError)
    async def validation_error(request,exc):
        if request.url.path=="/api/settings/openai-key":
            return JSONResponse({"detail":"请填写字符串形式的 API Key。"},status_code=422)
        return await request_validation_exception_handler(request,exc)
    app.add_middleware(TrustedHostMiddleware,allowed_hosts=["127.0.0.1","localhost","[::1]"])
    @app.middleware("http")
    async def local_web(request:Request,call_next):
        from urllib.parse import urlsplit
        origin=request.headers.get("origin")
        if request.method!="GET" and origin and urlsplit(origin).hostname not in ("localhost","127.0.0.1","[::1]","::1"):
            return JSONResponse({"detail":"仅允许本机页面访问"},status_code=403)
        return await call_next(request)

    @app.get("/api/state")
    def state(): return secretary.state()

    @app.get("/api/settings/openai-key")
    def read_key(): return key_status()

    def update_key(value):
        try: save_key(value)
        except ValueError as exc: raise HTTPException(400,str(exc)) from exc
        status=key_status()
        secretary.knowledge.embedding_provider=Embeddings() if status["configured"] else None
        return status

    @app.put("/api/settings/openai-key")
    def store_key(body:OpenAIKey): return update_key(body.api_key.get_secret_value())

    @app.delete("/api/settings/openai-key")
    def remove_key(): return update_key(None)

    @app.post("/api/chat")
    def chat(body:Chat):
        if not body.message.strip(): raise HTTPException(400,"消息不能为空")
        async def lines():
            async for event in secretary.stream(body.session,body.message.strip(),body.request_id):
                yield dump(event)+"\n"
        return StreamingResponse(lines(),media_type="application/x-ndjson",headers={"Cache-Control":"no-store"})

    @app.get("/api/sessions/{session}")
    def session(session:str, before:int|None=None, limit:int|None=Query(None,ge=1,le=200)):
        if limit is None and before is None: return {"messages":secretary.history.turns(session)}
        return secretary.history.page(session,before,limit or 60)

    @app.get("/api/runs/{run_id}")
    def run(run_id:str):
        try: return secretary.history.trace(run_id)
        except KeyError: raise HTTPException(404,"找不到运行记录")

    @app.get("/api/calls")
    def calls(before:int|None=Query(None,ge=1),limit:int=Query(30,ge=1,le=100)):
        return calls_page(secretary.history.path,before,limit)

    @app.get("/api/calls/{ident}")
    def call(ident:int):
        try: return call_detail(secretary.history.path,ident)
        except KeyError: raise HTTPException(404,"找不到调用记录")

    @app.post("/api/drafts")
    def propose(body:Draft):
        return secretary.business.propose(body.session,"手动创建操作卡",body.actions,body.request_id or uuid4().hex)

    @app.post("/api/drafts/{draft_id}/{decision}")
    def decide(draft_id:str,decision:str,body:Decision):
        if decision not in {"confirm","reject"}: raise HTTPException(400,"未知操作")
        return secretary.business.decide(draft_id,decision,body.revision)

    @app.post("/api/operations/{op_id}/undo")
    def undo(op_id:str): return secretary.business.undo(op_id)

    @app.post("/api/import")
    async def upload(file:UploadFile=File()):
        name=Path(file.filename or "文档.txt").name
        try:
            with tempfile.TemporaryDirectory() as scratch:
                path=Path(scratch)/name
                path.write_bytes(await file.read())
                return await asyncio.to_thread(secretary.knowledge.import_file,path,source=name)
        except ValueError as exc: raise HTTPException(400,str(exc))

    @app.get("/api/sources/{source_id}")
    def source(source_id:str):
        try:
            if source_id.startswith("message:"):
                return secretary.history.source(source_id[8:])
            return secretary.knowledge.read(source_id)
        except (KeyError,ValueError) as exc: raise HTTPException(404,str(exc))

    if (ROOT/"web/dist/index.html").exists():
        app.mount("/",StaticFiles(directory=ROOT/"web/dist",html=True))
    return app

