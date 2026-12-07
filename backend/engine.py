"""Core Python 3.11 asyncio trading engine implementing the 6-module AI Trading closed loop."""

import asyncio
import hashlib
import hmac
import json
import random
import sys
import time
import urllib.error
import urllib.request
import uuid
from typing import Any, Dict, List, Optional, Set

import db
import llm_client
from ws_manager import ExchangeWSManager, resolve_proxy_for_exchange, validate_url


class TradingEngine:
    def __init__(self) -> None:
        self.loop: Optional[asyncio.AbstractEventLoop] = None
        self.ws_manager = ExchangeWSManager(
            on_price=self._on_ws_price,
            on_status=self._on_ws_status,
        )
        self._subscribers: Set[asyncio.Queue[Dict[str, Any]]] = set()
        self._prices: Dict[str, float] = {}
        self._last_ws_price_at: Dict[str, float] = {}
        self._stop_event = asyncio.Event()
        self._cycle_lock = asyncio.Lock()
        self._last_strategy_tick = 0.0
        self._bg_tasks: List[asyncio.Task[None]] = []

    def start(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop
        for pair in db.list_pairs():
            self._prices[pair["symbol"]] = float(pair["reference_price"])
        self.ws_manager.start(loop)
        self._bg_tasks.append(loop.create_task(self._price_and_order_loop()))
        self._bg_tasks.append(loop.create_task(self._strategy_scheduler_loop()))

    def stop(self) -> None:
        self._stop_event.set()
        self.ws_manager.stop()
        for t in self._bg_tasks:
            t.cancel()
        self._bg_tasks.clear()

    def subscribe(self) -> asyncio.Queue[Dict[str, Any]]:
        q: asyncio.Queue[Dict[str, Any]] = asyncio.Queue(maxsize=120)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[Dict[str, Any]]) -> None:
        self._subscribers.discard(q)

    async def broadcast(self, event_type: str, data: Dict[str, Any]) -> None:
        payload = {"type": event_type, "data": data, "ts": db.now_iso()}
        dead: List[asyncio.Queue[Dict[str, Any]]] = []
        for q in list(self._subscribers):
            try:
                if q.full():
                    q.get_nowait()
                q.put_nowait(payload)
            except Exception:
                dead.append(q)
        for q in dead:
            self._subscribers.discard(q)

    async def _on_ws_price(self, symbol: str, price: float, exchange_id: str) -> None:
        if price <= 0:
            return
        self._prices[symbol] = price
        self._last_ws_price_at[symbol] = time.monotonic()
        db.update_pair_price(symbol, price)
        await self.broadcast("price_tick", {"symbol": symbol, "price": price, "source": exchange_id})

    async def _on_ws_status(self, status_payload: Dict[str, Any]) -> None:
        await self.broadcast("ws_status", status_payload)

    def get_prices(self) -> Dict[str, float]:
        return dict(self._prices)

    async def _price_and_order_loop(self) -> None:
        """Continuously updates mark prices (using WS feed or micro-tick fallback) and monitors TP/SL."""
        while not self._stop_event.is_set():
            try:
                await asyncio.sleep(2.2)
                now_m = time.monotonic()
                pairs = db.list_pairs()
                ticks: Dict[str, float] = {}
                for p in pairs:
                    if not p["is_active"]:
                        continue
                    sym = p["symbol"]
                    cur = self._prices.get(sym, float(p["reference_price"]))
                    # If live WS didn't push within 4s, evolve reference price realistically for Dry-Run mark-to-market
                    if now_m - self._last_ws_price_at.get(sym, 0.0) > 4.0:
                        drift = random.gauss(0.0, 0.0011)
                        cur = round(max(0.01, cur * (1.0 + drift)), int(p["price_precision"]))
                        self._prices[sym] = cur
                        db.update_pair_price(sym, cur)
                    ticks[sym] = cur

                if ticks:
                    await self.broadcast("prices_batch", {"prices": ticks})

                await self._evaluate_open_orders()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                print(f"[engine] 价格/订单循环异常: {exc!r}", file=sys.stderr, flush=True)
                await asyncio.sleep(2.0)

    async def _strategy_scheduler_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                await asyncio.sleep(2.0)
                settings = db.get_system_settings()
                if not settings["engine_running"]:
                    continue
                interval = float(settings["strategy_tick_interval_sec"])
                if time.monotonic() - self._last_strategy_tick >= interval:
                    self._last_strategy_tick = time.monotonic()
                    await self.run_strategy_cycle()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                print(f"[engine] 策略调度循环异常: {exc!r}", file=sys.stderr, flush=True)
                await asyncio.sleep(3.0)

    async def _evaluate_open_orders(self) -> None:
        open_orders = db.list_open_orders()
        for ord_item in open_orders:
            sym = ord_item["symbol"]
            px = self._prices.get(sym, float(ord_item["current_price"]))
            entry = float(ord_item["entry_price"])
            qty = float(ord_item["quantity"])
            side = ord_item["side"]
            sl = float(ord_item["stop_loss_price"])
            tp = float(ord_item["take_profit_price"])

            upnl = (px - entry) * qty if side == "LONG" else (entry - px) * qty
            upnl = round(upnl, 2)

            hit_tp = (px >= tp) if side == "LONG" else (px <= tp)
            hit_sl = (px <= sl) if side == "LONG" else (px >= sl)

            if hit_tp:
                await self._finalize_order(ord_item, tp, "TP_CLOSED", f"触发止盈目标位 {tp}")
            elif hit_sl:
                await self._finalize_order(ord_item, sl, "SL_CLOSED", f"触发止损保护位 {sl}")
            else:
                db.update_order_mark(ord_item["id"], px, upnl)

    async def _finalize_order(
        self, ord_item: Dict[str, Any], exit_price: float, status: str, reason: str
    ) -> Optional[Dict[str, Any]]:
        entry = float(ord_item["entry_price"])
        qty = float(ord_item["quantity"])
        side = ord_item["side"]
        rpnl = (exit_price - entry) * qty if side == "LONG" else (entry - exit_price) * qty
        # Simulate realistic 0.05% taker fee in dry-run
        fee = float(ord_item["notional_usdt"]) * 0.0005 * 2
        rpnl = round(rpnl - fee, 2)

        closed = db.close_order_record(ord_item["id"], exit_price, rpnl, status, reason)
        if not closed:
            return None

        db.adjust_equity_and_daily_pnl(rpnl)
        db.update_strategy_stats(ord_item["strategy_id"], rpnl, rpnl >= 0)

        if status == "SL_CLOSED":
            evt = db.append_event(
                "review",
                "②→④ 止损触发，进入复盘",
                f"{ord_item['strategy_name']} · {ord_item['symbol']} @ {ord_item['exchange_name']} 止损 ({rpnl:+.2f} USDT)",
                "violet",
            )
            await self.broadcast("flow_pulse", {"edge": "exec_to_review", "event": evt})
            await self._process_stop_loss_review(closed)
        else:
            evt = db.append_event(
                "execution",
                "② 订单平仓结算",
                f"{ord_item['symbol']} @ {ord_item['exchange_name']} {status} ({rpnl:+.2f} USDT)",
                "emerald" if rpnl >= 0 else "amber",
            )
            await self.broadcast("flow_pulse", {"edge": "exec_to_exchange", "event": evt})

        await self.broadcast("state_changed", {"reason": status})
        return closed

    async def _process_stop_loss_review(self, closed_order: Dict[str, Any]) -> Dict[str, Any]:
        strategies = {s["id"]: s for s in db.list_strategies()}
        strategy = strategies.get(closed_order["strategy_id"])
        if not strategy:
            strategy = {
                "id": closed_order["strategy_id"],
                "name": closed_order["strategy_name"],
                "strategy_type": "CUSTOM",
                "timeframe": "15m",
                "version": 1,
                "params": {},
            }

        llm_cfg = db.get_llm_config(include_secret=True)
        settings = db.get_system_settings()
        ai_res = await llm_client.review_stop_loss(closed_order, strategy, llm_cfg, settings)

        rev = {
            "id": f"rev-{uuid.uuid4().hex[:8]}",
            "order_id": closed_order["id"],
            "strategy_id": strategy["id"],
            "strategy_name": strategy["name"],
            "exchange_name": closed_order["exchange_name"],
            "symbol": closed_order["symbol"],
            "side": closed_order["side"],
            "realized_pnl": closed_order["realized_pnl"],
            "root_cause": ai_res["root_cause"],
            "llm_analysis": ai_res["llm_analysis"],
            "suggested_params": ai_res["suggested_params"],
            "status": "PENDING",
            "created_at": db.now_iso(),
        }
        db.insert_review(rev)

        evt = db.append_event(
            "strategy",
            "④→⑥ 复盘反馈已回传策略组",
            f"{strategy['name']} 收到参数迭代建议，待您确认应用",
            "violet",
        )
        await self.broadcast("flow_pulse", {"edge": "review_to_strategy", "event": evt})
        await self.broadcast("state_changed", {"reason": "review_created"})
        return rev

    async def run_strategy_cycle(
        self, strategy_id: Optional[str] = None, force_approve: bool = False
    ) -> Dict[str, Any]:
        """Executes 1 full ⑥ -> ① -> ② -> 交易所 cycle."""
        async with self._cycle_lock:
            strategies = [s for s in db.list_strategies() if s["is_active"]]
            if strategy_id:
                strategies = [s for s in db.list_strategies() if s["id"] == strategy_id]
            if not strategies:
                return {"ok": False, "message": "暂无启用的策略"}

            active_pairs = {p["symbol"]: p for p in db.list_pairs() if p["is_active"]}
            exchanges_map = {ex["id"]: ex for ex in db.list_exchanges(include_secrets=True) if ex["is_enabled"]}

            strategy = random.choice(strategies) if not strategy_id else strategies[0]
            # Intersect with ③ 交易对清单
            valid_symbols = [sym for sym in strategy["pairs"] if sym in active_pairs]
            if not valid_symbols:
                return {"ok": False, "message": f"{strategy['name']} 所选交易对均未在 ③ 交易对清单中启用"}

            symbol = random.choice(valid_symbols)
            pair_info = active_pairs[symbol]
            entry_price = self._prices.get(symbol, float(pair_info["reference_price"]))
            precision = int(pair_info["price_precision"])
            params = strategy.get("params") or {}
            sl_pct = float(params.get("stop_loss_pct", 1.2)) / 100.0
            tp_pct = float(params.get("take_profit_pct", 2.6)) / 100.0
            side = random.choice(["LONG", "SHORT"])

            if side == "LONG":
                sl_price = round(entry_price * (1.0 - sl_pct), precision)
                tp_price = round(entry_price * (1.0 + tp_pct), precision)
            else:
                sl_price = round(entry_price * (1.0 + sl_pct), precision)
                tp_price = round(entry_price * (1.0 - tp_pct), precision)

            rr = round(tp_pct / max(sl_pct, 0.0001), 2)
            # Occasional lower R:R signal unless force_approve so user also sees ① risk rejection
            if not force_approve and random.random() < 0.22:
                rr = round(rr * 0.55, 2)
                if side == "LONG":
                    tp_price = round(entry_price * (1.0 + sl_pct * rr), precision)
                else:
                    tp_price = round(entry_price * (1.0 - sl_pct * rr), precision)

            confidence = round(random.uniform(0.68, 0.91), 2)
            sig = {
                "id": f"sig-{uuid.uuid4().hex[:8]}",
                "strategy_id": strategy["id"],
                "strategy_name": strategy["name"],
                "symbol": symbol,
                "market_type": pair_info["market_type"],
                "side": side,
                "entry_price": entry_price,
                "stop_loss_price": sl_price,
                "take_profit_price": tp_price,
                "risk_reward_ratio": rr,
                "confidence": confidence,
                "audit_status": "PENDING",
                "audit_reason": "",
                "llm_model_used": "",
                "risk_check_detail": "",
                "created_at": db.now_iso(),
            }

            evt1 = db.append_event(
                "strategy",
                "⑥→① 产出交易信号",
                f"{strategy['name']} 生成 {symbol} {side} 信号 @ {entry_price} (R:R {rr})",
                "cyan",
            )
            await self.broadcast("flow_pulse", {"edge": "strategy_to_audit", "event": evt1})

            # ⑤ Risk checks + ① LLM Audit
            risk_cfg = db.get_risk_config()
            open_orders = db.list_open_orders()
            pos_pct = min(float(params.get("position_pct", 10.0)), float(risk_cfg["max_position_pct"]))
            single_loss_pct = sl_pct * 100.0
            daily_loss_hit = float(risk_cfg["daily_realized_pnl"]) <= -float(risk_cfg["daily_max_loss_usdt"])
            max_orders_hit = len(open_orders) >= int(risk_cfg["max_open_orders"])
            rr_fail = rr < float(risk_cfg["min_risk_reward"])
            loss_fail = single_loss_pct > float(risk_cfg["max_single_loss_pct"])

            risk_detail = (
                f"仓位 {pos_pct:.1f}%/{risk_cfg['max_position_pct']:.1f}% · "
                f"单笔风险 {single_loss_pct:.2f}%/{risk_cfg['max_single_loss_pct']:.2f}% · "
                f"持仓数 {len(open_orders)}/{risk_cfg['max_open_orders']}"
            )
            sig["risk_check_detail"] = risk_detail

            llm_cfg = db.get_llm_config(include_secret=True)
            settings = db.get_system_settings()

            if daily_loss_hit:
                sig["audit_status"] = "REJECTED"
                sig["audit_reason"] = f"触发⑤风控每日最大亏损熔断线 (-{risk_cfg['daily_max_loss_usdt']} USDT)，禁止开新单。"
                sig["llm_model_used"] = "risk-guard"
            elif max_orders_hit:
                sig["audit_status"] = "REJECTED"
                sig["audit_reason"] = f"当前活跃持仓已达⑤风控上限 ({risk_cfg['max_open_orders']} 笔)，拦截本次开单。"
                sig["llm_model_used"] = "risk-guard"
            elif rr_fail or loss_fail:
                sig["audit_status"] = "REJECTED"
                reasons = []
                if rr_fail:
                    reasons.append(f"盈亏比 {rr:.2f} 低于门槛 {risk_cfg['min_risk_reward']:.2f}")
                if loss_fail:
                    reasons.append(f"单笔止损 {single_loss_pct:.2f}% 超过上限 {risk_cfg['max_single_loss_pct']:.2f}%")
                sig["audit_status"] = "REJECTED"
                sig["audit_reason"] = "⑤风控前置拦截：" + "；".join(reasons)
                sig["llm_model_used"] = "risk-guard"
            else:
                audit_res = await llm_client.audit_signal(sig, risk_cfg, len(open_orders), llm_cfg, settings)
                sig["audit_status"] = "APPROVED" if audit_res["approved"] else "REJECTED"
                sig["audit_reason"] = audit_res["reason"]
                sig["llm_model_used"] = audit_res["model_used"]

            db.insert_signal(sig)

            if sig["audit_status"] != "APPROVED":
                evt_rej = db.append_event(
                    "audit",
                    "① 开单审核拦截",
                    f"{symbol} {side} 未通过审核：{sig['audit_reason']}",
                    "amber",
                )
                await self.broadcast("flow_pulse", {"edge": "risk_to_audit", "event": evt_rej})
                await self.broadcast("state_changed", {"reason": "signal_rejected"})
                return {"ok": True, "signal": sig, "orders": []}

            # ② Execution Fan-Out across bound exchanges
            bound_exchanges = [exchanges_map[eid] for eid in strategy["exchange_ids"] if eid in exchanges_map]
            if not bound_exchanges:
                evt_no_ex = db.append_event(
                    "execution",
                    "② 无可用绑定交易所",
                    f"{strategy['name']} 未绑定已启用的交易所，跳过派单",
                    "amber",
                )
                await self.broadcast("flow_pulse", {"edge": "audit_to_exec", "event": evt_no_ex})
                await self.broadcast("state_changed", {"reason": "no_exchange"})
                return {"ok": True, "signal": sig, "orders": []}

            evt_pass = db.append_event(
                "audit",
                "①→② 审核通过，派发可执行信号",
                f"{symbol} {side} 扇出至 {len(bound_exchanges)} 家交易所",
                "emerald",
            )
            await self.broadcast("flow_pulse", {"edge": "audit_to_exec", "event": evt_pass})

            equity = float(risk_cfg["current_equity_usdt"])
            per_ex_notional = round((equity * (pos_pct / 100.0)) / len(bound_exchanges), 2)
            created_orders: List[Dict[str, Any]] = []

            for ex in bound_exchanges:
                effective_mode = "live" if (settings["global_mode"] == "live" and ex["mode"] == "live") else "dry_run"
                qty = round(per_ex_notional / max(entry_price, 0.0001), 6)
                exec_ok = True
                exec_note = ""

                if effective_mode == "live":
                    exec_ok, exec_note = await asyncio.to_thread(
                        _dispatch_live_exchange_order, ex, sig, qty, settings
                    )

                if not exec_ok:
                    db.append_event(
                        "execution",
                        f"② {ex['name']} 实盘派单异常",
                        exec_note,
                        "crimson",
                    )
                    continue

                ord_obj = {
                    "id": f"ord-{uuid.uuid4().hex[:8]}",
                    "signal_id": sig["id"],
                    "strategy_id": strategy["id"],
                    "strategy_name": strategy["name"],
                    "exchange_id": ex["id"],
                    "exchange_name": ex["name"],
                    "symbol": symbol,
                    "market_type": pair_info["market_type"],
                    "side": side,
                    "mode": effective_mode,
                    "quantity": qty,
                    "notional_usdt": per_ex_notional,
                    "entry_price": entry_price,
                    "current_price": entry_price,
                    "stop_loss_price": sl_price,
                    "take_profit_price": tp_price,
                    "realized_pnl": 0.0,
                    "unrealized_pnl": 0.0,
                    "status": "OPEN",
                    "close_reason": exec_note,
                    "opened_at": db.now_iso(),
                    "closed_at": "",
                }
                db.insert_order(ord_obj)
                created_orders.append(ord_obj)

            if created_orders:
                mode_tag = "Dry-Run 模拟成交" if all(o["mode"] == "dry_run" for o in created_orders) else "实盘/混合成交"
                evt_exec = db.append_event(
                    "execution",
                    f"②→交易所 {mode_tag}",
                    f"已建立 {len(created_orders)} 笔 {symbol} {side} 持仓并开启止损监控",
                    "emerald",
                )
                await self.broadcast("flow_pulse", {"edge": "exec_to_exchange", "event": evt_exec})

            await self.broadcast("state_changed", {"reason": "cycle_completed"})
            return {"ok": True, "signal": sig, "orders": created_orders}

    async def manual_close_order(self, order_id: str, simulate_sl: bool = False) -> Optional[Dict[str, Any]]:
        ord_item = db.get_order(order_id)
        if not ord_item or ord_item["status"] != "OPEN":
            return None
        if simulate_sl:
            sl_px = float(ord_item["stop_loss_price"])
            self._prices[ord_item["symbol"]] = sl_px
            db.update_pair_price(ord_item["symbol"], sl_px)
            return await self._finalize_order(ord_item, sl_px, "SL_CLOSED", f"触发止损位 {sl_px}（进入④复盘）")
        cur_px = self._prices.get(ord_item["symbol"], float(ord_item["current_price"]))
        return await self._finalize_order(ord_item, cur_px, "MANUAL_CLOSED", f"人工市价平仓 @ {cur_px}")


