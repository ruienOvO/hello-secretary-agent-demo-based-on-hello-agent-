"""固定虚构记忆上的关键词、语义和混合检索对照。"""

import asyncio
import json
from pathlib import Path
from statistics import mean
from tempfile import TemporaryDirectory
from time import perf_counter

from hello_agents.retrieval.evaluation import ranking_metrics

from .agent import generate
from .knowledge import Knowledge
from .provider import Embeddings, current_trace
from .settings import key


MODES = ("keyword", "semantic", "hybrid")
MODEL = "gpt-6.1-terra"
TOP_K = 3

FIXTURES = (
    ("study-hours", "每逢工作日我会在傍晚七点半整理当天的错题。", "preference", "2026-09-01", None, None),
    ("directory-old", "平时把课程资料放入「课程盒」文件夹。", "preference", "2026-09-01", None, None),
    ("directory-new", "课程资料现在存在「学习档案」文件夹。", "preference", "2026-11-01", None, "directory-old"),
    ("discussion-weekly", "平时线上讨论 20:00 开始。", "preference", "2026-09-01", None, None),
    ("discussion-once", "只有 11 月 12 日，当天线上讨论改在 21:15 开始。", "episode", "2026-11-12", "2026-11-12", None),
    ("delivery", "网购书籍默认送至宿舍楼下的快递柜。", "preference", "2026-09-01", None, None),
    ("guess", "猜测我可能把门禁卡和公交卡放在一起。", "inference", "2026-11-15", None, None),
)

CASES = (
    ("paraphrase", "周一至周五，通常何时复习做错的练习？", None, "study-hours", "七点半"),
    ("historical", "2026-10-15 那时我把课程资料存在哪个文件夹？", "2026-10-15", "directory-old", "课程盒"),
    ("one-off", "2026-11-12 的那一场线上讨论什么时候开始？", "2026-11-12", "discussion-once", "21:15"),
    ("unknown", "我自行车锁的密码是什么？", None, None, None),
)


class _EvalTrace:
    def __init__(self):
        self.events = []

    def event(self, run_id, kind, **fields):
        self.events.append({"case": run_id, "type": kind, **fields})


async def _answer(case, mode, retrieved, relevant, trace):
    case_id, question, as_of, _, expected = case
    evidence = [{field: row[field] for field in (
        "memory_id", "content", "effective_on", "expires_on", "uncertain",
    )} for row in retrieved]
    prompt = (
        "只用下列记忆回答问题。当天生效的临时安排优先于通常安排。"
        "猜测不算确认事实。没有足够相关证据时，返回空答案和空引用，并设置 unknown=true。"
        '仅输出 JSON 对象，格式 {"answer":"…","evidence":["memory_id"],"unknown":false}。'
        f"\n日期：{as_of or '当前'}\n问题：{question}\n记忆：{json.dumps(evidence, ensure_ascii=False)}"
    )
    token = current_trace.set((trace, f"{case_id}/{mode}"))
    started = perf_counter()
    try:
        raw = await generate(MODEL, "记忆评测", prompt)
    finally:
        current_trace.reset(token)
    try:
        result = json.loads(raw)
        cited = set(result["evidence"])
        answer = result["answer"]
        if expected:
            content_matches = expected in answer or (expected == "七点半" and "19:30" in answer)
            correct = result["unknown"] is False and content_matches and cited == set(relevant)
        else:
            correct = result["unknown"] is True and not answer and not cited
    except (ValueError, KeyError, TypeError):
        result, correct = None, False
    return {
        "response": raw, "parsed_answer": result, "answer_correct": correct,
        "answer_ms": round((perf_counter() - started) * 1000, 2),
    }


async def run_memory_eval(directory: Path) -> dict:
    """用真实受预算约束的模型评测。另建测试语料，不接触现有个人记录。"""
    if not key():
        raise ValueError("请配置 HELLOSECRETARY_OPENAI_API_KEY 后运行记忆评测。")
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    trace = _EvalTrace()
    work = []
    with TemporaryDirectory(prefix="memory-eval-", dir=directory) as scratch:
        knowledge = Knowledge(Path(scratch), Embeddings())
        ids = {}
        for label, content, kind, effective, expires, previous in FIXTURES:
            ids[label] = knowledge.remember(
                content, kind=kind, source="公开虚构评测样本", effective_on=effective,
                expires_on=expires, supersedes=ids.get(previous),
            )["memory_id"]
        for case in CASES:
            case_id, question, as_of, target, expected = case
            relevant = {ids[target]: 1} if target else {}
            for mode in MODES:
                started = perf_counter()
                token = current_trace.set((trace, f"{case_id}/{mode}"))
                try:
                    hits = await asyncio.to_thread(knowledge.recall, question, as_of=as_of, mode=mode, limit=TOP_K)
                finally:
                    current_trace.reset(token)
                ranking = [hit["memory_id"] for hit in hits]
                row = {
                    "id": case_id, "query": question, "mode": mode, "as_of": as_of,
                    "expected_answer": expected, "relevant": relevant, "retrieved": hits,
                    "retrieval_ms": round((perf_counter() - started) * 1000, 2),
                    **ranking_metrics(ranking, relevant, k=TOP_K),
                }
                work.append((row, case))

    async def assess(row, case, semaphore):
        async with semaphore:
            result = await _answer(case, row["mode"], row["retrieved"], row["relevant"], trace)
            return {**row, **result}

    semaphore = asyncio.Semaphore(3)
    cases = await asyncio.gather(*(assess(row, case, semaphore) for row, case in work))
    aggregates = {}
    for mode in MODES:
        rows = [row for row in cases if row["mode"] == mode]
        aggregates[mode] = {
            metric: mean(row[metric] for row in rows if row[metric] is not None)
            for metric in ("recall_at_k", "mrr_at_k", "ndcg_at_k", "answer_correct", "retrieval_ms", "answer_ms")
        }
    return {
        "model": MODEL, "embedding": Embeddings.model_id, "top_k": TOP_K,
        "fixtures": [dict(zip(("label", "content", "kind", "effective_on", "expires_on", "supersedes"), item),
                          memory_id=ids[item[0]]) for item in FIXTURES],
        "summary": aggregates, "cases": cases, "trace": trace.events,
        "observed_usd": sum(event.get("usd") or 0 for event in trace.events),
    }
