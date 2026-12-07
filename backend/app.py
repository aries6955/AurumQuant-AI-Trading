"""Python 3.11 HTTP + SSE server hosting the asyncio TradingEngine on 127.0.0.1."""

import asyncio
import json
import os
import queue
import signal
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, Optional
from urllib.parse import urlparse

import db
import llm_client
from engine import TradingEngine
from exchange_schemas import get_ccxt_catalog, get_schema_list
from ws_manager import test_exchange_connectivity, validate_url

BACKEND_PORT = int(os.environ.get("PYTHON_BACKEND_PORT", "8001"))

engine = TradingEngine()
async_loop: Optional[asyncio.AbstractEventLoop] = None


def run_coro(coro: Any, timeout: float = 25.0) -> Any:
    if async_loop is None:
        raise RuntimeError("异步事件循环尚未启动")
    fut = asyncio.run_coroutine_threadsafe(coro, async_loop)
    return fut.result(timeout=timeout)


def build_snapshot() -> Dict[str, Any]:
    return {
        "settings": db.get_system_settings(),
        "risk": db.get_risk_config(),
        "llm": db.get_llm_config(include_secret=False),
        "exchange_schemas": get_schema_list(),
        "ccxt_catalog": get_ccxt_catalog(),
        "exchanges": db.list_exchanges(include_secrets=False),
        "pairs": db.list_pairs(),
        "strategies": db.list_strategies(),
        "iterations": db.list_strategy_iterations(30),
        "signals": db.list_signals(30),
        "orders": db.list_orders(50),
        "reviews": db.list_reviews(30),
        "events": db.list_events(25),
        "prices": engine.get_prices(),
    }


class RequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_json(self, code: int, data: Any) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        if length > 1024 * 1024:
            raise ValueError("请求体超过 1MB 限制")
        raw = self.rfile.read(length).decode("utf-8")
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise ValueError("请求体必须为 JSON 对象")
        return parsed

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        try:
            if path == "/api/health":
                self._send_json(200, {"ok": True, "engine": "python-3.11-asyncio"})
                return
            if path == "/api/snapshot":
                self._send_json(200, build_snapshot())
                return
            if path == "/api/stream":
                self._handle_sse()
                return
            self._send_json(404, {"error": f"未知接口: {path}"})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def _handle_sse(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        async_q = engine.subscribe()
        sync_q: queue.Queue[Optional[Dict[str, Any]]] = queue.Queue(maxsize=100)
        stop_flag = threading.Event()

        async def _pump() -> None:
            try:
                while not stop_flag.is_set():
                    try:
                        item = await asyncio.wait_for(async_q.get(), timeout=1.0)
                        if sync_q.full():
                            try:
                                sync_q.get_nowait()
                            except queue.Empty:
                                pass
                        sync_q.put(item)
                    except asyncio.TimeoutError:
                        continue
            except Exception as exc:
                print(f"[python-engine] SSE 事件泵异常: {exc!r}", file=sys.stderr, flush=True)
            finally:
                engine.unsubscribe(async_q)

        if async_loop:
            asyncio.run_coroutine_threadsafe(_pump(), async_loop)

        try:
            hello = json.dumps({"type": "connected", "ts": db.now_iso()}, ensure_ascii=False)
            self.wfile.write(f"data: {hello}\n\n".encode("utf-8"))
            self.wfile.flush()

            while not stop_flag.is_set():
                try:
                    item = sync_q.get(timeout=15.0)
                    if item is None:
                        break
                    msg = json.dumps(item, ensure_ascii=False)
                    self.wfile.write(f"data: {msg}\n\n".encode("utf-8"))
                    self.wfile.flush()
                except queue.Empty:
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
        except Exception:
            pass
        finally:
            stop_flag.set()

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        try:
            body = self._read_json_body()

            if path == "/api/engine/toggle":
                updated = db.update_system_settings(
                    {
                        k: body[k]
                        for k in ("engine_running", "global_mode")
                        if k in body
                    }
                )
                evt = db.append_event(
                    "system",
                    "引擎运行态变更",
                    f"{'运行中' if updated['engine_running'] else '已暂停'} · 全局模式 {updated['global_mode'].upper()}",
                    "amber",
                )
                run_coro(engine.broadcast("state_changed", {"reason": "engine_toggle", "event": evt}))
                self._send_json(200, {"settings": updated})
                return

            if path == "/api/engine/trigger":
                res = run_coro(
                    engine.run_strategy_cycle(
                        strategy_id=body.get("strategy_id"),
                        force_approve=bool(body.get("force_approve", False)),
                    )
                )
                self._send_json(200, res)
                return

            if path == "/api/exchanges":
                if body.get("rest_url"):
                    validate_url(str(body["rest_url"]), ("http", "https"))
                if body.get("ws_url"):
                    validate_url(str(body["ws_url"]), ("ws", "wss"))
                if body.get("custom_proxy_url"):
                    validate_url(str(body["custom_proxy_url"]), ("http", "https"))
                ex = db.upsert_exchange(body)
                if async_loop:
                    async_loop.call_soon_threadsafe(engine.ws_manager.sync_exchanges)
                run_coro(engine.broadcast("state_changed", {"reason": "exchange_created"}))
                self._send_json(201, {"exchange": ex})
                return

            if path.startswith("/api/exchanges/") and path.endswith("/test"):
                ex_id = path.split("/")[3]
                ex = db.get_exchange(ex_id, include_secrets=False)
                if not ex:
                    self._send_json(404, {"error": "交易所不存在"})
                    return
                res = run_coro(test_exchange_connectivity(ex, db.get_system_settings()), timeout=20.0)
                run_coro(engine.broadcast("state_changed", {"reason": "exchange_tested"}))
                self._send_json(200, res)
                return

            if path.startswith("/api/exchanges/") and path.endswith("/reconnect"):
                ex_id = path.split("/")[3]
                if async_loop:
                    async_loop.call_soon_threadsafe(engine.ws_manager.reconnect_exchange, ex_id)
                self._send_json(200, {"ok": True})
                return

            if path == "/api/llm/test":
                cfg = db.get_llm_config(include_secret=True)
                res = run_coro(llm_client.test_llm_connection(cfg, db.get_system_settings()), timeout=25.0)
                self._send_json(200, res)
                return

            if path == "/api/pairs":
                p = db.upsert_pair(body)
                run_coro(engine.broadcast("state_changed", {"reason": "pair_created"}))
                self._send_json(201, {"pair": p})
                return

            if path == "/api/strategies":
                s = db.upsert_strategy(body)
                evt = db.append_event(
                    "strategy",
                    "⑥ 新增策略",
                    f"{s['name']} 已上线，绑定 {len(s['exchange_ids'])} 家交易所",
                    "cyan",
                )
                run_coro(engine.broadcast("flow_pulse", {"edge": "pairs_to_strategy", "event": evt}))
                run_coro(engine.broadcast("state_changed", {"reason": "strategy_created"}))
                self._send_json(201, {"strategy": s})
                return

            if path.startswith("/api/orders/") and path.endswith("/close"):
                ord_id = path.split("/")[3]
                closed = run_coro(engine.manual_close_order(ord_id, simulate_sl=False))
                if not closed:
                    self._send_json(404, {"error": "未找到可平仓的活跃订单"})
                    return
                self._send_json(200, {"order": closed})
                return

            if path.startswith("/api/orders/") and path.endswith("/simulate-sl"):
                ord_id = path.split("/")[3]
                closed = run_coro(engine.manual_close_order(ord_id, simulate_sl=True))
                if not closed:
                    self._send_json(404, {"error": "未找到可模拟止损的活跃订单"})
                    return
                self._send_json(200, {"order": closed})
                return

            if path.startswith("/api/reviews/") and path.endswith("/iterate-preview"):
                rev_id = path.split("/")[3]
                rev = db.get_review(rev_id)
                if not rev:
                    self._send_json(404, {"error": "复盘记录不存在"})
                    return
                strategies = {s["id"]: s for s in db.list_strategies()}
                strat = strategies.get(rev["strategy_id"])
                if not strat:
                    self._send_json(404, {"error": "关联策略不存在"})
                    return
                user_instruction = str(body.get("user_instruction", "")).strip()
                llm_cfg = db.get_llm_config(include_secret=True)
                proposal = run_coro(
                    llm_client.iterate_strategy_with_llm(
                        rev, strat, user_instruction, llm_cfg, db.get_system_settings()
                    ),
                    timeout=30.0,
                )
                self._send_json(200, {"proposal": proposal, "strategy": strat})
                return

            if path.startswith("/api/reviews/") and path.endswith("/apply"):
                rev_id = path.split("/")[3]
                rev = db.get_review(rev_id)
                if not rev:
                    self._send_json(404, {"error": "复盘记录不存在"})
                    return
                suggested_params = body.get("suggested_params") or rev["suggested_params"]
                updated_strat = db.apply_strategy_iteration(
                    rev["strategy_id"],
                    suggested_params,
                    strategy_type=body.get("strategy_type"),
                    timeframe=body.get("timeframe"),
                    logic_rules=body.get("logic_rules"),
                    user_instruction=str(body.get("user_instruction", "")),
                    change_summary=str(body.get("change_summary", "")),
                    review_id=rev_id,
                    model_used=str(body.get("model_used", "")),
                )
                db.update_review_status(rev_id, "APPLIED")
                evt = db.append_event(
                    "strategy",
                    "④→⑥ 策略已迭代升级",
                    f"{rev['strategy_name']} 升级至 v{updated_strat['version'] if updated_strat else '?'}：{body.get('change_summary') or '已应用优化方案'}",
                    "violet",
                )
                run_coro(engine.broadcast("flow_pulse", {"edge": "review_to_strategy", "event": evt}))
                run_coro(engine.broadcast("state_changed", {"reason": "review_applied"}))
                self._send_json(200, {"strategy": updated_strat})
                return

            if path.startswith("/api/reviews/") and path.endswith("/dismiss"):
                rev_id = path.split("/")[3]
                db.update_review_status(rev_id, "DISMISSED")
                run_coro(engine.broadcast("state_changed", {"reason": "review_dismissed"}))
                self._send_json(200, {"ok": True})
                return

            self._send_json(404, {"error": f"未知接口: {path}"})
        except ValueError as ve:
            self._send_json(400, {"error": str(ve)})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def do_PUT(self) -> None:
        path = urlparse(self.path).path
        try:
            body = self._read_json_body()

            if path == "/api/settings/gateway":
                if body.get("proxy_enabled") and body.get("proxy_url"):
                    validate_url(str(body["proxy_url"]), ("http", "https"))
                updated = db.update_system_settings(body)
                if async_loop:
                    # Re-sync WS connections so new ping/proxy params take effect immediately
                    for ex in db.list_exchanges():
                        if ex["is_enabled"] and ex["ws_enabled"]:
                            async_loop.call_soon_threadsafe(engine.ws_manager.reconnect_exchange, ex["id"])
                run_coro(engine.broadcast("state_changed", {"reason": "gateway_updated"}))
                self._send_json(200, {"settings": updated})
                return

            if path == "/api/settings/risk":
                updated = db.update_risk_config(body)
                evt = db.append_event(
                    "risk",
                    "⑤ 风控约束更新",
                    f"单仓上限 {updated['max_position_pct']}% · 日亏损熔断 -{updated['daily_max_loss_usdt']} USDT · 最低 R:R {updated['min_risk_reward']}",
                    "amber",
                )
                run_coro(engine.broadcast("flow_pulse", {"edge": "risk_to_audit", "event": evt}))
                run_coro(engine.broadcast("state_changed", {"reason": "risk_updated"}))
                self._send_json(200, {"risk": updated})
                return

            if path == "/api/llm":
                if body.get("provider") == "openai_compatible" and body.get("endpoint_url"):
                    validate_url(str(body["endpoint_url"]), ("http", "https"))
                updated = db.update_llm_config(body)
                run_coro(engine.broadcast("state_changed", {"reason": "llm_updated"}))
                self._send_json(200, {"llm": updated})
                return

            if path.startswith("/api/exchanges/"):
                ex_id = path.split("/")[3]
                if body.get("rest_url"):
                    validate_url(str(body["rest_url"]), ("http", "https"))
                if body.get("ws_url"):
                    validate_url(str(body["ws_url"]), ("ws", "wss"))
                if body.get("custom_proxy_url"):
                    validate_url(str(body["custom_proxy_url"]), ("http", "https"))
                ex = db.upsert_exchange(body, exchange_id=ex_id)
                if async_loop:
                    async_loop.call_soon_threadsafe(engine.ws_manager.reconnect_exchange, ex_id)
                run_coro(engine.broadcast("state_changed", {"reason": "exchange_updated"}))
                self._send_json(200, {"exchange": ex})
                return

            if path.startswith("/api/pairs/"):
                pid = path.split("/")[3]
                p = db.upsert_pair(body, pair_id=pid)
                run_coro(engine.broadcast("state_changed", {"reason": "pair_updated"}))
                self._send_json(200, {"pair": p})
                return

            if path.startswith("/api/strategies/"):
                sid = path.split("/")[3]
                s = db.upsert_strategy(body, strategy_id=sid)
                run_coro(engine.broadcast("state_changed", {"reason": "strategy_updated"}))
                self._send_json(200, {"strategy": s})
                return

            self._send_json(404, {"error": f"未知接口: {path}"})
        except ValueError as ve:
            self._send_json(400, {"error": str(ve)})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def do_DELETE(self) -> None:
        path = urlparse(self.path).path
        try:
            if path.startswith("/api/exchanges/"):
                ex_id = path.split("/")[3]
                db.delete_exchange(ex_id)
                if async_loop:
                    async_loop.call_soon_threadsafe(engine.ws_manager.sync_exchanges)
                run_coro(engine.broadcast("state_changed", {"reason": "exchange_deleted"}))
                self._send_json(200, {"ok": True})
                return

            if path.startswith("/api/pairs/"):
                pid = path.split("/")[3]
                db.delete_pair(pid)
                run_coro(engine.broadcast("state_changed", {"reason": "pair_deleted"}))
                self._send_json(200, {"ok": True})
                return

            if path.startswith("/api/strategies/"):
                sid = path.split("/")[3]
                db.delete_strategy(sid)
                run_coro(engine.broadcast("state_changed", {"reason": "strategy_deleted"}))
                self._send_json(200, {"ok": True})
                return

            self._send_json(404, {"error": f"未知接口: {path}"})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def _start_async_thread() -> threading.Event:
    ready = threading.Event()

    def _runner() -> None:
        global async_loop
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        async_loop = loop
        engine.start(loop)
        ready.set()
        try:
            loop.run_forever()
        finally:
            engine.stop()
            pending = asyncio.all_tasks(loop)
            for t in pending:
                t.cancel()
            loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
            loop.close()

    th = threading.Thread(target=_runner, daemon=True, name="aurum-asyncio")
    th.start()
    return ready


def main() -> None:
    db.init_db()
    ready = _start_async_thread()
    ready.wait(timeout=5.0)

    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer(("127.0.0.1", BACKEND_PORT), RequestHandler)
    print(f"[python-engine] Listening on http://127.0.0.1:{BACKEND_PORT}", flush=True)

    def _shutdown(signum: int, frame: Any) -> None:
        if async_loop:
            async_loop.call_soon_threadsafe(async_loop.stop)
        threading.Thread(target=server.shutdown, daemon=True).start()
        sys.exit(0)

    signal.signal(signal.SIGTERM, _shutdown)
    signal.signal(signal.SIGINT, _shutdown)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        _shutdown(signal.SIGINT, None)


if __name__ == "__main__":
    main()
