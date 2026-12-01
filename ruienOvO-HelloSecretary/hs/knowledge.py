"""本地资料引用、向量检索与带有效期的个人记忆。"""

from collections import Counter
from contextlib import closing
from dataclasses import replace
from datetime import date, datetime, time, timedelta, timezone
from hashlib import sha256
import json
from math import hypot
import os
from pathlib import Path
import re
import sqlite3
from typing import Literal
from uuid import uuid4

from hello_agents.context.text import lexical_terms
from hello_agents.memory.store import MemoryStore
from hello_agents.retrieval.embeddings import EmbeddingProvider, validate_vectors
from hello_agents.retrieval.hybrid import HybridSearch
from hello_agents.retrieval.store import RAGStore


SearchMode = Literal["keyword", "semantic", "hybrid"]
HEADING = re.compile(r"^ {0,3}#{1,6}[ \t]+([^\r\n]+)", re.MULTILINE)
MEMORY_SOURCE_PREFIX = "hello-secretary:v1:"
PDF_PAGE_BREAK = "\f"
LOCAL_TIME = timezone(timedelta(hours=8))
CONTEXT_VECTOR_PREFIX = "context:"
HYBRID_RRF_K = 10
HYBRID_CANDIDATES = 20
MEMORY_SEMANTIC_WEIGHT = 1.5


def _unit_vector(vector: list[float]) -> list[float]:
    length = hypot(*vector)
    return [value / length for value in vector]


def _cosine(left, right):
    return sum(a * b for a, b in zip(left, right))


class _SemanticSearch:
    def __init__(self, knowledge, model, vector, revision):
        self.knowledge = knowledge
        self.store = knowledge.rag
        self.model = model
        self.vector = _unit_vector(vector)
        self.revision = revision

    def search(self, query, limit=5):
        revision, chunks = self.store.snapshot()
        if revision != self.revision:
            raise ValueError("资料已更新，请重新检索。")
        vectors = self.knowledge._read_vectors(self.model)
        ranked = []
        for chunk in chunks:
            vector = vectors.get(CONTEXT_VECTOR_PREFIX + chunk.chunk_id)
            if vector is None or len(vector) != len(self.vector):
                raise ValueError("向量索引尚未更新，请重新检索。")
            score = _cosine(self.vector, vector)
            if score > 0:
                ranked.append(replace(chunk, score=score))
        return sorted(ranked, key=lambda item: (-item.score, item.chunk_id))[:limit]


class _ContextualKeywordSearch:
    def __init__(self, knowledge):
        self.knowledge = knowledge
        self.store = knowledge.rag

    def search(self, query, limit=5):
        _, chunks = self.store.snapshot()
        contexts = self.knowledge._document_contexts(chunks)
        query_terms = set(lexical_terms(query))
        matches = {key: query_terms.intersection(lexical_terms(text)) for key, text in contexts.items()}
        frequency = Counter(term for matched in matches.values() for term in matched)
        weights = {term: (1 if len(term) > 1 else 0.25) / count ** 0.5
                   for term, count in frequency.items()}
        scores = {key: sum(weights[term] for term in sorted(matched)) for key, matched in matches.items()}
        ranked = sorted(chunks, key=lambda item: (-scores[item.chunk_id], item.chunk_id))
        return [replace(item, score=scores[item.chunk_id]) for item in ranked[:limit] if scores[item.chunk_id] > 0]


