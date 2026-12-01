"""以 MCP stdio 提供本地资料的只读检索和原文回读。"""

import argparse
import asyncio
from pathlib import Path
import sys
from typing import Any

from hello_agents.tools.mcp import MCPConnection
from mcp.server import MCPServer
from mcp.types import ToolAnnotations

from .knowledge import Knowledge, SearchMode


def build_server(data_dir: Path) -> MCPServer:
    server = MCPServer("hello-secretary-knowledge")
    knowledge = Knowledge(data_dir)

    @server.tool(annotations=ToolAnnotations(readOnlyHint=True), structured_output=True)
    def knowledge_search(
        query: str, mode: SearchMode = "hybrid", limit: int = 5,
        embedding_model: str | None = None, query_vector: list[float] | None = None,
        revision: int | None = None,
    ) -> dict[str, Any]:
        """检索本地资料并返回原文证据、位置和稳定引用标识。"""
        items = knowledge.search_prepared(
            query, mode, limit, embedding_model=embedding_model,
            query_vector=query_vector, revision=revision,
        )
        actual_mode = "keyword" if mode == "hybrid" and query_vector is None else mode
        return {"items": items, "retrieval": actual_mode}

    @server.tool(annotations=ToolAnnotations(readOnlyHint=True), structured_output=True)
    def knowledge_read(source_id: str) -> dict[str, Any]:
        """按引用标识回读原始文档或片段，即使资料此后更新。"""
        try:
            return knowledge.read(source_id)
        except KeyError as error:
            raise ValueError("没有找到该引用。") from error

    return server


def knowledge_connection(data_dir: Path) -> MCPConnection:
    return MCPConnection.stdio(
        sys.executable,
        ["-X", "utf8", "-m", "hs.mcp_server", "--data-dir", str(Path(data_dir).resolve())],
        cwd=str(Path(__file__).resolve().parents[1]),
        tools=("knowledge_search", "knowledge_read"),
    )


async def _call(connection: MCPConnection, name: str, arguments: dict) -> dict:
    result = await connection.client.call_tool(name, arguments)
    if result.is_error:
        message = "\n".join(block.text for block in result.content if block.type == "text")
        raise ValueError(message or "MCP 资料服务调用失败。")
    if result.structured_content is None:
        raise RuntimeError("MCP 资料服务未返回结构化结果。")
    return result.structured_content


async def search_mcp(
    connection: MCPConnection, knowledge: Knowledge, query: str,
    mode: SearchMode = "hybrid", limit: int = 5,
) -> dict:
    prepared = await asyncio.to_thread(knowledge.prepare_search, query, mode, limit)
    return await _call(connection, "knowledge_search", {
        "query": query, "mode": mode, "limit": limit, **prepared,
    })


async def read_mcp(connection: MCPConnection, source_id: str) -> dict:
    return await _call(connection, "knowledge_read", {"source_id": source_id})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, required=True)
    options = parser.parse_args()
    build_server(options.data_dir).run("stdio")


if __name__ == "__main__":
    main()
