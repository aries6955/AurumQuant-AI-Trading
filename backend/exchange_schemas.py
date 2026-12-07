"""Schema registry, CCXT exchange catalog, and credential masking for supported exchanges."""

from typing import Any, Dict, List

EXCHANGE_SCHEMAS: Dict[str, Dict[str, Any]] = {
    "binance": {
        "code": "binance",
        "ccxt_id": "binance",
        "label": "Binance (币安)",
        "description": "全球头部现货与 U 本位永续合约交易所，采用 API Key + HMAC-SHA256 Secret 鉴权。",
        "default_rest_url": "https://api.binance.com",
        "default_ws_url": "wss://stream.binance.com:9443/ws/btcusdt@miniTicker",
        "testnet_rest_url": "https://testnet.binance.vision",
        "testnet_ws_url": "wss://stream.testnet.binance.vision/ws/btcusdt@miniTicker",
        "fields": [
            {
                "key": "api_key",
                "label": "API Key",
                "type": "text",
                "required": True,
                "secret": True,
                "placeholder": "输入 Binance API Key",
                "hint": "在币安 API 管理后台创建的只读/交易公钥标识。",
            },
            {
                "key": "api_secret",
                "label": "API Secret",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": "输入 Binance Secret Key",
                "hint": "用于 HMAC-SHA256 请求签名的私钥，仅加密保存在服务端。",
            },
            {
                "key": "testnet",
                "label": "使用测试网端点",
                "type": "boolean",
                "required": False,
                "secret": False,
                "default": False,
                "hint": "开启后在实盘通道中优先路由至 Binance Testnet 测试环境。",
            },
        ],
    },
    "okx": {
        "code": "okx",
        "ccxt_id": "okx",
        "label": "OKX (欧易)",
        "description": "统一交易账户体系，除 API Key 与 Secret 外必须填写创建时设定的 Passphrase。",
        "default_rest_url": "https://www.okx.com",
        "default_ws_url": "wss://ws.okx.com:8443/ws/v5/public",
        "fields": [
            {
                "key": "api_key",
                "label": "API Key",
                "type": "text",
                "required": True,
                "secret": True,
                "placeholder": "输入 OKX API Key",
                "hint": "OKX V5 API 公钥。",
            },
            {
                "key": "api_secret",
                "label": "Secret Key",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": "输入 OKX Secret Key",
                "hint": "OKX V5 HMAC-SHA256 签名私钥。",
            },
            {
                "key": "passphrase",
                "label": "Passphrase (交易密码)",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": "输入创建 API 时设置的 Passphrase",
                "hint": "OKX 专属安全口令，请求头 x-simulated-trading 与鉴权必需。",
            },
            {
                "key": "simulated_flag",
                "label": "启用 OKX 模拟盘请求头",
                "type": "boolean",
                "required": False,
                "secret": False,
                "default": True,
                "hint": "在请求中自动附加 x-simulated-trading: 1，对接 OKX 官方模拟盘。",
            },
        ],
    },
    "bybit": {
        "code": "bybit",
        "ccxt_id": "bybit",
        "label": "Bybit",
        "description": "支持统一账户 (UTA) 与衍生品合约，采用 V5 API Key + Secret 鉴权。",
        "default_rest_url": "https://api.bybit.com",
        "default_ws_url": "wss://stream.bybit.com/v5/public/linear",
        "fields": [
            {
                "key": "api_key",
                "label": "API Key",
                "type": "text",
                "required": True,
                "secret": True,
                "placeholder": "输入 Bybit API Key",
                "hint": "Bybit V5 API 公钥。",
            },
            {
                "key": "api_secret",
                "label": "API Secret",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": "输入 Bybit API Secret",
                "hint": "Bybit V5 签名私钥。",
            },
            {
                "key": "account_type",
                "label": "账户模式",
                "type": "select",
                "required": True,
                "secret": False,
                "default": "UNIFIED",
                "options": [
                    {"value": "UNIFIED", "label": "统一交易账户 (UTA)"},
                    {"value": "CONTRACT", "label": "经典合约账户"},
                ],
                "hint": "决定下单与保证金查询使用的 Bybit V5 账户分类。",
            },
        ],
    },
    "bitget": {
        "code": "bitget",
        "ccxt_id": "bitget",
        "label": "Bitget",
        "description": "支持现货与双向持仓合约，鉴权需要 API Key、Secret 与 Passphrase。",
        "default_rest_url": "https://api.bitget.com",
        "default_ws_url": "wss://ws.bitget.com/v2/ws/public",
        "fields": [
            {
                "key": "api_key",
                "label": "API Key",
                "type": "text",
                "required": True,
                "secret": True,
                "placeholder": "输入 Bitget API Key",
                "hint": "Bitget V2 API 公钥。",
            },
            {
                "key": "api_secret",
                "label": "Secret Key",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": "输入 Bitget Secret Key",
                "hint": "Bitget 签名私钥。",
            },
            {
                "key": "passphrase",
                "label": "Passphrase (API 口令)",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": "输入 Bitget Passphrase",
                "hint": "创建 Bitget API 时设定的口令密码。",
            },
        ],
    },
    "gate": {
        "code": "gate",
        "ccxt_id": "gate",
        "label": "Gate.io",
        "description": "支持多结算币种现货与永续合约，使用 APIv4 Key + Secret。",
        "default_rest_url": "https://api.gateio.ws",
        "default_ws_url": "wss://api.gateio.ws/ws/v4/",
        "fields": [
            {
                "key": "api_key",
                "label": "APIv4 Key",
                "type": "text",
                "required": True,
                "secret": True,
                "placeholder": "输入 Gate.io APIv4 Key",
                "hint": "Gate.io V4 公钥。",
            },
            {
                "key": "api_secret",
                "label": "APIv4 Secret",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": "输入 Gate.io APIv4 Secret",
                "hint": "Gate.io V4 HMAC-SHA512 签名密钥。",
            },
            {
                "key": "settle",
                "label": "合约结算币种",
                "type": "select",
                "required": True,
                "secret": False,
                "default": "usdt",
                "options": [
                    {"value": "usdt", "label": "USDT 本位"},
                    {"value": "btc", "label": "BTC 币本位"},
                ],
                "hint": "永续合约下单时使用的结算保证金币种。",
            },
        ],
    },
    "hyperliquid": {
        "code": "hyperliquid",
        "ccxt_id": "hyperliquid",
        "label": "Hyperliquid (去中心化永续)",
        "description": "链上高频订单簿 DEX，使用主钱包地址与授权 API Agent 私钥签名，无需传统 Passphrase。",
        "default_rest_url": "https://api.hyperliquid.xyz",
        "default_ws_url": "wss://api.hyperliquid.xyz/ws",
        "fields": [
            {
                "key": "wallet_address",
                "label": "主钱包地址 (0x...)",
                "type": "text",
                "required": True,
                "secret": False,
                "placeholder": "0x...",
                "hint": "存放资金的以太坊兼容主钱包地址。",
            },
            {
                "key": "agent_private_key",
                "label": "API Agent 私钥",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": "输入授权交易的 Agent Private Key",
                "hint": "仅具备下单权限的链上代理签名私钥，不掌握提币权限。",
            },
            {
                "key": "vault_address",
                "label": "金库子地址 (可选)",
                "type": "text",
                "required": False,
                "secret": False,
                "placeholder": "留空则使用主账户交易",
                "hint": "若代表子账户或 Vault 交易，填写对应合约地址。",
            },
        ],
    },
    "custom": {
        "code": "custom",
        "ccxt_id": "custom",
        "label": "自定义交易所 / 私有柜台",
        "description": "适用于自建撮合网关、券商接口或其他兼容 REST/WS 协议的交易终端。",
        "default_rest_url": "https://api.example.com",
        "default_ws_url": "wss://ws.example.com/stream",
        "fields": [
            {
                "key": "api_key",
                "label": "Client ID / API Key",
                "type": "text",
                "required": True,
                "secret": True,
                "placeholder": "输入接口身份 Key",
                "hint": "自定义网关分配的身份标识。",
            },
            {
                "key": "api_secret",
                "label": "API Secret / Token",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": "输入签名密钥或 Bearer Token",
                "hint": "用于网关鉴权的密钥或令牌。",
            },
            {
                "key": "passphrase",
                "label": "交易口令 / Passphrase (可选)",
                "type": "password",
                "required": False,
                "secret": True,
                "placeholder": "若目标网关需要附加口令则填写",
                "hint": "部分私有柜台要求二次交易口令。",
            },
            {
                "key": "auth_header",
                "label": "自定义鉴权 Header 名称",
                "type": "text",
                "required": False,
                "secret": False,
                "default": "X-API-KEY",
                "placeholder": "例如 X-API-KEY 或 Authorization",
                "hint": "发送 REST 请求时携带 Key 的 HTTP 请求头名称。",
            },
        ],
    },
}

