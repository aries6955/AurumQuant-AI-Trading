"""Resilient pure-Python asyncio RFC 6455 WebSocket manager with HTTP proxy tunneling, Ping/Pong heartbeat, and exponential backoff auto-reconnect."""

import asyncio
import base64
import hashlib
import json
import os
import random
import ssl
import struct
import time
import urllib.parse
import urllib.request
from typing import Any, Callable, Coroutine, Dict, Optional, Tuple

import db

_WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
_MAX_FRAME_BYTES = 1024 * 1024
_BLOCKED_HOSTS = {"169.254.169.254", "metadata.google.internal"}


def validate_url(url: str, allowed_schemes: Tuple[str, ...]) -> urllib.parse.ParseResult:
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme.lower() not in allowed_schemes or not parsed.hostname:
        raise ValueError(f"无效的 URL 协议或主机名: {url}")
    if parsed.hostname.lower() in _BLOCKED_HOSTS:
        raise ValueError("禁止访问云元数据保留地址")
    return parsed


def resolve_proxy_for_exchange(exchange: Dict[str, Any], settings: Dict[str, Any]) -> str:
    if exchange.get("use_global_proxy", True):
        if settings.get("proxy_enabled") and settings.get("proxy_url"):
            return str(settings["proxy_url"]).strip()
        return ""
    return str(exchange.get("custom_proxy_url") or "").strip()


class AsyncWebSocketClient:
    """Minimal, rock-solid RFC 6455 asyncio WebSocket client with optional HTTP CONNECT proxy."""

    def __init__(self, url: str, proxy_url: str = "", timeout: float = 10.0) -> None:
        self.url = url
        self.proxy_url = proxy_url
        self.timeout = timeout
        self.reader: Optional[asyncio.StreamReader] = None
        self.writer: Optional[asyncio.StreamWriter] = None
        self.closed = False
        self.last_pong_at = time.monotonic()

    async def connect(self) -> int:
        parsed = validate_url(self.url, ("ws", "wss"))
        is_tls = parsed.scheme.lower() == "wss"
        host = parsed.hostname or ""
        port = parsed.port or (443 if is_tls else 80)
        path = parsed.path or "/"
        if parsed.query:
            path = f"{path}?{parsed.query}"

        t0 = time.monotonic()
        ssl_ctx = ssl.create_default_context() if is_tls else None

        if self.proxy_url:
            p = validate_url(self.proxy_url, ("http", "https"))
            proxy_host = p.hostname or ""
            proxy_port = p.port or (443 if p.scheme == "https" else 8080)
            proxy_ssl = ssl.create_default_context() if p.scheme == "https" else None
            reader, writer = await asyncio.wait_for(
                asyncio.open_connection(proxy_host, proxy_port, ssl=proxy_ssl),
                timeout=self.timeout,
            )
            connect_req = f"CONNECT {host}:{port} HTTP/1.1\r\nHost: {host}:{port}\r\n"
            if p.username is not None:
                creds = f"{urllib.parse.unquote(p.username)}:{urllib.parse.unquote(p.password or '')}"
                token = base64.b64encode(creds.encode()).decode()
                connect_req += f"Proxy-Authorization: Basic {token}\r\n"
            connect_req += "\r\n"
            writer.write(connect_req.encode())
            await writer.drain()
            status_line = await asyncio.wait_for(reader.readline(), timeout=self.timeout)
            if b"200" not in status_line:
                writer.close()
                raise ConnectionError(f"代理隧道 CONNECT 失败: {status_line.decode(errors='ignore').strip()}")
            while True:
                line = await asyncio.wait_for(reader.readline(), timeout=self.timeout)
                if line in (b"\r\n", b"\n", b""):
                    break
            if is_tls and ssl_ctx is not None:
                await writer.start_tls(ssl_ctx, server_hostname=host)
            self.reader, self.writer = reader, writer
        else:
            self.reader, self.writer = await asyncio.wait_for(
                asyncio.open_connection(host, port, ssl=ssl_ctx, server_hostname=host if is_tls else None),
                timeout=self.timeout,
            )

        ws_key = base64.b64encode(os.urandom(16)).decode()
        headers = [
            f"GET {path} HTTP/1.1",
            f"Host: {host}:{port}",
            "Upgrade: websocket",
            "Connection: Upgrade",
            f"Sec-WebSocket-Key: {ws_key}",
            "Sec-WebSocket-Version: 13",
            "User-Agent: AurumQuant-WS/1.0",
            "\r\n",
        ]
        self.writer.write("\r\n".join(headers).encode())
        await self.writer.drain()

        resp_status = await asyncio.wait_for(self.reader.readline(), timeout=self.timeout)
        if b"101" not in resp_status:
            await self.close()
            raise ConnectionError(f"WS 握手被拒绝: {resp_status.decode(errors='ignore').strip()}")

        expected_accept = base64.b64encode(
            hashlib.sha1((ws_key + _WS_GUID).encode()).digest()
        ).decode()
        accept_ok = False
        while True:
            hline = await asyncio.wait_for(self.reader.readline(), timeout=self.timeout)
            if hline in (b"\r\n", b"\n", b""):
                break
            text = hline.decode(errors="ignore").strip()
            if ":" in text:
                k, v = text.split(":", 1)
                if k.strip().lower() == "sec-websocket-accept" and v.strip() == expected_accept:
                    accept_ok = True
        if not accept_ok:
            await self.close()
            raise ConnectionError("WS Sec-WebSocket-Accept 校验失败")

        self.last_pong_at = time.monotonic()
        return max(1, int((time.monotonic() - t0) * 1000))

    async def send_frame(self, opcode: int, payload: bytes) -> None:
        if self.closed or not self.writer:
            return
        mask = os.urandom(4)
        length = len(payload)
        header = bytearray([0x80 | opcode])
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask)
        masked_payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.writer.write(bytes(header) + masked_payload)
        await self.writer.drain()

    async def send_text(self, text: str) -> None:
        await self.send_frame(0x1, text.encode("utf-8"))

    async def send_ping(self, data: bytes = b"aq-hb") -> None:
        await self.send_frame(0x9, data)

    async def send_pong(self, data: bytes = b"") -> None:
        await self.send_frame(0xA, data)

    async def recv_frame(self, read_timeout: float = 30.0) -> Tuple[int, bytes]:
        if not self.reader:
            raise EOFError("WS reader 未就绪")
        head = await asyncio.wait_for(self.reader.readexactly(2), timeout=read_timeout)
        b1, b2 = head[0], head[1]
        opcode = b1 & 0x0F
        masked = (b2 & 0x80) != 0
        length = b2 & 0x7F
        if length == 126:
            ext = await asyncio.wait_for(self.reader.readexactly(2), timeout=read_timeout)
            length = struct.unpack("!H", ext)[0]
        elif length == 127:
            ext = await asyncio.wait_for(self.reader.readexactly(8), timeout=read_timeout)
            length = struct.unpack("!Q", ext)[0]
        if length > _MAX_FRAME_BYTES:
            raise ConnectionError(f"WS 帧过大({length} 字节),超过 {_MAX_FRAME_BYTES} 上限")
        mask_key = await asyncio.wait_for(self.reader.readexactly(4), timeout=read_timeout) if masked else b""
        payload = await asyncio.wait_for(self.reader.readexactly(length), timeout=read_timeout) if length else b""
        if masked and mask_key:
            payload = bytes(b ^ mask_key[i % 4] for i, b in enumerate(payload))
        return opcode, payload

    async def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        try:
            if self.writer:
                try:
                    await self.send_frame(0x8, b"")
                except Exception:
                    pass
                self.writer.close()
        except Exception:
            pass


