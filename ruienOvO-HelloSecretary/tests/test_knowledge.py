"""临时 SQLite 与真实 MCP 进程的资料检索测试。"""

import asyncio
from pathlib import Path

from hello_agents import ToolRegistry
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from hs.knowledge import Knowledge
from hs.mcp_server import knowledge_connection, read_mcp, search_mcp


class FixedEmbeddings:
    """用固定向量验证排序与连接，不需要付费模型。"""

    model_id = "test-only"
    dimension = 2

    def __init__(self):
        self.index_calls = 0

    def embed_documents(self, texts):
        self.index_calls += 1
        return [[1.0, 0.0] if "提交" in text or "学习" in text else [0.0, 1.0] for text in texts]

    def embed_query(self, text):
        return [1.0, 0.0]


def test_chinese_retrieval_and_versioned_source(tmp_path):
    source = tmp_path / "通知.md"
    source.write_text("# 毕业设计\n\n## 提交日期\n周五下午六点前提交原型。", encoding="utf-8")
    other = tmp_path / "出差.txt"
    other.write_text("差旅需要交通发票。", encoding="utf-8")
    provider = FixedEmbeddings()
    knowledge = Knowledge(tmp_path / "data", provider)
    document = knowledge.import_file(source)
    knowledge.import_file(other)

    keyword = knowledge.search("提交原型", mode="keyword")[0]
    assert keyword["headings"] == ["毕业设计", "提交日期"]
    assert keyword["retrieval"] == "keyword"
    assert knowledge.search("几时交付", mode="semantic")[0]["source_id"] == keyword["source_id"]
    assert knowledge.search("提交原型")[0]["retrieval"] == "hybrid"
    assert provider.index_calls == 1
    assert knowledge.import_file(source) == document

    source.write_text("# 毕业设计\n周六下午六点前提交原型。", encoding="utf-8")
    current = knowledge.import_file(source)
    assert current["document_id"] == document["document_id"]
    assert current["version"] != document["version"]
    old = Knowledge(tmp_path / "data").read(keyword["source_id"])
    assert not old["active"] and "周五" in old["content"]
    assert "周六" in knowledge.read(current["source_id"])["content"]


def test_memory_effective_dates_uncertainty_and_correction(tmp_path):
    path = tmp_path / "data"
    knowledge = Knowledge(path)
    inferred = knowledge.remember("可能习惯早上八点学习", kind="inference", effective_on="2026-01-01")
    corrected = knowledge.revise(
        inferred["memory_id"], "习惯晚上八点学习", kind="preference", effective_on="2026-02-01",
    )
    one_off = knowledge.remember(
        "本次学习小组改为九点", kind="episode", effective_on="2026-02-03", expires_on="2026-02-03",
    )
    reopened = Knowledge(path, FixedEmbeddings())
    old = reopened.recall("学习", as_of="2026-01-20")[0]
    assert old["uncertain"] and old["status"] == "superseded" and old["as_of_status"] == "active"
    assert reopened.recall("习惯", as_of="2026-02-02")[0]["memory_id"] == corrected["memory_id"]
    semantic = reopened.recall("复习", as_of="2026-01-20", mode="semantic")
    assert [(row["memory_id"], row["retrieval"]) for row in semantic] == [(inferred["memory_id"], "semantic")]
    blended = reopened.recall("学习", as_of="2026-02-02", mode="hybrid")
    assert [(row["memory_id"], row["retrieval"]) for row in blended] == [(corrected["memory_id"], "hybrid")]
    assert {row["memory_id"] for row in reopened.recall(as_of="2026-02-03")} == {
        corrected["memory_id"], one_off["memory_id"],
    }
    assert [row["memory_id"] for row in reopened.recall(as_of="2026-02-04")] == [corrected["memory_id"]]
    reopened.retract(corrected["memory_id"])
    assert reopened.recall("习惯") == []
    assert [row["event"] for row in reopened.overview()["memory_events"]] == [
        "retracted", "created", "revised", "created",
    ]


def _write_pdf(path: Path):
    writer = PdfWriter()
    for text in ("first page " * 70, "evidence on page two"):
        page = writer.add_blank_page(width=600, height=800)
        font = DictionaryObject({
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        })
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({NameObject("/F1"): font}),
        })
        stream = DecodedStreamObject()
        stream.set_data(f"BT /F1 12 Tf 50 750 Td ({text}) Tj ET".encode())
        page[NameObject("/Contents")] = writer._add_object(stream)
    writer.write(path)


def test_text_pdf_and_actual_mcp_stdio(tmp_path):
    path = tmp_path / "data"
    file = tmp_path / "课程说明.pdf"
    _write_pdf(file)
    knowledge = Knowledge(path, FixedEmbeddings())
    assert knowledge.import_file(file)["pages"] == 2

    async def run_protocol():
        registry = ToolRegistry()
        async with knowledge_connection(path) as connection:
            assert set(connection.register_tools(registry)) == {"knowledge_search", "knowledge_read"}
            keyword = await search_mcp(connection, knowledge, "evidence two", mode="keyword")
            hit = keyword["items"][0]
            assert hit["page"] == 1 and hit["page_end"] == 2
            assert "evidence on page two" in hit["content"]
            assert (await read_mcp(connection, hit["source_id"]))["content"] == hit["content"]
            hybrid = await search_mcp(connection, knowledge, "evidence two")
            assert hybrid["retrieval"] == "hybrid" and hybrid["items"]
        assert not registry.list_tools()

    asyncio.run(run_protocol())
