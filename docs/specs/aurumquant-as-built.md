# AurumQuant 现状规格(反推自已实现代码)

来源:`server.ts`、`backend/app.py`、`backend/engine.py`、`backend/db.py`、`backend/llm_client.py`、`backend/ws_manager.py`、`backend/exchange_schemas.py`、`src/types.ts`。
本文件只记录代码里真实存在的行为,不写未实现的能力。

## 1. 运行形态

- Node 网关 `server.ts` 监听 `PORT`(默认 3000),启动时 spawn `python3 backend/app.py`,Python 监听 `127.0.0.1:PYTHON_BACKEND_PORT`(默认 8001)。
- Node 侧 `/api/*` 原样反代到 Python(含 SSE 流,不缓冲);`/_internal/gemini` 只接受本机(`127.0.0.1` / `::1`)调用,凭 `GEMINI_API_KEY` 代调 Gemini。
- Python 侧是 `ThreadingHTTPServer` + 一个独立 asyncio 线程跑 `TradingEngine`;HTTP 线程用 `run_coro` 同步等待协程结果(默认超时 25s)。
- 开发态由 Vite middleware 提供前端;`NODE_ENV=production` 时改为静态托管 `dist/`,并保留根路径回退到 `index.html`。
- Python 进程退出时 Node 每 1.5s 重启一次;Node 收到 SIGINT/SIGTERM 会关 HTTP 并 SIGTERM 掉 Python。

## 2. 前端控制台

四个主视图,数据全部来自 `GET /api/snapshot` 一份聚合快照 + `GET /api/stream` 的 SSE:

- 全景架构拓扑:六个环节节点 + 连线,展示活跃策略数、活跃交易对、活跃订单、待处理复盘、审核通过/拦截计数、WS 连接数。
- 交易与止损复盘:订单、信号、复盘列表,`flow_pulse` 事件驱动连线脉冲动画。
- 策略组管理:策略 CRUD、绑定交易所、参数编辑。
- 连接与系统配置:交易所(凭 CCXT 目录可选十余家预设 + custom)、LLM、Gateway 与代理、交易对与风控。

SSE 消息类型: `connected`、`prices_batch`、`price_tick`、`ws_status`、`flow_pulse`、`state_changed`。前端收到 `state_changed` 就重拉整份快照;`flow_pulse` 把事件插到时间线顶部(最多保留 25 条);流断开后 3s 自动重连。

## 3. 六个闭环环节

| 环节 | 实现 |
|---|---|
| ⑥ 策略组 | `strategies` 表,含类型/周期/交易对/参数/逻辑规则/版本/胜负统计;绑定关系在 `strategy_exchanges` |
| ① 开单审核 | 先跑 ⑤ 风控前置拦截,未拦截才调 LLM 审核,得出 `APPROVED` / `REJECTED` 并落 `signals` |
| ⑤ 风险管理 | `risk_config` 单行配置:单仓上限、单笔止损上限、日亏损熔断、最低 R:R、最大持仓数 |
| ② 执行 | 按策略绑定的已启用交易所扇出,每所一份仓位,总名义仓位 = 权益 × 仓位比例 |
| 交易所 | `ws_manager` 逐所维护 WebSocket;`exchanges` 表存 URL、凭证、代理、模式、WS 遥测 |
| ④ 复盘 / ⑥' 迭代 | 止损平仓后写 `post_trade_reviews`(PENDING);用户确认后 `apply_strategy_iteration` 版本 +1 并写 `strategy_iterations` |

### 3.1 信号生成(现状)

- 每 `strategy_tick_interval_sec`(默认 14s)跑一轮,随机挑一条启用策略、在策略交易对与已启用交易对的交集里随机挑一个标的。
- 方向 `LONG` / `SHORT` 随机;入场价取当前行情价;止损/止盈按策略 `stop_loss_pct` / `take_profit_pct` 折算。
- 置信度取 0.68~0.91 随机;非强制模式下有 22% 概率把 R:R 压到原来的 0.55 倍,用于演示风控拦截。
- 即:信号不来自真实技术指标计算,`logic_rules` 目前只是文字说明,不参与运算。

### 3.2 风控前置拦截(顺序固定,命中即拦,不调 LLM)

1. 当日已实现亏损 ≤ -`daily_max_loss_usdt` → 文案「触发⑤风控每日最大亏损熔断线 (-X USDT),禁止开新单。」
2. 活跃订单数 ≥ `max_open_orders` → 「当前活跃持仓已达⑤风控上限 (N 笔),拦截本次开单。」
3. R:R < `min_risk_reward` 或单笔止损 > `max_single_loss_pct` → 「⑤风控前置拦截:盈亏比 X 低于门槛 Y;单笔止损 X% 超过上限 Y%」。
4. 存活信号才交给 `llm_client.audit_signal`。

单笔仓位取 `min(策略 position_pct, risk_config.max_position_pct)`。

### 3.3 LLM 能力(三个开关独立)