class Knowledge:
    def __init__(self, data_dir: Path, embedding_provider: EmbeddingProvider | None = None):
        self.data_dir = Path(data_dir)
        self.rag = RAGStore(str(self.data_dir / "knowledge.sqlite3"))
        self.memory = MemoryStore(str(self.data_dir / "memory.sqlite3"), "local", "secretary")
        self.embedding_provider = embedding_provider

    def import_file(self, path: Path, *, source: str | None = None) -> dict:
        path = Path(path)
        suffix = path.suffix.lower()
        if suffix not in {".md", ".txt", ".pdf"}:
            raise ValueError("支持 Markdown、UTF-8 TXT 和包含文字层的 PDF。")
        if suffix == ".pdf":
            from pypdf import PdfReader

            with path.open("rb") as stream:
                pages = [page.extract_text() or "" for page in PdfReader(stream).pages]
            if not any(page.strip() for page in pages):
                raise ValueError("PDF 没有可提取的文字层，请先进行 OCR。")
            # 固定的文件开头标识 PDF，随后每个分页符都来自原 PDF 的实际分页。
            content = PDF_PAGE_BREAK + PDF_PAGE_BREAK.join(pages)
        else:
            content = path.read_text(encoding="utf-8-sig")
        if not content.strip():
            raise ValueError("资料内容为空。")

        source_name = source or path.name
        identity = source or os.path.normcase(str(path.resolve()))
        document_id = sha256(identity.encode()).hexdigest()[:24]
        version = sha256(content.encode()).hexdigest()[:16]
        try:
            current = self.rag.read_document(document_id)
        except KeyError:
            current = None
        if current and current.content == content and current.source == source_name:
            return self._document_info(current)
        try:
            self.rag.read_document(document_id, version)
        except KeyError:
            pass
        else:
            # 同一份内容可以再次成为最新版，已发出的旧引用仍指向原版本。
            version = f"{version}-{uuid4().hex[:8]}"
        self.rag.add_document(content, source_name, version, document_id=document_id)
        return self._document_info(self.rag.read_document(document_id, version))

    def _document_info(self, document, chunks=None) -> dict:
        if chunks is None:
            _, chunks = self.rag.snapshot()
            chunks = [item for item in chunks if item.document_id == document.document_id]
        pages = document.content.count(PDF_PAGE_BREAK) if document.content.startswith(PDF_PAGE_BREAK) else None
        return {
            "document_id": document.document_id,
            "source_id": f"{document.document_id}@{document.version}",
            "source": document.source,
            "title": document.source,
            "version": document.version,
            "pages": pages,
            "chunks": len(chunks),
        }

    @staticmethod
    def _headings(document, start, end):
        headings = []
        if document.source.casefold().endswith(".md"):
            for match in HEADING.finditer(document.content, 0, end):
                title = match[1].strip().rstrip("#").rstrip()
                if match.start() <= start:
                    headings = [title]
                elif title:
                    headings.append(title)
        return headings

    @staticmethod
    def _source_info(document, *, source_id, content, start, end, score, chunk_id=None) -> dict:
        page = page_end = None
        headings = []
        if document.content.startswith(PDF_PAGE_BREAK):
            page = max(1, document.content.count(PDF_PAGE_BREAK, 0, start + 1))
            page_end = max(page, document.content.count(PDF_PAGE_BREAK, 0, end))
        else:
            headings = Knowledge._headings(document, start, end)
        location = ""
        if page is not None:
            location = f"第 {page} 页" if page == page_end else f"第 {page}–{page_end} 页"
        elif headings:
            location = " / ".join(dict.fromkeys(headings))
        citation = f"{document.source} · {location}" if location else document.source
        return {
            "source_id": source_id,
            "chunk_id": chunk_id,
            "document_id": document.document_id,
            "source": document.source,
            "version": document.version,
            "content": content,
            "start": start,
            "end": end,
            "score": score,
            "heading": headings[0] if headings else None,
            "headings": headings,
            "page": page,
            "page_end": page_end,
            "citation": citation,
            "active": document.active,
        }

    def read(self, source_id: str) -> dict:
        if "@" in source_id:
            document_id, version = source_id.split("@", 1)
            document = self.rag.read_document(document_id, version)
            return self._source_info(
                document, source_id=source_id, content=document.content,
                start=0, end=len(document.content), score=0.0,
            )
        return self._chunk_info(self.rag.read_chunk(source_id))

    def _chunk_info(self, chunk) -> dict:
        document = self.rag.read_document(chunk.document_id, chunk.version)
        return self._source_info(
            document, source_id=chunk.chunk_id, chunk_id=chunk.chunk_id,
            content=chunk.content, start=chunk.start, end=chunk.end, score=chunk.score,
        )

    def _document_contexts(self, chunks) -> dict:
        documents = {}
        contexts = {}
        for chunk in chunks:
            identity = (chunk.document_id, chunk.version)
            if identity not in documents:
                documents[identity] = self.rag.read_document(*identity)
            headings = self._headings(documents[identity], chunk.start, chunk.end)
            contexts[chunk.chunk_id] = "\n".join(dict.fromkeys([chunk.source, *headings, chunk.content]))
        return contexts

    def _vector_db(self):
        return closing(sqlite3.connect(self.data_dir / "embeddings.sqlite3", timeout=10))

    def _read_vectors(self, model: str) -> dict:
        with self._vector_db() as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS embeddings (
                model TEXT NOT NULL, chunk TEXT NOT NULL, vector TEXT NOT NULL,
                PRIMARY KEY (model, chunk))""")
            return {
                chunk: json.loads(vector) for chunk, vector in db.execute(
                    "SELECT chunk, vector FROM embeddings WHERE model = ?", (model,),
                )
            }

    @staticmethod
    def _validate_search(query, mode, limit):
        if not query.strip():
            raise ValueError("请输入检索问题。")
        if mode not in {"keyword", "semantic", "hybrid"}:
            raise ValueError("检索模式必须是 keyword、semantic 或 hybrid。")
        if type(limit) is not int or not 1 <= limit <= 100:
            raise ValueError("limit 必须是 1 到 100 的整数。")

    def prepare_search(self, query: str, mode: SearchMode = "hybrid", limit: int = 5) -> dict:
        """在发起检索的进程内调用注入的模型，MCP 服务端只读取已生成的向量。"""
        self._validate_search(query, mode, limit)
        provider = self.embedding_provider
        if mode == "keyword" or provider is None:
            if mode == "semantic":
                raise ValueError("语义检索需要配置 Embedding 模型。")
            return {}

        revision, chunks = self.rag.snapshot()
        if not chunks:
            return {}
        contexts = self._document_contexts(chunks)
        self._cache_embeddings([(CONTEXT_VECTOR_PREFIX + key, text) for key, text in contexts.items()])
        vector = validate_vectors([provider.embed_query(query)], 1, provider.dimension)[0]
        return {"embedding_model": provider.model_id, "query_vector": vector, "revision": revision}

    def _cache_embeddings(self, items: list[tuple[str, str]]) -> dict:
        provider = self.embedding_provider
        vectors = self._read_vectors(provider.model_id)
        missing = [(key, text) for key, text in items if len(vectors.get(key, [])) != provider.dimension]
        for start in range(0, len(missing), 64):
            batch = missing[start : start + 64]
            encoded = validate_vectors(
                provider.embed_documents([text for _, text in batch]),
                len(batch), provider.dimension,
            )
            new_vectors = {key: _unit_vector(vector) for (key, _), vector in zip(batch, encoded)}
            with self._vector_db() as db, db:
                db.executemany(
                    "INSERT OR REPLACE INTO embeddings VALUES (?, ?, ?)",
                    [(provider.model_id, key, json.dumps(vector)) for key, vector in new_vectors.items()],
                )
            vectors.update(new_vectors)
        return vectors

    def search(self, query: str, mode: SearchMode = "hybrid", limit: int = 5) -> list[dict]:
        return self.search_prepared(query, mode, limit, **self.prepare_search(query, mode, limit))

    def search_prepared(
        self, query: str, mode: SearchMode = "hybrid", limit: int = 5, *,
        embedding_model: str | None = None, query_vector: list[float] | None = None,
        revision: int | None = None,
    ) -> list[dict]:
        self._validate_search(query, mode, limit)
        if mode != "keyword" and query_vector is not None:
            if not embedding_model or revision is None:
                raise ValueError("缺少向量模型或索引版本。")
            vector = validate_vectors([query_vector], 1, len(query_vector))[0]
            semantic = _SemanticSearch(self, embedding_model, vector, revision)
            backend = semantic if mode == "semantic" else HybridSearch(
                (_ContextualKeywordSearch(self), semantic),
                candidate_limit=max(HYBRID_CANDIDATES, limit), rrf_k=HYBRID_RRF_K,
            )
        else:
            if mode == "semantic":
                if not self.rag.snapshot()[1]:
                    return []
                raise ValueError("语义检索需要配置 Embedding 模型。")
            backend = self.rag
            mode = "keyword"
        if mode == "hybrid":
            # 保留关键词前 limit 条证据，融合排序只调整其先后，或补足关键词没有返回的位置。
            anchors = {item.chunk_id: item for item in self.rag.search(query, limit)}
            fused = {item.chunk_id: item for item in backend.search(query, max(HYBRID_CANDIDATES, limit))}
            ranked = {key: item for key, item in fused.items() if key in anchors}
            ranked.update((key, replace(item, score=0.0)) for key, item in anchors.items() if key not in fused)
            ranked.update((key, item) for key, item in fused.items() if key not in anchors)
            results = list(ranked.values())[:limit]
        else:
            results = backend.search(query, limit)
        return [dict(self._chunk_info(item), retrieval=mode) for item in results]

    def remember(
        self, content: str, *, kind: str | None = None, source: str = "用户明确提供",
        supersedes: str | None = None, effective_on: str | None = None,
        expires_on: str | None = None,
    ) -> dict:
        if supersedes:
            return self.revise(
                supersedes, content, source=source, kind=kind,
                effective_on=effective_on, expires_on=expires_on,
            )
        kind = kind or "preference"
        provenance = _encode_source(source, effective_on, expires_on)
        record = self.memory.add(content, provenance, kind)
        return self._memory_row(record.memory_id)

    def revise(
        self, memory_id: str, content: str, source: str = "用户纠正", *,
        effective_on: str | None = None, expires_on: str | None = None,
        kind: str | None = None,
    ) -> dict:
        old = _decode_record(self.memory.get(memory_id).to_dict())
        if effective_on and date.fromisoformat(effective_on) < _effective_start(old).astimezone(LOCAL_TIME).date():
            raise ValueError("纠正的生效日不能早于原记忆的生效日。")
        provenance = _encode_source(source, effective_on, expires_on, kind or old["kind"])
        record = self.memory.revise(memory_id, content, provenance)
        return self._memory_row(record.memory_id)

    def retract(self, memory_id: str) -> dict:
        record = self.memory.retract(memory_id)
        return self._memory_row(record.memory_id)

    def _memory_row(self, memory_id: str) -> dict:
        return next(record for record in self._memories() if record["memory_id"] == memory_id)

    def _memories(self, as_of: str | None = None) -> list[dict]:
        at = _as_of_time(as_of)
        records = [_decode_record(row) for row in self.memory.export_records()]
        next_versions = {row["supersedes"]: row for row in records if row["supersedes"]}
        for row in records:
            replacement = next_versions.get(row["memory_id"])
            if at < _effective_start(row):
                status = "upcoming"
            elif replacement and at >= _effective_start(replacement):
                status = "superseded"
            elif row["status"] == "retracted" and at >= datetime.fromisoformat(row["updated_at"]):
                status = "retracted"
            elif row["expires_on"] and at.astimezone(LOCAL_TIME).date() > date.fromisoformat(row["expires_on"]):
                status = "expired"
            else:
                status = "active"
            row["as_of_status"] = status
        return records

    def recall(
        self, query: str = "", *, limit: int = 10, as_of: str | None = None,
        include_history: bool = False, mode: SearchMode = "keyword",
    ) -> list[dict]:
        self._validate_search(query if query.strip() else "*", mode, limit)
        terms = set(lexical_terms(query))
        rows = [row for row in self._memories(as_of) if include_history or row["as_of_status"] == "active"]
        rows.sort(key=lambda row: (_effective_start(row), row["created_at"]), reverse=True)
        keyword = {row["memory_id"]: len(terms.intersection(lexical_terms(row["content"]))) for row in rows}
        if query.strip():
            keyword = {key: score for key, score in keyword.items() if score}
        if mode == "semantic" and self.embedding_provider is None:
            raise ValueError("语义记忆检索需要配置 Embedding 模型。")
        scores = keyword
        if mode != "keyword" and self.embedding_provider and query.strip() and rows:
            semantic = self._semantic_memory(query, rows)
            if mode == "semantic":
                scores = semantic
            else:
                scores = {}
                for branch, weight in ((keyword, 1.0), (semantic, MEMORY_SEMANTIC_WEIGHT)):
                    candidates = sorted(branch, key=branch.get, reverse=True)[:max(HYBRID_CANDIDATES, limit)]
                    for rank, key in enumerate(candidates, start=1):
                        scores[key] = scores.get(key, 0.0) + weight / (HYBRID_RRF_K + rank)
        else:
            mode = "keyword"
        by_id = {row["memory_id"]: row for row in rows}
        ranked = sorted(scores, key=scores.get, reverse=True)[:limit]
        return [dict(by_id[key], score=scores[key], retrieval=mode) for key in ranked]

    def _semantic_memory(self, query, rows):
        provider = self.embedding_provider
        items = [(f"memory:{row['memory_id']}", row["content"]) for row in rows]
        vectors = self._cache_embeddings(items)
        encoded = validate_vectors([provider.embed_query(query)], 1, provider.dimension)[0]
        unit_query = _unit_vector(encoded)
        scores = {row["memory_id"]: _cosine(unit_query, vectors[key]) for row, (key, _) in zip(rows, items)}
        return {key: score for key, score in scores.items() if score > 0}

    def overview(self) -> dict:
        _, chunks = self.rag.snapshot()
        versions = {}
        for chunk in chunks:
            versions.setdefault((chunk.document_id, chunk.version), []).append(chunk)
        documents = [
            self._document_info(self.rag.read_document(*key), group)
            for key, group in versions.items()
        ]
        records = self._memories()
        events = []
        for row in records:
            event = "revised" if row["supersedes"] else "created"
            events.append(dict(row, event=event, at=row["created_at"]))
            if row["status"] == "retracted":
                events.append(dict(row, event="retracted", at=row["updated_at"]))
        return {
            "documents": sorted(documents, key=lambda document: document["source"]),
            "memories": list(reversed(records)),
            "memory_events": sorted(events, key=lambda event: event["at"], reverse=True),
            "retrieval": {
                "default": "hybrid" if self.embedding_provider else "keyword",
                "embedding_model": self.embedding_provider.model_id if self.embedding_provider else None,
            },
        }


def _encode_source(source, effective_on, expires_on, kind=None):
    if not source.strip():
        raise ValueError("请填写记忆的来源。")
    start = date.fromisoformat(effective_on) if effective_on else None
    end = date.fromisoformat(expires_on) if expires_on else None
    if end and end < (start or datetime.now(LOCAL_TIME).date()):
        raise ValueError("到期日不能早于生效日。")
    if kind is not None and kind not in MemoryStore.KINDS:
        raise ValueError(f"kind 必须是 {', '.join(sorted(MemoryStore.KINDS))} 之一。")
    return MEMORY_SOURCE_PREFIX + json.dumps({
        "source": source,
        "effective_on": start.isoformat() if start else None,
        "expires_on": end.isoformat() if end else None,
        "kind": kind,
    }, ensure_ascii=False)


def _decode_record(row):
    source = row["source"]
    details = json.loads(source[len(MEMORY_SOURCE_PREFIX):]) if source.startswith(MEMORY_SOURCE_PREFIX) else {}
    kind = details.get("kind") or row["kind"]
    return dict(
        row, kind=kind, source=details.get("source", source),
        effective_on=details.get("effective_on"), expires_on=details.get("expires_on"),
        uncertain=kind == "inference",
    )


def _effective_start(row):
    if row["effective_on"]:
        return datetime.combine(date.fromisoformat(row["effective_on"]), time.min, LOCAL_TIME)
    return datetime.fromisoformat(row["created_at"])


def _as_of_time(as_of):
    if as_of is None:
        return datetime.now(LOCAL_TIME)
    if len(as_of) == 10:
        return datetime.combine(date.fromisoformat(as_of), time.max, LOCAL_TIME)
    at = datetime.fromisoformat(as_of)
    return at.astimezone(LOCAL_TIME) if at.tzinfo else at.replace(tzinfo=LOCAL_TIME)
