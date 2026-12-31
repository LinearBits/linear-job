from __future__ import annotations

import ipaddress
import socket
import threading
import time
from typing import Any
from urllib.request import Request

import pytest
from llm_test_helpers import make_config

from linearml_resume.parsers import llm as llm_module
from linearml_resume.parsers.llm import (
    LLMProviderError,
    validate_base_url,
    validate_config,
)


@pytest.mark.parametrize(
    "base_url",
    [
        "file:///tmp/provider",
        "https://user:password@example.com",
        "https://example.com?key=secret",
        "https://example.com/#fragment",
        "https://example.com:99999",
        "http://example.com/v1",
    ],
)
def test_invalid_provider_urls_are_rejected(base_url: str) -> None:
    with pytest.raises(ValueError, match="baseUrl"):
        validate_config(make_config("openai-compatible", base_url=base_url))


def test_loopback_http_is_allowed_for_local_openai_compatible_servers() -> None:
    config = validate_config(make_config("openai-compatible", base_url="http://127.0.0.1:18191/v1"))
    assert config.base_url == "http://127.0.0.1:18191/v1"


@pytest.mark.parametrize(
    "base_url",
    [
        "http://10.0.0.1/v1",
        "https://10.0.0.1/v1",
        "http://192.168.1.10/v1",
        "https://192.168.1.10/v1",
        "http://172.16.5.5/v1",
        "https://169.254.169.254/latest/meta-data",
        "http://169.254.169.254/latest/meta-data",
        "https://100.64.0.1/v1",
        "http://100.127.255.254/v1",
        "https://192.0.2.1/v1",
        "https://198.51.100.1/v1",
        "https://203.0.113.1/v1",
        "https://224.0.0.1/v1",
        "https://[2001:db8::1]/v1",
        "https://[::1]/v1",
        "https://127.0.0.1/v1",
    ],
)
def test_private_and_metadata_urls_are_rejected(base_url: str) -> None:
    with pytest.raises(ValueError, match="baseUrl"):
        validate_base_url(base_url, "openai-compatible")


def test_hostname_resolving_to_private_ip_is_rejected(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "linearml_resume.parsers.llm._resolve_host_ips",
        lambda _hostname, timeout_seconds=2.0: [ipaddress.ip_address("10.1.2.3")],
    )
    with pytest.raises(ValueError, match=r"private|link-local|metadata"):
        validate_base_url("https://internal.corp.example/v1", "openai-compatible")


def test_http_rejects_mixed_loopback_and_public_dns(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        llm_module,
        "_resolve_host_ips",
        lambda _hostname, timeout_seconds=2.0: [
            ipaddress.ip_address("127.0.0.1"),
            ipaddress.ip_address("93.184.216.34"),
        ],
    )

    with pytest.raises(ValueError, match="https"):
        validate_base_url("http://mixed.example/v1", "openai-compatible")


def test_dns_timeout_does_not_wait_for_resolver_shutdown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    started = threading.Event()
    release = threading.Event()
    finished = threading.Event()

    def blocked_getaddrinfo(*_args: Any, **_kwargs: Any) -> list[Any]:
        started.set()
        release.wait(1)
        finished.set()
        return [
            (
                socket.AF_INET,
                socket.SOCK_STREAM,
                socket.IPPROTO_TCP,
                "",
                ("93.184.216.34", 0),
            )
        ]

    monkeypatch.setattr(socket, "getaddrinfo", blocked_getaddrinfo)
    before = time.perf_counter()
    try:
        with pytest.raises(ValueError, match="timed out"):
            llm_module._resolve_host_ips("slow-resolver.example", timeout_seconds=0.01)
        assert time.perf_counter() - before < 0.2
        assert started.is_set()
    finally:
        release.set()
        assert finished.wait(1)