# CCXT-compatible extended exchange catalog (accessible via "更多交易所..." picker in Web)
_CCXT_DEFS: List[Dict[str, Any]] = [
    {"code": "kucoin", "label": "KuCoin (库币)", "category": "现货 / 综合", "auth": "key_secret_passphrase", "rest": "https://api.kucoin.com", "ws": "wss://ws-api-spot.kucoin.com"},
    {"code": "kucoinfutures", "label": "KuCoin Futures", "category": "永续合约", "auth": "key_secret_passphrase", "rest": "https://api-futures.kucoin.com", "ws": "wss://ws-api-futures.kucoin.com"},
    {"code": "kraken", "label": "Kraken", "category": "现货 / 合规", "auth": "key_secret", "rest": "https://api.kraken.com", "ws": "wss://ws.kraken.com/v2"},
    {"code": "krakenfutures", "label": "Kraken Futures", "category": "衍生品合约", "auth": "key_secret", "rest": "https://futures.kraken.com", "ws": "wss://futures.kraken.com/ws/v1"},
    {"code": "coinbaseadvanced", "label": "Coinbase Advanced", "category": "现货 / 合规", "auth": "key_secret", "rest": "https://api.coinbase.com", "ws": "wss://advanced-trade-ws.coinbase.com"},
    {"code": "coinbase", "label": "Coinbase Exchange", "category": "现货 / 机构", "auth": "key_secret_passphrase", "rest": "https://api.exchange.coinbase.com", "ws": "wss://ws-feed.exchange.coinbase.com"},
    {"code": "htx", "label": "HTX (火币)", "category": "现货 / 合约", "auth": "key_secret", "rest": "https://api.huobi.pro", "ws": "wss://api.huobi.pro/ws"},
    {"code": "mexc", "label": "MEXC (抹茶)", "category": "现货 / 合约", "auth": "key_secret", "rest": "https://api.mexc.com", "ws": "wss://wbs.mexc.com/ws"},
    {"code": "bingx", "label": "BingX", "category": "永续 / 跟单", "auth": "key_secret", "rest": "https://open-api.bingx.com", "ws": "wss://open-api-ws.bingx.com/market"},
    {"code": "deribit", "label": "Deribit", "category": "期权 / 永续", "auth": "key_secret", "rest": "https://www.deribit.com", "ws": "wss://www.deribit.com/ws/api/v2"},
    {"code": "bitfinex", "label": "Bitfinex", "category": "现货 / 保证金", "auth": "key_secret", "rest": "https://api-pub.bitfinex.com", "ws": "wss://api-pub.bitfinex.com/ws/2"},
    {"code": "bitstamp", "label": "Bitstamp", "category": "现货 / 老牌", "auth": "key_secret_uid", "rest": "https://www.bitstamp.net", "ws": "wss://ws.bitstamp.net"},
    {"code": "phemex", "label": "Phemex", "category": "永续 / 现货", "auth": "key_secret", "rest": "https://api.phemex.com", "ws": "wss://ws.phemex.com"},
    {"code": "cryptocom", "label": "Crypto.com Exchange", "category": "现货 / 合约", "auth": "key_secret", "rest": "https://api.crypto.com", "ws": "wss://stream.crypto.com/exchange/v1/market"},
    {"code": "woo", "label": "WOO X", "category": "零费率流动性", "auth": "key_secret_uid", "rest": "https://api.woo.org", "ws": "wss://wss.woo.org/ws/stream/public"},
    {"code": "dydx", "label": "dYdX v4", "category": "链上永续 DEX", "auth": "wallet_key", "rest": "https://indexer.dydx.trade", "ws": "wss://indexer.dydx.trade/v4/ws"},
    {"code": "apex", "label": "ApeX Omni", "category": "链上永续 DEX", "auth": "key_secret_passphrase", "rest": "https://omni.apex.exchange", "ws": "wss://quote.omni.apex.exchange/realtime_public"},
    {"code": "backpack", "label": "Backpack Exchange", "category": "现货 / 永续", "auth": "key_secret", "rest": "https://api.backpack.exchange", "ws": "wss://ws.backpack.exchange"},
    {"code": "blofin", "label": "BloFin", "category": "合约交易", "auth": "key_secret_passphrase", "rest": "https://openapi.blofin.com", "ws": "wss://openapi.blofin.com/ws/public"},
    {"code": "bitmex", "label": "BitMEX", "category": "衍生品合约", "auth": "key_secret", "rest": "https://www.bitmex.com", "ws": "wss://ws.bitmex.com/realtime"},
    {"code": "poloniex", "label": "Poloniex", "category": "现货 / 合约", "auth": "key_secret", "rest": "https://api.poloniex.com", "ws": "wss://ws.poloniex.com/ws/public"},
    {"code": "coinex", "label": "CoinEx", "category": "现货 / 合约", "auth": "key_secret", "rest": "https://api.coinex.com", "ws": "wss://socket.coinex.com/v2/spot"},
    {"code": "whitebit", "label": "WhiteBIT", "category": "现货 / 保证金", "auth": "key_secret", "rest": "https://whitebit.com", "ws": "wss://api.whitebit.com/ws"},
    {"code": "bitmart", "label": "BitMart", "category": "现货 / 合约", "auth": "key_secret_uid", "rest": "https://api-cloud.bitmart.com", "ws": "wss://ws-manager-compress.bitmart.com/api?protocol=1.1"},
    {"code": "ascendex", "label": "AscendEX", "category": "现货 / 合约", "auth": "key_secret", "rest": "https://ascendex.com", "ws": "wss://ascendex.com/1/api/pro/v1/stream"},
    {"code": "lbank", "label": "LBank", "category": "现货", "auth": "key_secret", "rest": "https://api.lbkex.com", "ws": "wss://www.lbkex.net/ws/V2/"},
    {"code": "xt", "label": "XT.COM", "category": "现货 / 合约", "auth": "key_secret", "rest": "https://sapi.xt.com", "ws": "wss://stream.xt.com/public"},
    {"code": "upbit", "label": "Upbit", "category": "韩元现货", "auth": "key_secret", "rest": "https://api.upbit.com", "ws": "wss://api.upbit.com/websocket/v1"},
    {"code": "bithumb", "label": "Bithumb", "category": "韩元现货", "auth": "key_secret", "rest": "https://api.bithumb.com", "ws": "wss://pubwss.bithumb.com/pub/ws"},
    {"code": "gemini", "label": "Gemini Exchange", "category": "合规现货", "auth": "key_secret", "rest": "https://api.gemini.com", "ws": "wss://api.gemini.com/v1/marketdata/BTCUSD"},
    {"code": "paradex", "label": "Paradex", "category": "Starknet 永续", "auth": "wallet_key", "rest": "https://api.prod.paradex.trade", "ws": "wss://ws.api.prod.paradex.trade/v1"},
    {"code": "binanceusdm", "label": "Binance USD-M Futures", "category": "U 本位永续", "auth": "key_secret", "rest": "https://fapi.binance.com", "ws": "wss://fstream.binance.com/ws/btcusdt@miniTicker"},
    {"code": "binancecoinm", "label": "Binance COIN-M Futures", "category": "币本位永续", "auth": "key_secret", "rest": "https://dapi.binance.com", "ws": "wss://dstream.binance.com/ws/btcusd_perp@miniTicker"},
]