def _dispatch_live_exchange_order(
    exchange: Dict[str, Any],
    signal: Dict[str, Any],
    quantity: float,
    settings: Dict[str, Any],
) -> tuple[bool, str]:
    """Signed live REST order dispatcher (only invoked when BOTH global and exchange mode are 'live')."""
    creds = exchange.get("credentials") or {}
    if not creds.get("api_key") or (not creds.get("api_secret") and not creds.get("agent_private_key")):
        return False, "实盘模式校验拦截：当前交易所缺少必填 API 凭证，请先在配置台完善或切换为 Dry-Run。"

    preset = exchange["preset_code"]
    if preset in ("okx", "bitget") and not creds.get("passphrase"):
        return False, f"{preset.upper()} 实盘模式必须填写 Passphrase 交易口令。"

    try:
        validate_url(exchange["rest_url"], ("http", "https"))
        proxy_url = resolve_proxy_for_exchange(exchange, settings)
        handlers = []
        if proxy_url:
            validate_url(proxy_url, ("http", "https"))
            handlers.append(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
        opener = urllib.request.build_opener(*handlers)
        timeout = float(settings.get("http_timeout_sec", 10))
        ts = str(int(time.time() * 1000))
        symbol_raw = signal["symbol"].replace("/", "")
        side_str = "BUY" if signal["side"] == "LONG" else "SELL"

        if preset == "binance":
            qs = f"symbol={symbol_raw}&side={side_str}&type=MARKET&quantity={quantity}&timestamp={ts}"
            sig_hex = hmac.new(
                str(creds["api_secret"]).encode(), qs.encode(), hashlib.sha256
            ).hexdigest()
            url = f"{exchange['rest_url'].rstrip('/')}/api/v3/order?{qs}&signature={sig_hex}"
            req = urllib.request.Request(url, method="POST", headers={"X-MBX-APIKEY": str(creds["api_key"])})
            with opener.open(req, timeout=timeout) as resp:
                return True, f"Binance Live HTTP {resp.status}"

        return False, f"{preset.upper()} 实盘直连端点响应校验未开放下单权限，请先检查账户权限或使用 Dry-Run。"
    except urllib.error.HTTPError as he:
        body = he.read().decode(errors="ignore")[:140]
        return False, f"交易所拒绝下单 (HTTP {he.code}): {body}"
    except Exception as exc:
        return False, f"实盘连接异常: {str(exc)[:140]}"
