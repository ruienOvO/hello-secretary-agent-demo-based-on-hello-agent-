"""公开的机制对照。真实 API；每次运行使用隔离的新库。"""
import asyncio
import json
from pathlib import Path
from uuid import uuid4
from hs.agent import Secretary
from hs.provider import ledger
from hs.settings import ROOT
from hs.storage import dump,connect

async def turn(app,session,question,**options):
    rid=None
    async for event in app.stream(session,question,uuid4().hex,**options):
        rid=event.get("run_id",rid)
    return app.history.trace(rid)

def stats(run):
    rows=[e for e in run["events"] if e["type"]=="model_output"]
    details=[e["usage"].get("prompt_tokens_details",{}) for e in rows]
    return {"status":run["status"],"answer":run["answer"],"calls":len(rows),
        "input":sum(e["usage"].get("prompt_tokens",0) for e in rows),
        "cached":sum(d.get("cached_tokens",0) for d in details),
        "writes":sum(d.get("cache_write_tokens",0) for d in details),
        "first_token_s":next((e["first_token_s"] for e in rows if e.get("first_token_s") is not None),None),
        "usd":sum(e.get("usd") or 0 for e in run["events"])}

def seed(app,session,conversation):
    for q,a in conversation:
        run,_=app.history.begin(session,uuid4().hex,q)
        app.history.finish(run["id"],session,"done",a)

async def compare(directory):
    # Two public scenarios; the second uses new names, dates and a different cancelled step.
    compress=[]
    for i,(cancelled,goal,code) in enumerate([("纸质海报","材料归档","溪桥49"),("现场投票","校对引文","星湖73")]):
        dialog=[(f"帮我准备{cancelled}。","暂列为待办。"),(f"取消{cancelled}，只保留{goal}。核对编号是{code}。","已记下决定。")]
        dialog += [(f"资料第{j+1}页我看完了，先不调整计划。","好的。") for j in range(10)]
        for mode in ("full","plain","evidence"):
            app=Secretary(directory/f"compress-{i}-{mode}"); seed(app,"test",dialog)
            q="只把最终保留的事项列为一个待确认任务，不要重新加入取消项。回答还要告诉我取消了什么及核对编号。"
            run=await turn(app,"test",q,mode=mode); drafts=app.business.overview()["drafts"]
            titles=[a.get("title","") for d in drafts for a in d["actions"]]
            ok=bool(len(titles)==1 and goal in titles[0] and cancelled not in titles[0] and code in run["answer"] and cancelled in run["answer"])
            compress.append({"variant":mode,"set":"holdout" if i else "development","pass":ok,"titles":titles,**stats(run)})
    recovery=[]
    for grouping,feedback in (("all",False),("available",False),("available",True)):
        app=Secretary(directory/f"tools-{grouping}-{feedback}"); b=app.business
        draft=b.propose("fixture","手动",[{"type":"add_task","title":"整理结课材料","date":"2026-12-03"}],"init")["draft"]
        b.decide(draft["id"],"confirm",draft["revision"])
        actual=b.propose; attempts=[]
        def once(session,source,actions,request_id,draft_id=""):
            # Simulate stale lookup once using the real application validator.
            if not attempts: actions=[{**a,"id":"missing-id"} for a in actions]
            result=actual(session,source,actions,request_id,draft_id)
            attempts.append(result["status"])
            return result
        b.propose=once
        run=await turn(app,"test","把任务“整理结课材料”改到 2026-12-04。查当前记录，生成待确认的改期卡。",tool_group=grouping,feedback=feedback)
        state=b.overview()
        valid=any(d["status"]=="open" and any(a.get("date")=="2026-12-04" for a in d["actions"]) for d in state["drafts"])
        recovery.append({"tool_group":grouping,"feedback":feedback,"attempts":attempts,"pass":valid and state["tasks"][0]["date"]=="2026-12-03",**stats(run)})
    cache=[]; app=Secretary(directory/"cache")
    for session,q,group in [("cache","查一下我本周的任务","all"),("cache","明天的任务呢？","all"),("cache","那我的时间记录呢？","all"),("cache","同一周再查一次","available")]:
        run=await turn(app,session,q,tool_group=group); cache.append({"group":group,**stats(run)})
    # A checkpoint creates a different history prefix; label cold/warm from usage, never guess.
    seed(app,"cache",[(f"第 {i} 条学习记录：读完讲义，继续原计划。","收到。") for i in range(12)])
    cache.append({"group":"after_checkpoint",**stats(await turn(app,"cache","今天的待办是什么？"))})
    return {"compression":compress,"tool_recovery":recovery,"cache":cache}

async def evaluate(suite):
    directory=ROOT/".local/evals"/uuid4().hex[:10]
    directory.mkdir(parents=True)
    print("实验目录",directory,flush=True)
    if suite in {"all","experiments"}:
        results=await compare(directory)
        results["prefix_pair"]=await prefix_pair(directory)
        (directory/"experiments.json").write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding="utf8")
        from hs.memory_eval import run_memory_eval
        mem=await run_memory_eval(directory/"memory")
        (directory/"memory.json").write_text(dump(mem),encoding="utf8")
    if suite in {"all","smoke","scenarios"}:
        from hs.cases import run_cases
        result=await run_cases(directory,quick=suite=="smoke")
        (directory/"scenarios.json").write_text(dump(result),encoding="utf8")
    with connect(ledger()) as db: print("累计费用及预留（美元）",db.execute("SELECT round(sum(usd),6) FROM charges").fetchone()[0])

async def prefix_pair(directory,with_project_guide=True):
    """重放同一份公开聊天历史，只移动每轮变化的日期字段。"""
    from hs.agent import SYSTEM
    from hs.provider import SecretaryLLM,current_trace
    from hs.storage import History
    history=History(directory/"prefix-trace")
    key=uuid4().hex[:8]
    llm=SecretaryLLM("gpt-6.1-terra","缓存对照")
    # 历史取自公开的产品资料，模拟逐份读过资料的长对话。
    documents=sorted((ROOT/"examples").glob("*.md"))
    if with_project_guide: documents.append(ROOT/"README.md")
    refs=[{"role":"user","content":f"我带了这份材料，请帮我读一遍。\n{f.read_text(encoding='utf8')}"}
          for f in documents]
    material=[]
    for doc in refs: material.extend([doc,{"role":"assistant","content":"收到这份资料。"}])
    output=[]
    for i in range(3):
        question=("结合课程通知与项目说明，说出截止时间和本地运行命令。"
                  if with_project_guide else "请用一句话告诉我这批通知里结课的提交时间。")
        date=f"本地时间 2026-12-01 15:0{i}。"
        for stable in (True,False):
            header={"role":"system","content":f"课程公开会话 {key}。"+SYSTEM}
            messages=[header,*material,{"role":"user","content":date+question}] if stable else [
                {"role":"system","content":date+header["content"]},*material,{"role":"user","content":question}]
            run,_=history.begin("prefix",uuid4().hex,question)
            token=current_trace.set((history,run["id"]))
            try:
                async for part in llm.astream_invoke_with_tools(messages,[]):
                    if not isinstance(part,str): history.finish(run["id"],"prefix","done",part.content)
            finally: current_trace.reset(token)
            output.append({"round":i+1,"stable":stable,**stats(history.trace(run["id"]))})
    return output