def _build_ccxt_schema(item: Dict[str, Any]) -> Dict[str, Any]:
    auth = item["auth"]
    fields: List[Dict[str, Any]] = []
    if auth == "wallet_key":
        fields = [
            {
                "key": "wallet_address",
                "label": "链上钱包地址 (Account / L2 Address)",
                "type": "text",
                "required": True,
                "secret": False,
                "placeholder": "输入钱包或子账户地址",
                "hint": f"CCXT {item['code']} 鉴权所需的链上主地址。",
            },
            {
                "key": "agent_private_key",
                "label": "API / L2 签名私钥",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": "输入签名私钥或助记派生 Key",
                "hint": "仅在服务端用于交易签名，不会返回给前端。",
            },
        ]
    else:
        fields = [
            {
                "key": "api_key",
                "label": "API Key (ccxt.apiKey)",
                "type": "text",
                "required": True,
                "secret": True,
                "placeholder": f"输入 {item['label']} API Key",
                "hint": f"对应 CCXT 标准配置项 apiKey。",
            },
            {
                "key": "api_secret",
                "label": "API Secret (ccxt.secret)",
                "type": "password",
                "required": True,
                "secret": True,
                "placeholder": f"输入 {item['label']} Secret",
                "hint": "对应 CCXT 标准配置项 secret，服务端加密保存。",
            },
        ]
        if auth == "key_secret_passphrase":
            fields.append(
                {
                    "key": "passphrase",
                    "label": "Passphrase (ccxt.password)",
                    "type": "password",
                    "required": True,
                    "secret": True,
                    "placeholder": "输入 API 创建时设置的交易口令",
                    "hint": f"{item['label']} 鉴权必需的 Passphrase（对应 CCXT password 字段）。",
                }
            )
        elif auth == "key_secret_uid":
            fields.append(
                {
                    "key": "uid",
                    "label": "Account UID / Memo (ccxt.uid)",
                    "type": "text",
                    "required": True,
                    "secret": False,
                    "placeholder": "输入平台 UID 或应用 ID",
                    "hint": f"{item['label']} 接口签名所需的用户 UID / Memo 字段。",
                }
            )

    return {
        "code": item["code"],
        "ccxt_id": item["code"],
        "label": item["label"],
        "category": item["category"],
        "is_ccxt_extended": True,
        "description": f"CCXT 兼容交易所 ({item['code']}) · 分类：{item['category']}。采用 Python 异步原生 REST/WS 通道对接。",
        "default_rest_url": item["rest"],
        "default_ws_url": item["ws"],
        "fields": fields,
    }