class ExchangeWSManager:
    """Maintains persistent WebSocket connections per enabled exchange with automatic reconnect & telemetry."""

    def __init__(
        self,
        on_price: Callable[[str, float, str], Coroutine[Any, Any, None]],
        on_status: Callable[[Dict[str, Any]], Coroutine[Any, Any, None]],
    ) -> None:
        self.on_price = on_price
        self.on_status = on_status
        self._tasks: Dict[str, asyncio.Task[None]] = {}
        self._stop_event = asyncio.Event()
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def start(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop
        self.sync_exchanges()

    def stop(self) -> None:
        self._stop_event.set()
        for t in list(self._tasks.values()):
            t.cancel()
        self._tasks.clear()

    def sync_exchanges(self) -> None:
        if not self._loop:
            return
        exchanges = db.list_exchanges(include_secrets=False)
        active_ids = {ex["id"] for ex in exchanges if ex["is_enabled"] and ex["ws_enabled"]}
        for eid in list(self._tasks.keys()):
            if eid not in active_ids:
                self._tasks[eid].cancel()
                del self._tasks[eid]
                db.update_exchange_ws_telemetry(eid, "DISABLED", 0, 0, "")
        for ex in exchanges:
            eid = ex["id"]
            if eid in active_ids and eid not in self._tasks:
                self._tasks[eid] = self._loop.create_task(self._run_exchange_ws(eid))

    def reconnect_exchange(self, exchange_id: str) -> None:
        if not self._loop:
            return
        if exchange_id in self._tasks:
            self._tasks[exchange_id].cancel()
            del self._tasks[exchange_id]
        ex = db.get_exchange(exchange_id)
        if ex and ex["is_enabled"] and ex["ws_enabled"]:
            self._tasks[exchange_id] = self._loop.create_task(self._run_exchange_ws(exchange_id))

    async def _send_subscribe(self, client: AsyncWebSocketClient, preset: str) -> None:
        if preset == "okx":
            await client.send_text(
                json.dumps(
                    {
                        "op": "subscribe",
                        "args": [
                            {"channel": "tickers", "instId": "BTC-USDT"},
                            {"channel": "tickers", "instId": "ETH-USDT"},
                            {"channel": "tickers", "instId": "SOL-USDT"},
                        ],
                    }
                )
            )
        elif preset == "bybit":
            await client.send_text(
                json.dumps(
                    {
                        "op": "subscribe",
                        "args": ["tickers.BTCUSDT", "tickers.ETHUSDT", "tickers.SOLUSDT"],
                    }
                )
            )
        elif preset == "bitget":
            await client.send_text(
                json.dumps(
                    {
                        "op": "subscribe",
                        "args": [
                            {"instType": "USDT-FUTURES", "channel": "ticker", "instId": "BTCUSDT"},
                            {"instType": "USDT-FUTURES", "channel": "ticker", "instId": "ETHUSDT"},
                        ],
                    }
                )
            )
        elif preset == "hyperliquid":
            await client.send_text(json.dumps({"method": "subscribe", "subscription": {"type": "allMids"}}))
        elif preset == "gate":
            await client.send_text(
                json.dumps(
                    {
                        "time": int(time.time()),
                        "channel": "spot.tickers",
                        "event": "subscribe",
                        "payload": ["BTC_USDT", "ETH_USDT", "SOL_USDT"],
                    }
                )
            )

    async def _handle_message(self, exchange_id: str, preset: str, raw_text: str) -> None:
        if raw_text in ("pong", "ping"):
            return
        try:
            msg = json.loads(raw_text)
        except Exception:
            return

        # Binance miniTicker
        if isinstance(msg, dict) and "s" in msg and "c" in msg:
            sym = _normalize_symbol(str(msg["s"]))
            try:
                await self.on_price(sym, float(msg["c"]), exchange_id)
            except Exception:
                pass
            return

        # OKX tickers
        if isinstance(msg, dict) and isinstance(msg.get("data"), list) and msg.get("arg", {}).get("channel") == "tickers":
            for item in msg["data"]:
                inst = str(item.get("instId", "")).replace("-", "/")
                last = item.get("last")
                if inst and last:
                    await self.on_price(inst, float(last), exchange_id)
            return

        # Bybit tickers
        if isinstance(msg, dict) and str(msg.get("topic", "")).startswith("tickers."):
            data = msg.get("data") or {}
            sym = _normalize_symbol(str(data.get("symbol", "")))
            last = data.get("lastPrice")
            if sym and last:
                await self.on_price(sym, float(last), exchange_id)
            return

        # Hyperliquid allMids
        if isinstance(msg, dict) and msg.get("channel") == "allMids":
            mids = (msg.get("data") or {}).get("mids") or {}
            for coin, px in mids.items():
                if coin in ("BTC", "ETH", "SOL", "BNB"):
                    await self.on_price(f"{coin}/USDT", float(px), exchange_id)

    async def _run_exchange_ws(self, exchange_id: str) -> None:
        backoff = 2.0
        while not self._stop_event.is_set():
            ex = db.get_exchange(exchange_id)
            if not ex or not ex["is_enabled"] or not ex["ws_enabled"]:
                db.update_exchange_ws_telemetry(exchange_id, "DISABLED", 0, 0, "")
                return

            settings = db.get_system_settings()
            proxy_url = resolve_proxy_for_exchange(ex, settings)
            ping_interval = float(settings["ws_ping_interval_sec"])
            pong_timeout = float(settings["ws_pong_timeout_sec"])
            max_backoff = float(settings["ws_reconnect_max_delay_sec"])
            timeout = float(settings["http_timeout_sec"])

            client = AsyncWebSocketClient(ex["ws_url"], proxy_url=proxy_url, timeout=timeout)
            try:
                latency = await client.connect()
                backoff = 2.0
                db.update_exchange_ws_telemetry(exchange_id, "WS_CONNECTED", latency, 0, "")
                await self.on_status(
                    {"exchange_id": exchange_id, "ws_status": "WS_CONNECTED", "ws_latency_ms": latency, "ws_last_error": ""}
                )
                await self._send_subscribe(client, ex["preset_code"])

                last_ping = time.monotonic()
                while not self._stop_event.is_set():
                    cur_ex = db.get_exchange(exchange_id)
                    if not cur_ex or not cur_ex["is_enabled"] or not cur_ex["ws_enabled"]:
                        await client.close()
                        return

                    now = time.monotonic()
                    if now - last_ping >= ping_interval:
                        ping_sent_at = time.monotonic()
                        if ex["preset_code"] in ("okx", "bybit", "bitget"):
                            await client.send_text("ping" if ex["preset_code"] == "okx" else json.dumps({"op": "ping"}))
                        await client.send_ping(b"aq")
                        last_ping = now
                        if now - client.last_pong_at > ping_interval + pong_timeout + 5:
                            raise TimeoutError("WebSocket 心跳 Pong 响应超时")

                    try:
                        opcode, payload = await client.recv_frame(read_timeout=min(ping_interval, 8.0))
                        if opcode == 0x1:
                            text = payload.decode("utf-8", errors="ignore")
                            if text == "pong" or '"pong"' in text or '"op":"pong"' in text:
                                client.last_pong_at = time.monotonic()
                            await self._handle_message(exchange_id, ex["preset_code"], text)
                        elif opcode == 0x9:
                            await client.send_pong(payload)
                        elif opcode == 0xA:
                            client.last_pong_at = time.monotonic()
                            rtt = max(1, int((time.monotonic() - ping_sent_at) * 1000)) if "ping_sent_at" in locals() else latency
                            db.update_exchange_ws_telemetry(exchange_id, "WS_CONNECTED", rtt, 0, "")
                        elif opcode == 0x8:
                            raise ConnectionError("远端服务器主动关闭 WS 会话")
                    except asyncio.TimeoutError:
                        continue
            except asyncio.CancelledError:
                await client.close()
                raise
            except Exception as exc:
                await client.close()
                err_msg = str(exc) or exc.__class__.__name__
                db.update_exchange_ws_telemetry(exchange_id, "RECONNECTING", 0, 1, err_msg)
                await self.on_status(
                    {"exchange_id": exchange_id, "ws_status": "RECONNECTING", "ws_latency_ms": 0, "ws_last_error": err_msg}
                )
                sleep_s = min(max_backoff, backoff) + random.uniform(0.1, 1.0)
                backoff = min(max_backoff, backoff * 1.8)
                try:
                    await asyncio.sleep(sleep_s)
                except asyncio.CancelledError:
                    raise


def _normalize_symbol(raw: str) -> str:
    raw = raw.upper().strip()
    if "/" in raw:
        return raw
    for quote in ("USDT", "USDC", "BTC"):
        if raw.endswith(quote) and len(raw) > len(quote):
            return f"{raw[:-len(quote)]}/{quote}"
    return raw


async def test_exchange_connectivity(exchange: Dict[str, Any], settings: Dict[str, Any]) -> Dict[str, Any]:
    """Perform a live REST + WebSocket handshake diagnostic test for an exchange configuration."""
    proxy_url = resolve_proxy_for_exchange(exchange, settings)
    timeout = float(settings.get("http_timeout_sec", 10))
    result: Dict[str, Any] = {
        "exchange_id": exchange["id"],
        "rest_ok": False,
        "rest_latency_ms": 0,
        "ws_ok": False,
        "ws_latency_ms": 0,
        "proxy_used": proxy_url or "直连 (Direct)",
        "message": "",
    }

    # 1. Test REST reachability in threadpool
    def _probe_rest() -> Tuple[bool, int, str]:
        t0 = time.monotonic()
        try:
            validate_url(exchange["rest_url"], ("http", "https"))
            handlers = []
            if proxy_url:
                validate_url(proxy_url, ("http", "https"))
                handlers.append(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
            opener = urllib.request.build_opener(*handlers)
            req = urllib.request.Request(exchange["rest_url"], method="HEAD", headers={"User-Agent": "AurumQuant/1.0"})
            with opener.open(req, timeout=timeout) as resp:
                ms = max(1, int((time.monotonic() - t0) * 1000))
                return True, ms, f"HTTP {resp.status}"
        except urllib.error.HTTPError as he:
            ms = max(1, int((time.monotonic() - t0) * 1000))
            return True, ms, f"HTTP {he.code} (端点可达)"
        except Exception as exc:
            return False, 0, str(exc)

    rest_ok, rest_ms, rest_msg = await asyncio.to_thread(_probe_rest)
    result["rest_ok"] = rest_ok
    result["rest_latency_ms"] = rest_ms

    # 2. Test WS Handshake
    ws_client = AsyncWebSocketClient(exchange["ws_url"], proxy_url=proxy_url, timeout=timeout)
    try:
        ws_ms = await ws_client.connect()
        await ws_client.send_ping(b"test")
        result["ws_ok"] = True
        result["ws_latency_ms"] = ws_ms
        db.update_exchange_ws_telemetry(exchange["id"], "WS_CONNECTED", ws_ms, 0, "")
        await ws_client.close()
        result["message"] = f"REST ({rest_msg}, {rest_ms}ms) 与 WebSocket 握手 ({ws_ms}ms) 均通过。"
    except Exception as exc:
        await ws_client.close()
        result["ws_ok"] = False
        result["message"] = f"REST: {rest_msg}；WS 握手未通: {exc}"

    return result