- `enable_order_audit`:关掉时按纯规则审核,`model_used = rule-engine`,文案「LLM 审核已关闭,按盈亏比规则审核:R:R X >=/< 门槛 Y。」
- `enable_post_review`:止损平仓后出复盘归因与 `suggested_params`。
- `enable_strategy_iter`:复盘页按用户指令生成改版提案(`iterate-preview`),确认后 `apply`。
- Provider 两选一:`gemini`(走 Node 内部桥)或 `openai_compatible`(自定义 endpoint + key + model)。
- LLM 失败一律兜底不抛给用户:审核退化成规则(`R:R ≥ 门槛 且 置信度 ≥ 0.62`),`model_used` 带 `(fallback)` 后缀,`reason` 里附「LLM 通道提示:<错误前 80 字>」。

### 3.4 订单生命周期

- `OPEN` → `TP_CLOSED` / `SL_CLOSED` / `MANUAL_CLOSED`,每次 2.2s 轮询用最新价判定触及止盈/止损,否则更新浮动盈亏。
- 结算扣双边 0.05% 手续费(`notional × 0.0005 × 2`),结果写 `realized_pnl`,同时调整权益、当日已实现盈亏、策略胜负数与累计盈亏。
- `SL_CLOSED` 额外触发复盘并广播 `flow_pulse` 边 `exec_to_review`、`review_to_strategy`。
- 手工平仓:`POST /api/orders/{id}/close`;模拟止损:`POST /api/orders/{id}/simulate-sl`(强制走复盘链路)。

### 3.5 行情

- 已启用且开启 WS 的交易所建立长连接,推价格后写库 `update_pair_price` 并广播 `price_tick`。
- 某标的 4s 内没有 WS 推送,就以 0.11% 标准差做随机游走兜底,精度按该交易对 `price_precision` 取整——即 Dry-Run 下价格是模拟的。
- WS 遥测(状态、延迟、重连次数、最后错误、心跳时间)回写 `exchanges` 表并推 `ws_status`。

## 4. 实盘下单现状

- 只有 `global_mode = live` **且** 该交易所 `mode = live` 时才走实盘。
- 只有 `preset_code = binance` 真正下单:`POST {rest_url}/api/v3/order`,HMAC-SHA256 签名 MARKET 单。
- OKX / Bitget 先校验 `passphrase`,缺凭证直接失败;其余预设一律返回「实盘直连端点响应校验未开放下单权限,请先检查账户权限或使用 Dry-Run。」
- 实盘失败文案:「实盘模式校验拦截:当前交易所缺少必填 API 凭证…」「交易所拒绝下单 (HTTP code): <body 前 140 字>」「实盘连接异常: <异常前 140 字>」。

## 5. 数据留存

- SQLite,路径取 `TRADING_DB_PATH`,默认 `backend/trading.db`;`*.db` 已在 `.gitignore`。
- 表:`system_settings`、`risk_config`、`llm_configs`(均为单行)、`exchanges`、`trading_pairs`、`strategies`、`strategy_exchanges`、`strategy_iterations`、`signals`、`orders`、`post_trade_reviews`、`pipeline_events`。
- 首次启动写入演示种子:3 家交易所(Binance/OKX/Bybit)、若干交易对、3 条策略(动量/突破/回归)及其绑定关系,另含历史信号、订单、复盘与流水事件。
- 交易所凭证以 JSON 存在 `exchanges.credentials_json`,**明文**;接口返回时按字段 `secret` 掩码,新增字段用 `merge_credentials` 保留未提交的旧密钥。
- `pipeline_events` 只读最近 25 条给前端。

## 6. 失败提示与校验

- 入参:`_read_json_body` 拒绝超过 1MB 与「请求体必须为 JSON 对象」;URL 字段在写库前用 `validate_url` 校验 scheme(`http/https`、`ws/wss`),不合法抛 `ValueError`。
- HTTP 层:`ValueError` → 400 `{"error": 原文}`;其他异常 → 500 `{"error": 原文}`;未知路由 → 404「未知接口: <path>」。
- 前端 `apiJson` 非 2xx 时抛 `data.error`,由 toast 展示(中文文案),3.4s 自动消失。

## 7. 访问口令门禁

- 开关与口令哈希存项目根 `.access.json`(PBKDF2-SHA256 / 120000 轮),默认关闭;开启、修改、关闭在配置台 Gateway 子页。
- 开启后页面请求跳 `/gate`;`/api/*` 除 `/api/health` 与口令接口外要求 `HttpOnly` cookie(12 小时,进程内存),否则 401「未登录或会话已过期，请重新登录」。
- 口令错误 401「密码不正确」;口令不足 4 位或首次开启未设口令 400。
- 关闭后与未引入门禁前行为一致。

## 8. 现状缺口(事实记录,不含承诺)

- 门禁可被关闭,关闭期间任何能访问 3000 端口的客户端都可读写全部配置与凭证。
- `src/types.ts` 是前后端唯一的契约来源,Python 侧无类型校验,接口字段漂移只能靠测试发现。
- 后端 Python 侧无第三方依赖与 `requirements.txt`;测试为 `backend/test_core.py`(stdlib unittest)与 `scripts/verify.py`(端到端)。
- 交易信号、行情在 Dry-Run 下是随机/游走产生,`logic_rules` 只是文字说明。
- 实盘下单只实现 Binance 现货 MARKET 单一条路径。
