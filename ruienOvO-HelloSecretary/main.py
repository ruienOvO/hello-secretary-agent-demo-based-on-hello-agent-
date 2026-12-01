"""开发、演示和命令行共用一个 Secretary。"""
import argparse
import asyncio
import json
from pathlib import Path
from uuid import uuid4
from hs.settings import data_dir

def main():
    p=argparse.ArgumentParser(description="HelloSecretary · 单机个人秘书")
    sub=p.add_subparsers(dest="cmd",required=True)
    s=sub.add_parser("serve"); s.add_argument("--port",type=int,default=8765)
    c=sub.add_parser("chat"); c.add_argument("message"); c.add_argument("--session",default="cli")
    sub.add_parser("import").add_argument("file",type=Path)
    sub.add_parser("trace").add_argument("id")
    for name in ("confirm","reject"):
        d=sub.add_parser(name); d.add_argument("id"); d.add_argument("revision",type=int)
    sub.add_parser("undo").add_argument("id")
    sub.add_parser("demo",help="导入公开的示例资料和两条示例日程")
    e=sub.add_parser("eval"); e.add_argument("--suite",default="all",choices=["all","smoke","scenarios","experiments"])
    args=p.parse_args()
    if args.cmd=="serve":
        import uvicorn
        from hs.api import create_app
        uvicorn.run(create_app(),host="127.0.0.1",port=args.port)
        return
    if args.cmd=="eval":
        from evaluation import evaluate
        asyncio.run(evaluate(args.suite)); return
    from hs.agent import Secretary
    app=Secretary(data_dir())
    if args.cmd=="chat":
        async def chat():
            error=None
            async for event in app.stream(args.session,args.message,uuid4().hex):
                if event["type"]=="text": print(event["text"],end="",flush=True)
                elif event["type"]=="error": error=event["text"]
                elif event["type"]=="done": print("\n运行编号",event["run_id"])
            if error: raise SystemExit(error)
        asyncio.run(chat()); return
    if args.cmd=="demo":
        from datetime import date
        from hs.settings import ROOT
        today=date.today().isoformat()
        for doc in sorted((ROOT/"examples").glob("*.md")): app.knowledge.import_file(doc)
        actions=[{"type":"add_task","title":"核对课程通知","date":today,"time":"15:00"},
                 {"type":"log_time","subject":"整理课程资料","date":today,"minutes":25}]
        receipt=app.business.propose("demo","初始化公开演示资料",actions,"fixture-"+today)
        draft=receipt["draft"]
        out=app.business.decide(draft["id"],"confirm",draft["revision"])
    elif args.cmd=="import": out=app.knowledge.import_file(args.file)
    elif args.cmd=="trace": out=app.history.trace(args.id)
    elif args.cmd=="undo": out=app.business.undo(args.id)
    else: out=app.business.decide(args.id,args.cmd,args.revision)
    print(json.dumps(out,ensure_ascii=False,indent=2,default=str))

if __name__=="__main__": main()