for _item in _CCXT_DEFS:
    if _item["code"] not in EXCHANGE_SCHEMAS:
        EXCHANGE_SCHEMAS[_item["code"]] = _build_ccxt_schema(_item)


def get_schema(preset_code: str) -> Dict[str, Any]:
    return EXCHANGE_SCHEMAS.get(preset_code, EXCHANGE_SCHEMAS["custom"])


def get_schema_list() -> List[Dict[str, Any]]:
    primary_order = ["binance", "okx", "bybit", "bitget", "gate", "hyperliquid", "custom"]
    primaries = [EXCHANGE_SCHEMAS[k] for k in primary_order]
    extended = [v for k, v in EXCHANGE_SCHEMAS.items() if k not in primary_order]
    return primaries + extended


def get_ccxt_catalog() -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for k, sc in EXCHANGE_SCHEMAS.items():
        if k == "custom":
            continue
        out.append(
            {
                "code": sc["code"],
                "ccxt_id": sc.get("ccxt_id", sc["code"]),
                "label": sc["label"],
                "category": sc.get("category", "主流推荐"),
                "is_primary": k in {"binance", "okx", "bybit", "bitget", "gate", "hyperliquid"},
                "requires_passphrase": any(f["key"] == "passphrase" for f in sc["fields"]),
                "requires_uid": any(f["key"] == "uid" for f in sc["fields"]),
                "requires_wallet": any(f["key"] == "wallet_address" for f in sc["fields"]),
            }
        )
    return out


