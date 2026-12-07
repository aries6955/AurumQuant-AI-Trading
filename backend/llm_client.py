"""Full-chain LLM client for ① Order Audit, ④ Stop-Loss Review, and ⑥ Strategy Iteration Suggestions."""

import asyncio
import json
import os
import time
import urllib.error
import urllib.request
from typing import Any, Dict

from ws_manager import validate_url

GATEWAY_PORT = int(os.environ.get("PORT", "3000"))


def _extract_json_block(text: str) -> Dict[str, Any]:
    raw = text.strip()
    if "```json" in raw:
        raw = raw.split("```json", 1)[1].split("```", 1)[0].strip()
    elif "```" in raw:
        raw = raw.split("```", 1)[1].split("```", 1)[0].strip()
    start = raw.find("{")
    end = raw.rfind("}")
    if start != -1 and end != -1 and end > start:
        return json.loads(raw[start : end + 1])
    return json.loads(raw)


def _call_gemini_bridge_sync(
    model_name: str,
    thinking_level: str,
    system_instruction: str,
    prompt: str,
    timeout: float = 15.0,
) -> Dict[str, Any]:
    url = f"http://127.0.0.1:{GATEWAY_PORT}/_internal/gemini"
    body = json.dumps(
        {
            "model": model_name,
            "thinkingLevel": thinking_level,
            "systemInstruction": system_instruction,
            "prompt": prompt,
            "responseMimeType": "application/json",
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _call_openai_compat_sync(
    endpoint_url: str,
    api_key: str,
    model_name: str,
    system_instruction: str,
    prompt: str,
    proxy_url: str = "",
    timeout: float = 15.0,
) -> Dict[str, Any]:
    base = endpoint_url.rstrip("/")
    target = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
    validate_url(target, ("http", "https"))

    handlers = []
    if proxy_url:
        validate_url(proxy_url, ("http", "https"))
        handlers.append(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
    opener = urllib.request.build_opener(*handlers)

    payload = json.dumps(
        {
            "model": model_name,
            "messages": [
                {"role": "system", "content": system_instruction},
                {"role": "user", "content": prompt},
            ],
            "response_format": {"type": "json_object"},
        }
    ).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "AurumQuant/1.0",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(target, data=payload, method="POST", headers=headers)
    with opener.open(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        content = data["choices"][0]["message"]["content"]
        return {"ok": True, "text": content, "model": model_name}


async def _invoke_llm(
    llm_cfg: Dict[str, Any],
    settings: Dict[str, Any],
    system_instruction: str,
    prompt: str,
) -> Dict[str, Any]:
    timeout = float(settings.get("http_timeout_sec", 12)) + 6.0
    proxy_url = settings["proxy_url"] if settings.get("proxy_enabled") else ""
    provider = llm_cfg.get("provider", "gemini")

    if provider == "openai_compatible":
        res = await asyncio.to_thread(
            _call_openai_compat_sync,
            llm_cfg.get("endpoint_url", ""),
            llm_cfg.get("custom_api_key", ""),
            llm_cfg.get("model_name", "gpt-4o-mini"),
            system_instruction,
            prompt,
            proxy_url,
            timeout,
        )
        return res

    res = await asyncio.to_thread(
        _call_gemini_bridge_sync,
        llm_cfg.get("model_name", "gemini-4-hydrogen"),
        llm_cfg.get("thinking_level", "MEDIUM"),
        system_instruction,
        prompt,
        timeout,
    )
    if not res.get("ok"):
        raise RuntimeError(res.get("error") or "Gemini 调用失败")
    return res


async def audit_signal(
    signal: Dict[str, Any],
    risk_cfg: Dict[str, Any],
    open_order_count: int,
    llm_cfg: Dict[str, Any],
    settings: Dict[str, Any],
) -> Dict[str, Any]:
    """① 策略信号 · 开单审核: Combines ⑤ risk rules + LLM quantitative audit."""
    rr = float(signal["risk_reward_ratio"])
    min_rr = float(risk_cfg["min_risk_reward"])
    model_used = llm_cfg.get("model_name", "gemini-4-hydrogen")

    if not llm_cfg.get("enable_order_audit", True):
        approved = rr >= min_rr
        return {
            "approved": approved,
            "reason": f"LLM 审核已关闭，按盈亏比规则审核：R:R {rr:.2f} {'>=' if approved else '<'} 门槛 {min_rr:.2f}。",
            "model_used": "rule-engine",
            "source": "rule_engine",
        }

    prompt = (
        f"请审核以下交易信号是否可开仓，并严格返回 JSON `{{\"approved\": boolean, \"reason\": string}}`：\n"
        f"- 策略: {signal['strategy_name']}\n"
        f"- 标的与方向: {signal['symbol']} ({signal['market_type']}) {signal['side']}\n"
        f"- 入场价: {signal['entry_price']}, 止损价: {signal['stop_loss_price']}, 止盈价: {signal['take_profit_price']}\n"
        f"- 计算盈亏比 (R:R): {rr:.2f} (系统最低要求: {min_rr:.2f})\n"
        f"- 策略信号置信度: {signal['confidence']:.2f}\n"
        f"- 风控水位: 当前活跃持仓 {open_order_count}/{risk_cfg['max_open_orders']}, "
        f"当日已实现盈亏 {risk_cfg['daily_realized_pnl']} USDT (熔断线 -{risk_cfg['daily_max_loss_usdt']} USDT)\n"
        f"要求 reason 用简练中文说明盈亏比与风控判断，不超过 70 字。"
    )

    try:
        res = await _invoke_llm(llm_cfg, settings, llm_cfg.get("audit_prompt", ""), prompt)
        parsed = _extract_json_block(res.get("text", "{}"))
        approved = bool(parsed.get("approved", rr >= min_rr))
        reason = str(parsed.get("reason") or "LLM 审核完成。").strip()
        return {
            "approved": approved,
            "reason": reason,
            "model_used": model_used,
            "source": "llm",
        }
    except Exception as exc:
        approved = rr >= min_rr and float(signal["confidence"]) >= 0.62
        return {
            "approved": approved,
            "reason": f"量化规则兜底审核（R:R {rr:.2f}，置信度 {signal['confidence']:.2f}）；LLM 通道提示：{str(exc)[:80]}",
            "model_used": f"{model_used} (fallback)",
            "source": "rule_fallback",
        }


async def review_stop_loss(
    order: Dict[str, Any],
    strategy: Dict[str, Any],
    llm_cfg: Dict[str, Any],
    settings: Dict[str, Any],
) -> Dict[str, Any]:
    """④ 复盘: Analyzes stop-loss order and produces actionable parameter iteration JSON."""
    params = strategy.get("params") or {}
    cur_sl = float(params.get("stop_loss_pct", 1.2))
    cur_tp = float(params.get("take_profit_pct", 2.6))
    cur_atr = float(params.get("atr_multiplier", 1.5))
    cur_sens = float(params.get("signal_sensitivity", 0.72))
    model_used = llm_cfg.get("model_name", "gemini-4-hydrogen")

    prompt = (
        "以下订单刚刚触发止损，请执行④复盘分析并给出参数迭代建议。\n"
        "严格返回 JSON：`{\"root_cause\": string, \"llm_analysis\": string, "
        "\"suggested_params\": {\"stop_loss_pct\": number, \"take_profit_pct\": number, "
        "\"atr_multiplier\": number, \"signal_sensitivity\": number}}`\n"
        f"- 策略名称: {strategy['name']} (v{strategy['version']}, 类型 {strategy['strategy_type']}, 周期 {strategy['timeframe']})\n"
        f"- 交易对/方向/交易所: {order['symbol']} {order['side']} @ {order['exchange_name']}\n"
        f"- 入场价: {order['entry_price']}, 止损价: {order['stop_loss_price']}, 已实现盈亏: {order['realized_pnl']:.2f} USDT\n"
        f"- 当前策略参数: stop_loss_pct={cur_sl}, take_profit_pct={cur_tp}, atr_multiplier={cur_atr}, signal_sensitivity={cur_sens}\n"
        "要求 root_cause 和 llm_analysis 使用简明专业的中文，每段不超过 85 字；参数微调幅度合理。"
    )

    if llm_cfg.get("enable_post_review", True):
        try:
            res = await _invoke_llm(llm_cfg, settings, llm_cfg.get("review_prompt", ""), prompt)
            parsed = _extract_json_block(res.get("text", "{}"))
            sp = parsed.get("suggested_params") or {}
            suggested = {
                "stop_loss_pct": round(max(0.4, min(8.0, float(sp.get("stop_loss_pct", cur_sl + 0.25)))), 2),
                "take_profit_pct": round(max(1.0, min(15.0, float(sp.get("take_profit_pct", cur_tp + 0.4)))), 2),
                "atr_multiplier": round(max(0.8, min(4.0, float(sp.get("atr_multiplier", cur_atr + 0.2)))), 2),
                "signal_sensitivity": round(max(0.45, min(0.95, float(sp.get("signal_sensitivity", max(0.55, cur_sens - 0.04))))), 2),
            }
            return {
                "root_cause": str(parsed.get("root_cause") or "短时波动穿透预设止损带").strip(),
                "llm_analysis": str(parsed.get("llm_analysis") or "建议适当放宽 ATR 缓冲并提高信号过滤门槛。").strip(),
                "suggested_params": suggested,
                "model_used": model_used,
                "source": "llm",
            }
        except Exception as exc:
            err_note = str(exc)[:75]
    else:
        err_note = "复盘 LLM 开关已关闭"

    new_sl = round(min(5.0, cur_sl + 0.25), 2)
    new_tp = round(min(12.0, cur_tp + 0.45), 2)
    new_atr = round(min(3.5, cur_atr + 0.25), 2)
    new_sens = round(max(0.5, cur_sens - 0.04), 2)
    return {
        "root_cause": f"{order['symbol']} 短期脉冲波动击穿 {cur_sl}% 止损阈值（归因模式：{err_note}）。",
        "llm_analysis": f"建议将止损放宽至 {new_sl}%、止盈上调至 {new_tp}%（维持盈亏比 > 2.0），并将 ATR 缓冲调至 {new_atr} 以减少扫损。",
        "suggested_params": {
            "stop_loss_pct": new_sl,
            "take_profit_pct": new_tp,
            "atr_multiplier": new_atr,
            "signal_sensitivity": new_sens,
        },
        "model_used": model_used,
        "source": "rule_fallback",
    }


async def iterate_strategy_with_llm(
    review: Dict[str, Any],
    strategy: Dict[str, Any],
    user_instruction: str,
    llm_cfg: Dict[str, Any],
    settings: Dict[str, Any],
) -> Dict[str, Any]:
    """④->⑥ LLM Strategy Modification: generates concrete strategy rule, timeframe & parameter updates from review + user instructions."""
    params = strategy.get("params") or {}
    cur_sl = float(params.get("stop_loss_pct", 1.2))
    cur_tp = float(params.get("take_profit_pct", 2.6))
    cur_pos = float(params.get("position_pct", 10.0))
    cur_atr = float(params.get("atr_multiplier", 1.5))
    cur_sens = float(params.get("signal_sensitivity", 0.72))
    cur_tf = strategy.get("timeframe", "15m")
    cur_type = strategy.get("strategy_type", "EMA_MOMENTUM")
    cur_rules = strategy.get("logic_rules", "")
    model_used = llm_cfg.get("model_name", "gemini-4-hydrogen")

    prompt = (
        "请根据以下止损复盘归因以及用户的明确修改意见，直接对策略进行迭代升级。\n"
        "严格返回 JSON 格式：\n"
        "{\n"
        '  "strategy_type": "EMA_MOMENTUM | VOLATILITY_BREAKOUT | BOLL_REVERSION | AI_SENTIMENT_RESONANCE",\n'
        '  "timeframe": "1m | 5m | 15m | 1h | 4h | 1d",\n'
        '  "logic_rules": "用精练中文写出修改后的完整策略进出场与过滤规则",\n'
        '  "suggested_params": {\n'
        '    "stop_loss_pct": number,\n'
        '    "take_profit_pct": number,\n'
        '    "position_pct": number,\n'
        '    "atr_multiplier": number,\n'
        '    "signal_sensitivity": number\n'
        "  },\n"
        '  "change_summary": "一句话总结本次策略核心改动"\n'
        "}\n\n"
        f"【原策略信息】名称={strategy['name']} (v{strategy['version']}), 类型={cur_type}, 周期={cur_tf}\n"
        f"原交易规则：{cur_rules}\n"
        f"原参数：stop_loss_pct={cur_sl}, take_profit_pct={cur_tp}, position_pct={cur_pos}, atr_multiplier={cur_atr}, signal_sensitivity={cur_sens}\n\n"
        f"【④ 止损复盘归因】{review.get('root_cause', '')} | {review.get('llm_analysis', '')}\n"
        f"【复盘建议参数】{json.dumps(review.get('suggested_params') or {})}\n\n"
        f"【用户修改意见（最高优先级）】{user_instruction.strip() or '请综合复盘结论优化策略规则与止损参数，防止再次扫损。'}"
    )

    try:
        res = await _invoke_llm(llm_cfg, settings, llm_cfg.get("review_prompt", ""), prompt)
        parsed = _extract_json_block(res.get("text", "{}"))
        sp = parsed.get("suggested_params") or {}
        allowed_types = {"EMA_MOMENTUM", "VOLATILITY_BREAKOUT", "BOLL_REVERSION", "AI_SENTIMENT_RESONANCE"}
        allowed_tf = {"1m", "5m", "15m", "1h", "4h", "1d"}
        next_type = str(parsed.get("strategy_type", cur_type)).strip()
        if next_type not in allowed_types:
            next_type = cur_type
        next_tf = str(parsed.get("timeframe", cur_tf)).strip()
        if next_tf not in allowed_tf:
            next_tf = cur_tf

        suggested = {
            "stop_loss_pct": round(max(0.3, min(10.0, float(sp.get("stop_loss_pct", cur_sl)))), 2),
            "take_profit_pct": round(max(0.8, min(25.0, float(sp.get("take_profit_pct", cur_tp)))), 2),
            "position_pct": round(max(1.0, min(30.0, float(sp.get("position_pct", cur_pos)))), 1),
            "atr_multiplier": round(max(0.6, min(4.5, float(sp.get("atr_multiplier", cur_atr)))), 2),
            "signal_sensitivity": round(max(0.45, min(0.95, float(sp.get("signal_sensitivity", cur_sens)))), 2),
        }
        return {
            "strategy_type": next_type,
            "timeframe": next_tf,
            "logic_rules": str(parsed.get("logic_rules") or cur_rules).strip(),
            "suggested_params": suggested,
            "change_summary": str(parsed.get("change_summary") or "LLM 已根据修改意见完成策略重构与参数优化").strip(),
            "model_used": model_used,
            "source": "llm",
        }
    except Exception as exc:
        rev_sp = review.get("suggested_params") or {}
        next_tf = cur_tf
        next_rules = cur_rules
        instr = user_instruction.strip()
        if "15m" in instr:
            next_tf = "15m"
        elif "1h" in instr or "1小时" in instr:
            next_tf = "1h"
        elif "4h" in instr or "4小时" in instr:
            next_tf = "4h"
        if instr:
            next_rules = f"{cur_rules}；[迭代修正] {instr}" if cur_rules else instr
        suggested = {
            "stop_loss_pct": float(rev_sp.get("stop_loss_pct", round(min(6.0, cur_sl + 0.3), 2))),
            "take_profit_pct": float(rev_sp.get("take_profit_pct", round(min(15.0, cur_tp + 0.5), 2))),
            "position_pct": round(max(2.0, cur_pos * 0.85), 1) if "降仓" in instr or "轻仓" in instr else cur_pos,
            "atr_multiplier": float(rev_sp.get("atr_multiplier", round(min(3.5, cur_atr + 0.25), 2))),
            "signal_sensitivity": float(rev_sp.get("signal_sensitivity", round(min(0.92, cur_sens + 0.04), 2))),
        }
        return {
            "strategy_type": cur_type,
            "timeframe": next_tf,
            "logic_rules": next_rules,
            "suggested_params": suggested,
            "change_summary": f"已结合修改意见与复盘建议生成迭代方案（规则兜底模式：{str(exc)[:60]}）",
            "model_used": f"{model_used} (fallback)",
            "source": "rule_fallback",
        }


async def test_llm_connection(llm_cfg: Dict[str, Any], settings: Dict[str, Any]) -> Dict[str, Any]:
    t0 = time.monotonic()
    try:
        res = await _invoke_llm(
            llm_cfg,
            settings,
            "你是 AI Trading 系统探针，请返回 JSON {\"status\": \"ready\", \"note\": string}",
            "请确认系统就绪并用一句中文回复。",
        )
        ms = max(1, int((time.monotonic() - t0) * 1000))
        return {
            "ok": True,
            "latency_ms": ms,
            "provider": llm_cfg.get("provider"),
            "model_name": llm_cfg.get("model_name"),
            "response_preview": str(res.get("text", ""))[:180],
        }
    except Exception as exc:
        return {
            "ok": False,
            "latency_ms": max(1, int((time.monotonic() - t0) * 1000)),
            "provider": llm_cfg.get("provider"),
            "model_name": llm_cfg.get("model_name"),
            "error": str(exc),
        }
