import pytest

from backend.app import llm


@pytest.fixture(autouse=True)
def offline_provider(monkeypatch):
    def unexpected(*args, **kwargs):
        pytest.fail("Unexpected provider request")

    monkeypatch.setattr(llm.PROVIDER, "post", unexpected)
    monkeypatch.setattr(llm, "FAILED_AT", {})
    monkeypatch.setenv("LLM_AGENT_MODEL", "test")
    monkeypatch.setenv("LLM_GUARD_MODEL", "test")
    monkeypatch.setenv("LLM_BASE_URL", "https://provider.example")
    monkeypatch.setenv("LLM_API_KEY", "")
