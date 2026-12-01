import pytest

from hs.provider import Embeddings


def test_query_cache_matches_exact_text_and_provider_configuration(monkeypatch):
    provider = Embeddings()
    calls = []

    def encode(texts):
        calls.append((provider.model_id, provider.dimension, texts))
        return [[1.0] * provider.dimension for _ in texts]

    monkeypatch.setattr(provider, "embed_documents", encode)
    provider.dimension = 2
    first = provider.embed_query("开放时间")
    first[0] = 100.0
    assert provider.embed_query("开放时间") == [1.0, 1.0]
    provider.embed_query("开放时间 ")
    provider.model_id = "other-model"
    provider.embed_query("开放时间")
    provider.dimension = 3
    assert provider.embed_query("开放时间") == [1.0, 1.0, 1.0]
    assert len(calls) == 4

    other = Embeddings()
    other.model_id, other.dimension = provider.model_id, provider.dimension
    monkeypatch.setattr(other, "embed_documents", encode)
    other.embed_query("开放时间")
    assert len(calls) == 5


def test_query_cache_evicts_the_least_recently_used_entry(monkeypatch):
    provider = Embeddings()
    provider.dimension = 1
    calls = []

    def encode(texts):
        calls.extend(texts)
        return [[1.0]]

    monkeypatch.setattr(provider, "embed_documents", encode)
    for index in range(64):
        provider.embed_query(str(index))
    provider.embed_query("0")
    provider.embed_query("64")
    provider.embed_query("0")
    provider.embed_query("1")
    assert calls == [str(index) for index in range(65)] + ["1"]


def test_query_cache_retries_exceptions_and_invalid_vectors(monkeypatch):
    provider = Embeddings()
    provider.dimension = 2
    responses = iter([ConnectionError("temporary"), [[0.0, 0.0]], [[1.0, 0.0]]])

    def encode(texts):
        response = next(responses)
        if isinstance(response, Exception):
            raise response
        return response

    monkeypatch.setattr(provider, "embed_documents", encode)
    with pytest.raises(ConnectionError):
        provider.embed_query("开放时间")
    with pytest.raises(ValueError, match="零向量"):
        provider.embed_query("开放时间")
    assert provider.embed_query("开放时间") == [1.0, 0.0]
    assert provider.embed_query("开放时间") == [1.0, 0.0]
