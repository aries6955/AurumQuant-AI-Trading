"""SQLite persistence layer for the AurumQuant Python async trading engine."""

import json
import os
import sqlite3
import threading
import time
import uuid
from typing import Any, Dict, List, Optional

from exchange_schemas import EXCHANGE_SCHEMAS, get_schema, mask_credentials, mask_value, merge_credentials

DB_PATH = os.environ.get(
    "TRADING_DB_PATH",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "trading.db"),
)

_DB_LOCK = threading.RLock()


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db() -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS system_settings (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    proxy_enabled INTEGER NOT NULL DEFAULT 0,
                    proxy_url TEXT NOT NULL DEFAULT '',
                    proxy_bypass TEXT NOT NULL DEFAULT 'localhost,127.0.0.1',
                    http_timeout_sec INTEGER NOT NULL DEFAULT 10,
                    ws_ping_interval_sec INTEGER NOT NULL DEFAULT 20,
                    ws_pong_timeout_sec INTEGER NOT NULL DEFAULT 10,
                    ws_reconnect_max_delay_sec INTEGER NOT NULL DEFAULT 30,
                    strategy_tick_interval_sec INTEGER NOT NULL DEFAULT 12,
                    gateway_max_concurrency INTEGER NOT NULL DEFAULT 8,
                    engine_running INTEGER NOT NULL DEFAULT 1,
                    global_mode TEXT NOT NULL DEFAULT 'dry_run',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS exchanges (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    preset_code TEXT NOT NULL,
                    credentials_json TEXT NOT NULL DEFAULT '{}',
                    rest_url TEXT NOT NULL,
                    ws_url TEXT NOT NULL,
                    use_global_proxy INTEGER NOT NULL DEFAULT 1,
                    custom_proxy_url TEXT NOT NULL DEFAULT '',
                    ws_enabled INTEGER NOT NULL DEFAULT 1,
                    mode TEXT NOT NULL DEFAULT 'dry_run',
                    is_enabled INTEGER NOT NULL DEFAULT 1,
                    ws_status TEXT NOT NULL DEFAULT 'DISCONNECTED',
                    ws_latency_ms INTEGER NOT NULL DEFAULT 0,
                    ws_reconnect_count INTEGER NOT NULL DEFAULT 0,
                    ws_last_error TEXT NOT NULL DEFAULT '',
                    last_heartbeat_at TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS trading_pairs (
                    id TEXT PRIMARY KEY,
                    symbol TEXT NOT NULL UNIQUE,
                    market_type TEXT NOT NULL DEFAULT 'PERP',
                    base_asset TEXT NOT NULL,
                    quote_asset TEXT NOT NULL,
                    reference_price REAL NOT NULL DEFAULT 0,
                    price_precision INTEGER NOT NULL DEFAULT 2,
                    is_active INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS risk_config (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    max_position_pct REAL NOT NULL DEFAULT 15.0,
                    max_single_loss_pct REAL NOT NULL DEFAULT 1.5,
                    daily_max_loss_usdt REAL NOT NULL DEFAULT 500.0,
                    min_risk_reward REAL NOT NULL DEFAULT 1.8,
                    initial_equity_usdt REAL NOT NULL DEFAULT 25000.0,
                    current_equity_usdt REAL NOT NULL DEFAULT 25642.80,
                    daily_realized_pnl REAL NOT NULL DEFAULT 184.50,
                    max_open_orders INTEGER NOT NULL DEFAULT 6,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS llm_configs (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    provider TEXT NOT NULL DEFAULT 'gemini',
                    model_name TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
                    endpoint_url TEXT NOT NULL DEFAULT 'https://api.openai.com/v1',
                    custom_api_key TEXT NOT NULL DEFAULT '',
                    thinking_level TEXT NOT NULL DEFAULT 'MEDIUM',
                    audit_prompt TEXT NOT NULL,
                    review_prompt TEXT NOT NULL,
                    enable_order_audit INTEGER NOT NULL DEFAULT 1,
                    enable_post_review INTEGER NOT NULL DEFAULT 1,
                    enable_strategy_iter INTEGER NOT NULL DEFAULT 1,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS strategies (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    strategy_type TEXT NOT NULL,
                    timeframe TEXT NOT NULL DEFAULT '15m',
                    pairs_json TEXT NOT NULL DEFAULT '[]',
                    params_json TEXT NOT NULL DEFAULT '{}',
                    logic_rules TEXT NOT NULL DEFAULT '',
                    last_iteration_note TEXT NOT NULL DEFAULT '',
                    version INTEGER NOT NULL DEFAULT 1,
                    is_active INTEGER NOT NULL DEFAULT 1,
                    win_count INTEGER NOT NULL DEFAULT 0,
                    loss_count INTEGER NOT NULL DEFAULT 0,
                    total_pnl REAL NOT NULL DEFAULT 0.0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS strategy_iterations (
                    id TEXT PRIMARY KEY,
                    strategy_id TEXT NOT NULL,
                    review_id TEXT NOT NULL DEFAULT '',
                    version_from INTEGER NOT NULL,
                    version_to INTEGER NOT NULL,
                    user_instruction TEXT NOT NULL DEFAULT '',
                    change_summary TEXT NOT NULL DEFAULT '',
                    diff_json TEXT NOT NULL DEFAULT '{}',
                    model_used TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (strategy_id) REFERENCES strategies(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS strategy_exchanges (
                    strategy_id TEXT NOT NULL,
                    exchange_id TEXT NOT NULL,
                    PRIMARY KEY (strategy_id, exchange_id),
                    FOREIGN KEY (strategy_id) REFERENCES strategies(id) ON DELETE CASCADE,
                    FOREIGN KEY (exchange_id) REFERENCES exchanges(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS signals (
                    id TEXT PRIMARY KEY,
                    strategy_id TEXT NOT NULL,
                    strategy_name TEXT NOT NULL,
                    symbol TEXT NOT NULL,
                    market_type TEXT NOT NULL,
                    side TEXT NOT NULL,
                    entry_price REAL NOT NULL,
                    stop_loss_price REAL NOT NULL,
                    take_profit_price REAL NOT NULL,
                    risk_reward_ratio REAL NOT NULL,
                    confidence REAL NOT NULL DEFAULT 0.75,
                    audit_status TEXT NOT NULL,
                    audit_reason TEXT NOT NULL,
                    llm_model_used TEXT NOT NULL DEFAULT '',
                    risk_check_detail TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS orders (
                    id TEXT PRIMARY KEY,
                    signal_id TEXT NOT NULL,
                    strategy_id TEXT NOT NULL,
                    strategy_name TEXT NOT NULL,
                    exchange_id TEXT NOT NULL,
                    exchange_name TEXT NOT NULL,
                    symbol TEXT NOT NULL,
                    market_type TEXT NOT NULL,
                    side TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    quantity REAL NOT NULL,
                    notional_usdt REAL NOT NULL,
                    entry_price REAL NOT NULL,
                    current_price REAL NOT NULL,
                    stop_loss_price REAL NOT NULL,
                    take_profit_price REAL NOT NULL,
                    realized_pnl REAL NOT NULL DEFAULT 0.0,
                    unrealized_pnl REAL NOT NULL DEFAULT 0.0,
                    status TEXT NOT NULL DEFAULT 'OPEN',
                    close_reason TEXT NOT NULL DEFAULT '',
                    opened_at TEXT NOT NULL,
                    closed_at TEXT NOT NULL DEFAULT ''
                );

                CREATE TABLE IF NOT EXISTS post_trade_reviews (
                    id TEXT PRIMARY KEY,
                    order_id TEXT NOT NULL,
                    strategy_id TEXT NOT NULL,
                    strategy_name TEXT NOT NULL,
                    exchange_name TEXT NOT NULL,
                    symbol TEXT NOT NULL,
                    side TEXT NOT NULL,
                    realized_pnl REAL NOT NULL,
                    root_cause TEXT NOT NULL,
                    llm_analysis TEXT NOT NULL,
                    suggested_params_json TEXT NOT NULL DEFAULT '{}',
                    status TEXT NOT NULL DEFAULT 'PENDING',
                    created_at TEXT NOT NULL,
                    applied_at TEXT NOT NULL DEFAULT ''
                );

                CREATE TABLE IF NOT EXISTS pipeline_events (
                    id TEXT PRIMARY KEY,
                    stage TEXT NOT NULL,
                    title TEXT NOT NULL,
                    detail TEXT NOT NULL,
                    tone TEXT NOT NULL DEFAULT 'amber',
                    created_at TEXT NOT NULL
                );
                """
            )
            conn.commit()
            _ensure_migrations(conn)
            _seed_defaults(conn)
        finally:
            conn.close()


def _ensure_migrations(conn: sqlite3.Connection) -> None:
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(strategies)").fetchall()}
    if "logic_rules" not in cols:
        conn.execute("ALTER TABLE strategies ADD COLUMN logic_rules TEXT NOT NULL DEFAULT ''")
    if "last_iteration_note" not in cols:
        conn.execute("ALTER TABLE strategies ADD COLUMN last_iteration_note TEXT NOT NULL DEFAULT ''")
    default_rules = {
        "strat-momentum": "当 EMA(9) 上穿 EMA(21) 且成交量高于 20 周期均值 1.2 倍时顺势开多；反之开空，要求止盈/止损比 >= 2.0。",
        "strat-breakout": "价格有效突破近 20 根 K 线布林带上下轨并伴随 ATR 扩张时顺突破方向建仓，回踩中轨离场。",
        "strat-reversion": "价格偏离布林均值超过 2.0 倍标准差且 RSI 进入超买/超卖区间时轻仓逆势均值回归。",
    }
    conn.execute("UPDATE llm_configs SET model_name = 'gemini-2.5-flash' WHERE model_name = 'gemini-4-hydrogen'")
    for sid, rules in default_rules.items():
        conn.execute("UPDATE strategies SET logic_rules = ? WHERE id = ? AND logic_rules = ''", (rules, sid))
    conn.commit()


def _seed_defaults(conn: sqlite3.Connection) -> None:
    now = now_iso()
    if conn.execute("SELECT COUNT(*) FROM system_settings").fetchone()[0] == 0:
        conn.execute(
            """
            INSERT INTO system_settings (
                id, proxy_enabled, proxy_url, proxy_bypass, http_timeout_sec,
                ws_ping_interval_sec, ws_pong_timeout_sec, ws_reconnect_max_delay_sec,
                strategy_tick_interval_sec, gateway_max_concurrency, engine_running,
                global_mode, updated_at
            ) VALUES (1, 0, '', 'localhost,127.0.0.1', 10, 20, 10, 30, 14, 8, 1, 'dry_run', ?)
            """,
            (now,),
        )

    if conn.execute("SELECT COUNT(*) FROM risk_config").fetchone()[0] == 0:
        conn.execute(
            """
            INSERT INTO risk_config (
                id, max_position_pct, max_single_loss_pct, daily_max_loss_usdt,
                min_risk_reward, initial_equity_usdt, current_equity_usdt,
                daily_realized_pnl, max_open_orders, updated_at
            ) VALUES (1, 15.0, 1.5, 500.0, 1.8, 25000.0, 25486.40, 142.30, 6, ?)
            """,
            (now,),
        )

    if conn.execute("SELECT COUNT(*) FROM llm_configs").fetchone()[0] == 0:
        conn.execute(
            """
            INSERT INTO llm_configs (
                id, provider, model_name, endpoint_url, custom_api_key, thinking_level,
                audit_prompt, review_prompt, enable_order_audit, enable_post_review,
                enable_strategy_iter, updated_at
            ) VALUES (1, 'gemini', 'gemini-2.5-flash', 'https://api.openai.com/v1', '', 'MEDIUM', ?, ?, 1, 1, 1, ?)
            """,
            (
                "你是资深量化风控审核官。请基于策略信号、盈亏比(R:R)、交易对市场环境与⑤风险管理约束，"
                "严谨评估是否放行开单，给出 concise 的中文审核结论。",
                "你是量化交易复盘专家。针对触发止损的单子，结合入场价、止损幅度与策略参数，"
                "给出客观的止损归因与可执行的策略参数迭代建议。",
                now,
            ),
        )

    if conn.execute("SELECT COUNT(*) FROM exchanges").fetchone()[0] == 0:
        exchanges = [
            (
                "ex-binance",
                "Binance 主力账户",
                "binance",
                json.dumps({"api_key": "", "api_secret": "", "testnet": False}),
                EXCHANGE_SCHEMAS["binance"]["default_rest_url"],
                EXCHANGE_SCHEMAS["binance"]["default_ws_url"],
                1,
                "",
                1,
                "dry_run",
                1,
                "RECONNECTING",
                0,
                0,
                "",
                now,
                now,
            ),
            (
                "ex-okx",
                "OKX 永续合约",
                "okx",
                json.dumps({"api_key": "", "api_secret": "", "passphrase": "", "simulated_flag": True}),
                EXCHANGE_SCHEMAS["okx"]["default_rest_url"],
                EXCHANGE_SCHEMAS["okx"]["default_ws_url"],
                1,
                "",
                1,
                "dry_run",
                1,
                "RECONNECTING",
                0,
                0,
                "",
                now,
                now,
            ),
            (
                "ex-bybit",
                "Bybit 统一账户",
                "bybit",
                json.dumps({"api_key": "", "api_secret": "", "account_type": "UNIFIED"}),
                EXCHANGE_SCHEMAS["bybit"]["default_rest_url"],
                EXCHANGE_SCHEMAS["bybit"]["default_ws_url"],
                1,
                "",
                1,
                "dry_run",
                1,
                "RECONNECTING",
                0,
                0,
                "",
                now,
                now,
            ),
        ]
        conn.executemany(
            """
            INSERT INTO exchanges (
                id, name, preset_code, credentials_json, rest_url, ws_url,
                use_global_proxy, custom_proxy_url, ws_enabled, mode, is_enabled,
                ws_status, ws_latency_ms, ws_reconnect_count, ws_last_error,
                last_heartbeat_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            exchanges,
        )

    if conn.execute("SELECT COUNT(*) FROM trading_pairs").fetchone()[0] == 0:
        pairs = [
            ("pair-btc", "BTC/USDT", "PERP", "BTC", "USDT", 96420.5, 1, 1, now),
            ("pair-eth", "ETH/USDT", "PERP", "ETH", "USDT", 3485.2, 2, 1, now),
            ("pair-sol", "SOL/USDT", "PERP", "SOL", "USDT", 218.6, 2, 1, now),
            ("pair-bnb", "BNB/USDT", "SPOT", "BNB", "USDT", 684.4, 2, 1, now),
        ]
        conn.executemany(
            """
            INSERT INTO trading_pairs (
                id, symbol, market_type, base_asset, quote_asset, reference_price,
                price_precision, is_active, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            pairs,
        )

    if conn.execute("SELECT COUNT(*) FROM strategies").fetchone()[0] == 0:
        strategies = [
            (
                "strat-momentum",
                "策略 1 · 双均线趋势动量",
                "EMA_MOMENTUM",
                "15m",
                json.dumps(["BTC/USDT", "ETH/USDT"]),
                json.dumps({"stop_loss_pct": 1.2, "take_profit_pct": 2.8, "position_pct": 10.0, "atr_multiplier": 1.6, "signal_sensitivity": 0.72}),
                "当 EMA(9) 上穿 EMA(21) 且成交量高于 20 周期均值 1.2 倍时顺势开多；反之开空，要求止盈/止损比 >= 2.0。",
                "",
                2,
                1,
                7,
                2,
                418.60,
                now,
                now,
            ),
            (
                "strat-breakout",
                "策略 2 · 波动率突破共振",
                "VOLATILITY_BREAKOUT",
                "1h",
                json.dumps(["SOL/USDT", "BTC/USDT"]),
                json.dumps({"stop_loss_pct": 1.5, "take_profit_pct": 3.6, "position_pct": 8.0, "atr_multiplier": 2.0, "signal_sensitivity": 0.68}),
                "价格有效突破近 20 根 K 线布林带上下轨并伴随 ATR 扩张时顺突破方向建仓，回踩中轨离场。",
                "",
                1,
                1,
                4,
                2,
                214.10,
                now,
                now,
            ),
            (
                "strat-reversion",
                "策略 3 · 布林均值回归",
                "BOLL_REVERSION",
                "5m",
                json.dumps(["ETH/USDT", "BNB/USDT"]),
                json.dumps({"stop_loss_pct": 0.9, "take_profit_pct": 2.0, "position_pct": 6.0, "atr_multiplier": 1.3, "signal_sensitivity": 0.78}),
                "价格偏离布林均值超过 2.0 倍标准差且 RSI 进入超买/超卖区间时轻仓逆势均值回归。",
                "",
                1,
                1,
                3,
                1,
                -46.30,
                now,
                now,
            ),
        ]
        conn.executemany(
            """
            INSERT INTO strategies (
                id, name, strategy_type, timeframe, pairs_json, params_json,
                logic_rules, last_iteration_note, version, is_active, win_count, loss_count, total_pnl, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            strategies,
        )
        # Multi-exchange binding demonstration: Strategy 1 -> Binance + OKX; Strategy 2 -> OKX + Bybit; Strategy 3 -> Binance
        conn.executemany(
            "INSERT INTO strategy_exchanges (strategy_id, exchange_id) VALUES (?, ?)",
            [
                ("strat-momentum", "ex-binance"),
                ("strat-momentum", "ex-okx"),
                ("strat-breakout", "ex-okx"),
                ("strat-breakout", "ex-bybit"),
                ("strat-reversion", "ex-binance"),
            ],
        )

    if conn.execute("SELECT COUNT(*) FROM signals").fetchone()[0] == 0:
        conn.execute(
            """
            INSERT INTO signals (
                id, strategy_id, strategy_name, symbol, market_type, side,
                entry_price, stop_loss_price, take_profit_price, risk_reward_ratio,
                confidence, audit_status, audit_reason, llm_model_used, risk_check_detail, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "sig-seed-1",
                "strat-momentum",
                "策略 1 · 双均线趋势动量",
                "BTC/USDT",
                "PERP",
                "LONG",
                96280.0,
                95124.6,
                98975.8,
                2.33,
                0.84,
                "APPROVED",
                "盈亏比 2.33 显著高于 1.80 门槛，短周期动量与主趋势一致，符合单笔 1.5% 风控约束，准予向多交易所扇出执行。",
                "gemini-2.5-flash",
                "单仓 10.0% <= 15.0% · 单笔风险 1.20% <= 1.50%",
                now,
            ),
        )
        conn.execute(
            """
            INSERT INTO signals (
                id, strategy_id, strategy_name, symbol, market_type, side,
                entry_price, stop_loss_price, take_profit_price, risk_reward_ratio,
                confidence, audit_status, audit_reason, llm_model_used, risk_check_detail, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "sig-seed-2",
                "strat-reversion",
                "策略 3 · 布林均值回归",
                "ETH/USDT",
                "PERP",
                "SHORT",
                3512.0,
                3543.6,
                3441.8,
                2.22,
                0.76,
                "APPROVED",
                "均值偏离达到 2.1σ 阈值且盈亏比 2.22 达标，通过风控校验。",
                "gemini-2.5-flash",
                "单仓 6.0% <= 15.0% · 单笔风险 0.90% <= 1.50%",
                now,
            ),
        )

    if conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 0:
        conn.execute(
            """
            INSERT INTO orders (
                id, signal_id, strategy_id, strategy_name, exchange_id, exchange_name,
                symbol, market_type, side, mode, quantity, notional_usdt,
                entry_price, current_price, stop_loss_price, take_profit_price,
                realized_pnl, unrealized_pnl, status, close_reason, opened_at, closed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "ord-seed-open-1",
                "sig-seed-1",
                "strat-momentum",
                "策略 1 · 双均线趋势动量",
                "ex-binance",
                "Binance 主力账户",
                "BTC/USDT",
                "PERP",
                "LONG",
                "dry_run",
                0.026,
                2503.28,
                96280.0,
                96420.5,
                95124.6,
                98975.8,
                0.0,
                3.65,
                "OPEN",
                "",
                now,
                "",
            ),
        )
        conn.execute(
            """
            INSERT INTO orders (
                id, signal_id, strategy_id, strategy_name, exchange_id, exchange_name,
                symbol, market_type, side, mode, quantity, notional_usdt,
                entry_price, current_price, stop_loss_price, take_profit_price,
                realized_pnl, unrealized_pnl, status, close_reason, opened_at, closed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "ord-seed-open-2",
                "sig-seed-1",
                "strat-momentum",
                "策略 1 · 双均线趋势动量",
                "ex-okx",
                "OKX 永续合约",
                "BTC/USDT",
                "PERP",
                "LONG",
                "dry_run",
                0.026,
                2503.28,
                96280.0,
                96420.5,
                95124.6,
                98975.8,
                0.0,
                3.65,
                "OPEN",
                "",
                now,
                "",
            ),
        )
        conn.execute(
            """
            INSERT INTO orders (
                id, signal_id, strategy_id, strategy_name, exchange_id, exchange_name,
                symbol, market_type, side, mode, quantity, notional_usdt,
                entry_price, current_price, stop_loss_price, take_profit_price,
                realized_pnl, unrealized_pnl, status, close_reason, opened_at, closed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "ord-seed-sl-1",
                "sig-seed-2",
                "strat-reversion",
                "策略 3 · 布林均值回归",
                "ex-binance",
                "Binance 主力账户",
                "ETH/USDT",
                "PERP",
                "SHORT",
                "dry_run",
                0.42,
                1475.04,
                3512.0,
                3543.6,
                3543.6,
                3441.8,
                -13.27,
                0.0,
                "SL_CLOSED",
                "触发预设止损位 3543.60",
                now,
                now,
            ),
        )

    if conn.execute("SELECT COUNT(*) FROM post_trade_reviews").fetchone()[0] == 0:
        conn.execute(
            """
            INSERT INTO post_trade_reviews (
                id, order_id, strategy_id, strategy_name, exchange_name, symbol, side,
                realized_pnl, root_cause, llm_analysis, suggested_params_json, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
            """,
            (
                "rev-seed-1",
                "ord-seed-sl-1",
                "strat-reversion",
                "策略 3 · 布林均值回归",
                "Binance 主力账户",
                "ETH/USDT",
                "SHORT",
                -13.27,
                "5m 级别强阳线放量突破布林上轨，均值回归策略逆势提前进场且 0.9% 止损空间窄于当前 1.3x ATR 波动噪音。",
                "建议将该策略的止损百分比由 0.9% 放宽至 1.25%，并将 ATR 止损缓冲系数由 1.3 提升至 1.75，同时微调信号敏感度至 0.72 以过滤假背离。",
                json.dumps({"stop_loss_pct": 1.25, "atr_multiplier": 1.75, "signal_sensitivity": 0.72}),
                now,
            ),
        )

    if conn.execute("SELECT COUNT(*) FROM pipeline_events").fetchone()[0] == 0:
        events = [
            ("evt-1", "strategy", "⑥ 策略组生成信号", "策略 1 针对 BTC/USDT 产出 LONG 信号，目标 R:R 2.33", "cyan", now),
            ("evt-2", "audit", "① 开单审核通过", "⑤ 风控与 LLM 审核放行，扇出至 Binance + OKX", "amber", now),
            ("evt-3", "execution", "② Dry-Run 执行成交", "2 笔多交易所模拟订单已建仓并挂起止盈止损跟踪", "emerald", now),
            ("evt-4", "review", "④ 止损复盘待确认", "策略 3 ETH/USDT 止损单已完成 LLM 归因，等待一键迭代", "violet", now),
        ]
        conn.executemany(
            "INSERT INTO pipeline_events (id, stage, title, detail, tone, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            events,
        )

    conn.commit()


# ---------- Query & Mutation Helpers ----------

def get_system_settings() -> Dict[str, Any]:
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM system_settings WHERE id = 1").fetchone()
            d = dict(row)
            d["proxy_enabled"] = bool(d["proxy_enabled"])
            d["engine_running"] = bool(d["engine_running"])
            return d
        finally:
            conn.close()


def update_system_settings(payload: Dict[str, Any]) -> Dict[str, Any]:
    with _DB_LOCK:
        conn = _connect()
        try:
            cur = get_system_settings()
            merged = {
                "proxy_enabled": 1 if payload.get("proxy_enabled", cur["proxy_enabled"]) else 0,
                "proxy_url": str(payload.get("proxy_url", cur["proxy_url"])).strip(),
                "proxy_bypass": str(payload.get("proxy_bypass", cur["proxy_bypass"])).strip(),
                "http_timeout_sec": max(3, min(60, int(payload.get("http_timeout_sec", cur["http_timeout_sec"])))),
                "ws_ping_interval_sec": max(5, min(120, int(payload.get("ws_ping_interval_sec", cur["ws_ping_interval_sec"])))),
                "ws_pong_timeout_sec": max(3, min(60, int(payload.get("ws_pong_timeout_sec", cur["ws_pong_timeout_sec"])))),
                "ws_reconnect_max_delay_sec": max(5, min(180, int(payload.get("ws_reconnect_max_delay_sec", cur["ws_reconnect_max_delay_sec"])))),
                "strategy_tick_interval_sec": max(4, min(300, int(payload.get("strategy_tick_interval_sec", cur["strategy_tick_interval_sec"])))),
                "gateway_max_concurrency": max(1, min(64, int(payload.get("gateway_max_concurrency", cur["gateway_max_concurrency"])))),
                "engine_running": 1 if payload.get("engine_running", cur["engine_running"]) else 0,
                "global_mode": "live" if payload.get("global_mode", cur["global_mode"]) == "live" else "dry_run",
                "updated_at": now_iso(),
            }
            conn.execute(
                """
                UPDATE system_settings SET
                    proxy_enabled = ?, proxy_url = ?, proxy_bypass = ?, http_timeout_sec = ?,
                    ws_ping_interval_sec = ?, ws_pong_timeout_sec = ?, ws_reconnect_max_delay_sec = ?,
                    strategy_tick_interval_sec = ?, gateway_max_concurrency = ?, engine_running = ?,
                    global_mode = ?, updated_at = ?
                WHERE id = 1
                """,
                (
                    merged["proxy_enabled"],
                    merged["proxy_url"],
                    merged["proxy_bypass"],
                    merged["http_timeout_sec"],
                    merged["ws_ping_interval_sec"],
                    merged["ws_pong_timeout_sec"],
                    merged["ws_reconnect_max_delay_sec"],
                    merged["strategy_tick_interval_sec"],
                    merged["gateway_max_concurrency"],
                    merged["engine_running"],
                    merged["global_mode"],
                    merged["updated_at"],
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return get_system_settings()


def get_risk_config() -> Dict[str, Any]:
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM risk_config WHERE id = 1").fetchone()
            return dict(row)
        finally:
            conn.close()


def update_risk_config(payload: Dict[str, Any]) -> Dict[str, Any]:
    with _DB_LOCK:
        conn = _connect()
        try:
            cur = get_risk_config()
            conn.execute(
                """
                UPDATE risk_config SET
                    max_position_pct = ?, max_single_loss_pct = ?, daily_max_loss_usdt = ?,
                    min_risk_reward = ?, max_open_orders = ?, updated_at = ?
                WHERE id = 1
                """,
                (
                    max(1.0, min(100.0, float(payload.get("max_position_pct", cur["max_position_pct"])))),
                    max(0.1, min(20.0, float(payload.get("max_single_loss_pct", cur["max_single_loss_pct"])))),
                    max(10.0, float(payload.get("daily_max_loss_usdt", cur["daily_max_loss_usdt"]))),
                    max(0.5, min(10.0, float(payload.get("min_risk_reward", cur["min_risk_reward"])))),
                    max(1, min(50, int(payload.get("max_open_orders", cur["max_open_orders"])))),
                    now_iso(),
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return get_risk_config()


def adjust_equity_and_daily_pnl(delta_pnl: float) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE risk_config SET
                    current_equity_usdt = ROUND(current_equity_usdt + ?, 4),
                    daily_realized_pnl = ROUND(daily_realized_pnl + ?, 4),
                    updated_at = ?
                WHERE id = 1
                """,
                (delta_pnl, delta_pnl, now_iso()),
            )
            conn.commit()
        finally:
            conn.close()


def get_llm_config(include_secret: bool = False) -> Dict[str, Any]:
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM llm_configs WHERE id = 1").fetchone()
            d = dict(row)
            d["enable_order_audit"] = bool(d["enable_order_audit"])
            d["enable_post_review"] = bool(d["enable_post_review"])
            d["enable_strategy_iter"] = bool(d["enable_strategy_iter"])
            d["has_custom_api_key"] = bool(d["custom_api_key"])
            d["has_server_gemini_key"] = bool(os.environ.get("GEMINI_API_KEY", "").strip())
            if not include_secret:
                d["custom_api_key"] = mask_value(d["custom_api_key"]) if d["custom_api_key"] else ""
            return d
        finally:
            conn.close()


def update_llm_config(payload: Dict[str, Any]) -> Dict[str, Any]:
    with _DB_LOCK:
        conn = _connect()
        try:
            cur = get_llm_config(include_secret=True)
            incoming_key = payload.get("custom_api_key")
            if incoming_key is None:
                final_key = cur["custom_api_key"]
            else:
                s = str(incoming_key).strip()
                if "••••" in s or (s == "" and cur["custom_api_key"]):
                    final_key = cur["custom_api_key"]
                else:
                    final_key = s

            provider = "openai_compatible" if payload.get("provider") == "openai_compatible" else "gemini"
            conn.execute(
                """
                UPDATE llm_configs SET
                    provider = ?, model_name = ?, endpoint_url = ?, custom_api_key = ?,
                    thinking_level = ?, audit_prompt = ?, review_prompt = ?,
                    enable_order_audit = ?, enable_post_review = ?, enable_strategy_iter = ?,
                    updated_at = ?
                WHERE id = 1
                """,
                (
                    provider,
                    str(payload.get("model_name", cur["model_name"])).strip() or "gemini-2.5-flash",
                    str(payload.get("endpoint_url", cur["endpoint_url"])).strip(),
                    final_key,
                    str(payload.get("thinking_level", cur["thinking_level"])).strip() or "MEDIUM",
                    str(payload.get("audit_prompt", cur["audit_prompt"])).strip(),
                    str(payload.get("review_prompt", cur["review_prompt"])).strip(),
                    1 if payload.get("enable_order_audit", cur["enable_order_audit"]) else 0,
                    1 if payload.get("enable_post_review", cur["enable_post_review"]) else 0,
                    1 if payload.get("enable_strategy_iter", cur["enable_strategy_iter"]) else 0,
                    now_iso(),
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return get_llm_config(include_secret=False)


def list_exchanges(include_secrets: bool = False) -> List[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM exchanges ORDER BY created_at ASC").fetchall()
            result: List[Dict[str, Any]] = []
            for row in rows:
                d = dict(row)
                raw_creds = json.loads(d.pop("credentials_json") or "{}")
                d["use_global_proxy"] = bool(d["use_global_proxy"])
                d["ws_enabled"] = bool(d["ws_enabled"])
                d["is_enabled"] = bool(d["is_enabled"])
                if include_secrets:
                    d["credentials"] = raw_creds
                else:
                    masked_pack = mask_credentials(d["preset_code"], raw_creds)
                    d["credentials"] = masked_pack["masked"]
                    d["credentials_configured"] = masked_pack["configured"]
                result.append(d)
            return result
        finally:
            conn.close()


def get_exchange(exchange_id: str, include_secrets: bool = False) -> Optional[Dict[str, Any]]:
    for ex in list_exchanges(include_secrets=include_secrets):
        if ex["id"] == exchange_id:
            return ex
    return None


def upsert_exchange(payload: Dict[str, Any], exchange_id: Optional[str] = None) -> Dict[str, Any]:
    with _DB_LOCK:
        conn = _connect()
        try:
            preset_code = str(payload.get("preset_code", "binance")).lower()
            schema = get_schema(preset_code)
            if preset_code not in EXCHANGE_SCHEMAS:
                preset_code = "custom"
            existing = get_exchange(exchange_id, include_secrets=True) if exchange_id else None
            ex_id = exchange_id or f"ex-{uuid.uuid4().hex[:8]}"
            existing_creds = existing["credentials"] if existing else {}
            merged_creds = merge_credentials(preset_code, existing_creds, payload.get("credentials") or {})

            rest_url = str(payload.get("rest_url") or (existing["rest_url"] if existing else schema["default_rest_url"])).strip()
            ws_url = str(payload.get("ws_url") or (existing["ws_url"] if existing else schema["default_ws_url"])).strip()
            name = str(payload.get("name") or (existing["name"] if existing else schema["label"])).strip()
            mode = "live" if payload.get("mode", existing["mode"] if existing else "dry_run") == "live" else "dry_run"
            use_global_proxy = 1 if payload.get("use_global_proxy", existing["use_global_proxy"] if existing else True) else 0
            custom_proxy_url = str(payload.get("custom_proxy_url", existing["custom_proxy_url"] if existing else "")).strip()
            ws_enabled = 1 if payload.get("ws_enabled", existing["ws_enabled"] if existing else True) else 0
            is_enabled = 1 if payload.get("is_enabled", existing["is_enabled"] if existing else True) else 0

            if existing:
                conn.execute(
                    """
                    UPDATE exchanges SET
                        name = ?, preset_code = ?, credentials_json = ?, rest_url = ?, ws_url = ?,
                        use_global_proxy = ?, custom_proxy_url = ?, ws_enabled = ?, mode = ?, is_enabled = ?
                    WHERE id = ?
                    """,
                    (
                        name,
                        preset_code,
                        json.dumps(merged_creds),
                        rest_url,
                        ws_url,
                        use_global_proxy,
                        custom_proxy_url,
                        ws_enabled,
                        mode,
                        is_enabled,
                        ex_id,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO exchanges (
                        id, name, preset_code, credentials_json, rest_url, ws_url,
                        use_global_proxy, custom_proxy_url, ws_enabled, mode, is_enabled,
                        ws_status, ws_latency_ms, ws_reconnect_count, ws_last_error,
                        last_heartbeat_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECONNECTING', 0, 0, '', '', ?)
                    """,
                    (
                        ex_id,
                        name,
                        preset_code,
                        json.dumps(merged_creds),
                        rest_url,
                        ws_url,
                        use_global_proxy,
                        custom_proxy_url,
                        ws_enabled,
                        mode,
                        is_enabled,
                        now_iso(),
                    ),
                )
            conn.commit()
        finally:
            conn.close()
    res = get_exchange(ex_id, include_secrets=False)
    assert res is not None
    return res


def update_exchange_ws_telemetry(
    exchange_id: str,
    ws_status: str,
    latency_ms: int = 0,
    reconnect_delta: int = 0,
    last_error: str = "",
) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE exchanges SET
                    ws_status = ?,
                    ws_latency_ms = ?,
                    ws_reconnect_count = ws_reconnect_count + ?,
                    ws_last_error = ?,
                    last_heartbeat_at = ?
                WHERE id = ?
                """,
                (ws_status, int(latency_ms), int(reconnect_delta), last_error[:240], now_iso(), exchange_id),
            )
            conn.commit()
        finally:
            conn.close()


def delete_exchange(exchange_id: str) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("DELETE FROM exchanges WHERE id = ?", (exchange_id,))
            conn.commit()
        finally:
            conn.close()


def list_pairs() -> List[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM trading_pairs ORDER BY created_at ASC").fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["is_active"] = bool(d["is_active"])
                out.append(d)
            return out
        finally:
            conn.close()


def upsert_pair(payload: Dict[str, Any], pair_id: Optional[str] = None) -> Dict[str, Any]:
    with _DB_LOCK:
        conn = _connect()
        try:
            symbol = str(payload.get("symbol", "")).upper().strip()
            if "/" not in symbol:
                raise ValueError("交易对格式必须包含 '/'，例如 BTC/USDT")
            base, quote = symbol.split("/", 1)
            market_type = "SPOT" if payload.get("market_type") == "SPOT" else "PERP"
            ref_price = float(payload.get("reference_price", 100.0))
            precision = max(0, min(8, int(payload.get("price_precision", 2))))
            is_active = 1 if payload.get("is_active", True) else 0
            pid = pair_id or f"pair-{uuid.uuid4().hex[:8]}"
            if pair_id:
                conn.execute(
                    """
                    UPDATE trading_pairs SET symbol=?, market_type=?, base_asset=?, quote_asset=?,
                        reference_price=?, price_precision=?, is_active=?
                    WHERE id=?
                    """,
                    (symbol, market_type, base, quote, ref_price, precision, is_active, pid),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO trading_pairs (
                        id, symbol, market_type, base_asset, quote_asset,
                        reference_price, price_precision, is_active, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (pid, symbol, market_type, base, quote, ref_price, precision, is_active, now_iso()),
                )
            conn.commit()
            row = conn.execute("SELECT * FROM trading_pairs WHERE id = ?", (pid,)).fetchone()
            d = dict(row)
            d["is_active"] = bool(d["is_active"])
            return d
        finally:
            conn.close()


def update_pair_price(symbol: str, price: float) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                "UPDATE trading_pairs SET reference_price = ? WHERE symbol = ?",
                (price, symbol),
            )
            conn.commit()
        finally:
            conn.close()


def delete_pair(pair_id: str) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("DELETE FROM trading_pairs WHERE id = ?", (pair_id,))
            conn.commit()
        finally:
            conn.close()


def list_strategies() -> List[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM strategies ORDER BY created_at ASC").fetchall()
            ex_map: Dict[str, List[str]] = {}
            for link in conn.execute("SELECT strategy_id, exchange_id FROM strategy_exchanges").fetchall():
                ex_map.setdefault(link["strategy_id"], []).append(link["exchange_id"])
            out: List[Dict[str, Any]] = []
            for r in rows:
                d = dict(r)
                d["pairs"] = json.loads(d.pop("pairs_json") or "[]")
                d["params"] = json.loads(d.pop("params_json") or "{}")
                d["is_active"] = bool(d["is_active"])
                d["exchange_ids"] = ex_map.get(d["id"], [])
                out.append(d)
            return out
        finally:
            conn.close()


def upsert_strategy(payload: Dict[str, Any], strategy_id: Optional[str] = None) -> Dict[str, Any]:
    with _DB_LOCK:
        conn = _connect()
        try:
            sid = strategy_id or f"strat-{uuid.uuid4().hex[:8]}"
            existing = None
            if strategy_id:
                row = conn.execute("SELECT * FROM strategies WHERE id = ?", (sid,)).fetchone()
                if row:
                    existing = dict(row)

            name = str(payload.get("name") or (existing["name"] if existing else "新策略")).strip()
            strategy_type = str(payload.get("strategy_type") or (existing["strategy_type"] if existing else "EMA_MOMENTUM")).strip()
            timeframe = str(payload.get("timeframe") or (existing["timeframe"] if existing else "15m")).strip()
            pairs = payload.get("pairs") if payload.get("pairs") is not None else json.loads(existing["pairs_json"] if existing else "[]")
            params = payload.get("params") if payload.get("params") is not None else json.loads(existing["params_json"] if existing else "{}")
            logic_rules = str(payload.get("logic_rules", existing["logic_rules"] if existing else "")).strip()
            is_active = 1 if payload.get("is_active", bool(existing["is_active"]) if existing else True) else 0
            exchange_ids = payload.get("exchange_ids")
            now = now_iso()

            if existing:
                conn.execute(
                    """
                    UPDATE strategies SET name=?, strategy_type=?, timeframe=?, pairs_json=?, params_json=?,
                        logic_rules=?, is_active=?, updated_at=?
                    WHERE id=?
                    """,
                    (name, strategy_type, timeframe, json.dumps(pairs), json.dumps(params), logic_rules, is_active, now, sid),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO strategies (
                        id, name, strategy_type, timeframe, pairs_json, params_json,
                        logic_rules, last_iteration_note, version, is_active, win_count, loss_count, total_pnl, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, '', 1, ?, 0, 0, 0.0, ?, ?)
                    """,
                    (sid, name, strategy_type, timeframe, json.dumps(pairs), json.dumps(params), logic_rules, is_active, now, now),
                )

            if exchange_ids is not None:
                conn.execute("DELETE FROM strategy_exchanges WHERE strategy_id = ?", (sid,))
                for eid in exchange_ids:
                    conn.execute(
                        "INSERT OR IGNORE INTO strategy_exchanges (strategy_id, exchange_id) VALUES (?, ?)",
                        (sid, str(eid)),
                    )
            conn.commit()
        finally:
            conn.close()
    for s in list_strategies():
        if s["id"] == sid:
            return s
    raise RuntimeError("Failed to save strategy")


def delete_strategy(strategy_id: str) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("DELETE FROM strategies WHERE id = ?", (strategy_id,))
            conn.commit()
        finally:
            conn.close()


def apply_strategy_iteration(
    strategy_id: str,
    suggested_params: Dict[str, Any],
    *,
    strategy_type: Optional[str] = None,
    timeframe: Optional[str] = None,
    logic_rules: Optional[str] = None,
    user_instruction: str = "",
    change_summary: str = "",
    review_id: str = "",
    model_used: str = "",
) -> Optional[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM strategies WHERE id = ?", (strategy_id,)).fetchone()
            if not row:
                return None
            old_params = json.loads(row["params_json"] or "{}")
            new_params = dict(old_params)
            new_params.update(suggested_params or {})

            old_ver = int(row["version"])
            new_ver = old_ver + 1
            next_type = (strategy_type or row["strategy_type"]).strip()
            next_tf = (timeframe or row["timeframe"]).strip()
            next_rules = logic_rules.strip() if logic_rules is not None and logic_rules.strip() else row["logic_rules"]
            note = change_summary or user_instruction or "采纳止损复盘参数优化"
            now = now_iso()

            diff_obj = {
                "before": {
                    "strategy_type": row["strategy_type"],
                    "timeframe": row["timeframe"],
                    "logic_rules": row["logic_rules"],
                    "params": old_params,
                },
                "after": {
                    "strategy_type": next_type,
                    "timeframe": next_tf,
                    "logic_rules": next_rules,
                    "params": new_params,
                },
            }

            conn.execute(
                """
                UPDATE strategies SET
                    strategy_type=?, timeframe=?, params_json=?, logic_rules=?,
                    last_iteration_note=?, version=?, updated_at=?
                WHERE id=?
                """,
                (next_type, next_tf, json.dumps(new_params), next_rules, note, new_ver, now, strategy_id),
            )
            conn.execute(
                """
                INSERT INTO strategy_iterations (
                    id, strategy_id, review_id, version_from, version_to,
                    user_instruction, change_summary, diff_json, model_used, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"iter-{uuid.uuid4().hex[:8]}",
                    strategy_id,
                    review_id,
                    old_ver,
                    new_ver,
                    user_instruction,
                    note,
                    json.dumps(diff_obj, ensure_ascii=False),
                    model_used,
                    now,
                ),
            )
            conn.commit()
        finally:
            conn.close()
    for s in list_strategies():
        if s["id"] == strategy_id:
            return s
    return None


def list_strategy_iterations(limit: int = 30) -> List[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM strategy_iterations ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["diff"] = json.loads(d.pop("diff_json") or "{}")
                out.append(d)
            return out
        finally:
            conn.close()


def update_strategy_stats(strategy_id: str, pnl_delta: float, is_win: bool) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE strategies SET
                    win_count = win_count + ?,
                    loss_count = loss_count + ?,
                    total_pnl = ROUND(total_pnl + ?, 4),
                    updated_at = ?
                WHERE id = ?
                """,
                (1 if is_win else 0, 0 if is_win else 1, pnl_delta, now_iso(), strategy_id),
            )
            conn.commit()
        finally:
            conn.close()


def insert_signal(sig: Dict[str, Any]) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO signals (
                    id, strategy_id, strategy_name, symbol, market_type, side,
                    entry_price, stop_loss_price, take_profit_price, risk_reward_ratio,
                    confidence, audit_status, audit_reason, llm_model_used, risk_check_detail, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sig["id"],
                    sig["strategy_id"],
                    sig["strategy_name"],
                    sig["symbol"],
                    sig["market_type"],
                    sig["side"],
                    sig["entry_price"],
                    sig["stop_loss_price"],
                    sig["take_profit_price"],
                    sig["risk_reward_ratio"],
                    sig["confidence"],
                    sig["audit_status"],
                    sig["audit_reason"],
                    sig["llm_model_used"],
                    sig["risk_check_detail"],
                    sig["created_at"],
                ),
            )
            conn.commit()
        finally:
            conn.close()


def list_signals(limit: int = 30) -> List[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM signals ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def insert_order(order: Dict[str, Any]) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO orders (
                    id, signal_id, strategy_id, strategy_name, exchange_id, exchange_name,
                    symbol, market_type, side, mode, quantity, notional_usdt,
                    entry_price, current_price, stop_loss_price, take_profit_price,
                    realized_pnl, unrealized_pnl, status, close_reason, opened_at, closed_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    order["id"],
                    order["signal_id"],
                    order["strategy_id"],
                    order["strategy_name"],
                    order["exchange_id"],
                    order["exchange_name"],
                    order["symbol"],
                    order["market_type"],
                    order["side"],
                    order["mode"],
                    order["quantity"],
                    order["notional_usdt"],
                    order["entry_price"],
                    order["current_price"],
                    order["stop_loss_price"],
                    order["take_profit_price"],
                    order["realized_pnl"],
                    order["unrealized_pnl"],
                    order["status"],
                    order["close_reason"],
                    order["opened_at"],
                    order["closed_at"],
                ),
            )
            conn.commit()
        finally:
            conn.close()


def list_orders(limit: int = 50) -> List[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM orders ORDER BY CASE WHEN status='OPEN' THEN 0 ELSE 1 END, opened_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def list_open_orders() -> List[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM orders WHERE status = 'OPEN' ORDER BY opened_at DESC").fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def get_order(order_id: str) -> Optional[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()


def update_order_mark(order_id: str, current_price: float, unrealized_pnl: float) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                "UPDATE orders SET current_price = ?, unrealized_pnl = ? WHERE id = ? AND status = 'OPEN'",
                (current_price, unrealized_pnl, order_id),
            )
            conn.commit()
        finally:
            conn.close()


def close_order_record(order_id: str, current_price: float, realized_pnl: float, status: str, reason: str) -> Optional[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE orders SET
                    current_price = ?, realized_pnl = ?, unrealized_pnl = 0.0,
                    status = ?, close_reason = ?, closed_at = ?
                WHERE id = ?
                """,
                (current_price, realized_pnl, status, reason, now_iso(), order_id),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()


def insert_review(rev: Dict[str, Any]) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO post_trade_reviews (
                    id, order_id, strategy_id, strategy_name, exchange_name, symbol, side,
                    realized_pnl, root_cause, llm_analysis, suggested_params_json, status, created_at, applied_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    rev["id"],
                    rev["order_id"],
                    rev["strategy_id"],
                    rev["strategy_name"],
                    rev["exchange_name"],
                    rev["symbol"],
                    rev["side"],
                    rev["realized_pnl"],
                    rev["root_cause"],
                    rev["llm_analysis"],
                    json.dumps(rev["suggested_params"]),
                    rev["status"],
                    rev["created_at"],
                    rev.get("applied_at", ""),
                ),
            )
            conn.commit()
        finally:
            conn.close()


def list_reviews(limit: int = 30) -> List[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM post_trade_reviews ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["suggested_params"] = json.loads(d.pop("suggested_params_json") or "{}")
                out.append(d)
            return out
        finally:
            conn.close()


def get_review(review_id: str) -> Optional[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM post_trade_reviews WHERE id = ?", (review_id,)).fetchone()
            if not row:
                return None
            d = dict(row)
            d["suggested_params"] = json.loads(d.pop("suggested_params_json") or "{}")
            return d
        finally:
            conn.close()


def update_review_status(review_id: str, status: str) -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                "UPDATE post_trade_reviews SET status = ?, applied_at = ? WHERE id = ?",
                (status, now_iso() if status == "APPLIED" else "", review_id),
            )
            conn.commit()
        finally:
            conn.close()


def append_event(stage: str, title: str, detail: str, tone: str = "amber") -> Dict[str, Any]:
    evt = {
        "id": f"evt-{uuid.uuid4().hex[:10]}",
        "stage": stage,
        "title": title,
        "detail": detail,
        "tone": tone,
        "created_at": now_iso(),
    }
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute(
                "INSERT INTO pipeline_events (id, stage, title, detail, tone, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (evt["id"], evt["stage"], evt["title"], evt["detail"], evt["tone"], evt["created_at"]),
            )
            conn.execute(
                "DELETE FROM pipeline_events WHERE id NOT IN (SELECT id FROM pipeline_events ORDER BY created_at DESC LIMIT 60)"
            )
            conn.commit()
        finally:
            conn.close()
    return evt


def list_events(limit: int = 25) -> List[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM pipeline_events ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()