def test_default_transport_pins_dns_and_tls_hostname(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, Any] = {}

    class FakeResponse:
        status = 200

        def read(self, _limit: int) -> bytes:
            return b'{"ok":true}'

    class FakePinnedConnection:
        def __init__(
            self,
            hostname: str,
            connect_ip: str,
            port: int,
            timeout: float,
        ) -> None:
            captured.update(
                hostname=hostname,
                connect_ip=connect_ip,
                port=port,
                timeout=timeout,
            )

        def request(
            self,
            method: str,
            path: str,
            *,
            body: bytes | None,
            headers: dict[str, str],
        ) -> None:
            captured.update(method=method, path=path, body=body, headers=headers)

        def getresponse(self) -> FakeResponse:
            return FakeResponse()

        def close(self) -> None:
            captured["closed"] = True

    monkeypatch.setattr(
        llm_module,
        "_resolve_host_ips",
        lambda _hostname, timeout_seconds=2.0: [ipaddress.ip_address("93.184.216.34")],
    )
    monkeypatch.setattr(llm_module, "_PinnedHTTPSConnection", FakePinnedConnection)
    request = Request(
        "https://provider.example/v1/chat/completions",
        data=b"{}",
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    assert llm_module._default_transport(request, 2) == {"ok": True}
    assert captured["hostname"] == "provider.example"
    assert captured["connect_ip"] == "93.184.216.34"
    assert captured["path"] == "/v1/chat/completions"
    assert captured["headers"]["Host"] == "provider.example"
    assert captured["closed"] is True


def test_default_transport_preserves_local_development_http(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, Any] = {}

    class FakeResponse:
        status = 200

        def read(self, _limit: int) -> bytes:
            return b'{"ok":true}'

    class FakeHTTPConnection:
        def __init__(self, host: str, *, port: int, timeout: float) -> None:
            captured.update(host=host, port=port, timeout=timeout)

        def request(
            self,
            method: str,
            path: str,
            *,
            body: bytes | None,
            headers: dict[str, str],
        ) -> None:
            captured.update(method=method, path=path, body=body, headers=headers)

        def getresponse(self) -> FakeResponse:
            return FakeResponse()

        def close(self) -> None:
            captured["closed"] = True

    monkeypatch.setenv("RESUME_PARSER_ENVIRONMENT", "development")
    monkeypatch.setattr(
        llm_module,
        "_resolve_host_ips",
        lambda _hostname, timeout_seconds=2.0: [ipaddress.ip_address("127.0.0.1")],
    )
    monkeypatch.setattr(llm_module.http.client, "HTTPConnection", FakeHTTPConnection)
    request = Request(
        "http://localhost:18191/v1/chat/completions",
        data=b"{}",
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    assert llm_module._default_transport(request, 2) == {"ok": True}
    assert captured["host"] == "127.0.0.1"
    assert captured["port"] == 18191
    assert captured["path"] == "/v1/chat/completions"
    assert captured["headers"]["Host"] == "localhost:18191"
    assert captured["closed"] is True


@pytest.mark.parametrize(
    "address",
    ["10.1.2.3", "100.64.0.1", "192.0.2.1", "224.0.0.1", "2001:db8::1"],
)
def test_default_transport_rejects_rebound_non_global_destination(
    monkeypatch: pytest.MonkeyPatch, address: str
) -> None:
    monkeypatch.setattr(
        llm_module,
        "_resolve_host_ips",
        lambda _hostname, timeout_seconds=2.0: [ipaddress.ip_address(address)],
    )
    request = Request("https://provider.example/v1", data=b"{}", method="POST")

    with pytest.raises(LLMProviderError, match="not allowed"):
        llm_module._default_transport(request, 2)


def test_default_transport_rejects_mixed_loopback_and_public_rebinding(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("RESUME_PARSER_ENVIRONMENT", "development")
    monkeypatch.setattr(
        llm_module,
        "_resolve_host_ips",
        lambda _hostname, timeout_seconds=2.0: [
            ipaddress.ip_address("127.0.0.1"),
            ipaddress.ip_address("93.184.216.34"),
        ],
    )
    request = Request("http://mixed.example/v1", data=b"{}", method="POST")

    with pytest.raises(LLMProviderError, match="not allowed"):
        llm_module._default_transport(request, 2)


def test_default_transport_rejects_redirects(monkeypatch: pytest.MonkeyPatch) -> None:
    class RedirectResponse:
        status = 302

    class RedirectConnection:
        def __init__(self, *_args: Any, **_kwargs: Any) -> None:
            pass

        def request(self, *_args: Any, **_kwargs: Any) -> None:
            pass

        def getresponse(self) -> RedirectResponse:
            return RedirectResponse()

        def close(self) -> None:
            pass

    monkeypatch.setattr(
        llm_module,
        "_resolve_host_ips",
        lambda _hostname, timeout_seconds=2.0: [ipaddress.ip_address("93.184.216.34")],
    )
    monkeypatch.setattr(llm_module, "_PinnedHTTPSConnection", RedirectConnection)
    request = Request("https://provider.example/v1", data=b"{}", method="POST")

    with pytest.raises(LLMProviderError, match="redirects are not allowed"):
        llm_module._default_transport(request, 2)


def test_production_blocks_loopback_http(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RESUME_PARSER_ENVIRONMENT", "production")
    with pytest.raises(ValueError, match="baseUrl"):
        validate_base_url("http://127.0.0.1:18191/v1", "openai-compatible")


def test_nat64_embedded_private_ipv4_is_blocked(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        llm_module,
        "_resolve_host_ips",
        lambda _hostname, timeout_seconds=2.0: [ipaddress.ip_address("64:ff9b::169.254.169.254")],
    )
    with pytest.raises(ValueError, match=r"private|link-local|metadata"):
        validate_base_url("https://nat64.example.com/v1", "openai-compatible")


def test_pinned_https_connection_reuses_cached_ssl_context(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from linearml_resume.parsers import llm_support

    llm_support._default_ssl_context.cache_clear()
    created = 0
    real_create = llm_support.ssl.create_default_context

    def counted_context() -> Any:
        nonlocal created
        created += 1
        return real_create()

    monkeypatch.setattr(llm_support.ssl, "create_default_context", counted_context)
    try:
        c1 = llm_support._PinnedHTTPSConnection("provider.example", "93.184.216.34", 443, 2.0)
        c2 = llm_support._PinnedHTTPSConnection("provider.example", "93.184.216.34", 443, 2.0)
        assert created == 1
        assert c1._context is c2._context
    finally:
        llm_support._default_ssl_context.cache_clear()