def mask_value(val: str) -> str:
    if not val:
        return ""
    if len(val) <= 6:
        return "••••"
    return f"{val[:2]}••••{val[-4:]}"


def mask_credentials(preset_code: str, creds: Dict[str, Any]) -> Dict[str, Any]:
    schema = get_schema(preset_code)
    secret_keys = {f["key"] for f in schema["fields"] if f.get("secret")}
    masked: Dict[str, Any] = {}
    configured_flags: Dict[str, bool] = {}
    for field in schema["fields"]:
        k = field["key"]
        raw = creds.get(k)
        if k in secret_keys:
            has_val = bool(raw and str(raw).strip())
            configured_flags[k] = has_val
            masked[k] = mask_value(str(raw)) if has_val else ""
        else:
            masked[k] = raw if raw is not None else field.get("default", "")
            configured_flags[k] = bool(raw is not None and str(raw).strip() != "")
    return {
        "masked": masked,
        "configured": configured_flags,
    }


def merge_credentials(
    preset_code: str, existing: Dict[str, Any], incoming: Dict[str, Any]
) -> Dict[str, Any]:
    """Keep existing secret values if the UI submits masked placeholders or blank strings."""
    schema = get_schema(preset_code)
    secret_keys = {f["key"] for f in schema["fields"] if f.get("secret")}
    merged: Dict[str, Any] = {}
    for field in schema["fields"]:
        k = field["key"]
        new_val = incoming.get(k)
        if k in secret_keys:
            if new_val is None:
                if k in existing:
                    merged[k] = existing[k]
            elif isinstance(new_val, str):
                stripped = new_val.strip()
                if stripped == "" and k in existing:
                    merged[k] = existing[k]
                elif "••••" in stripped and k in existing:
                    merged[k] = existing[k]
                else:
                    merged[k] = stripped
        else:
            merged[k] = new_val if new_val is not None else existing.get(k, field.get("default", ""))
    return merged
