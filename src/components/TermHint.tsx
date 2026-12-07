import { HelpCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';

export const TERM_GLOSSARY: Record<string, { title: string; desc: string }> = {
  dry_run: {
    title: 'Dry-Run 模拟演练模式',
    desc: '与实盘走完全相同的策略信号、⑤风控校验、①LLM审核、资金计算与④止损复盘链路；唯一区别是在本地模拟撮合成交，绝不向外部交易所发送真实下单请求。',
  },
  live_mode: {
    title: 'Live 实盘模式',
    desc: '当全局开关与目标交易所同时设为 Live 且凭证校验通过时，②执行层会向交易所 REST API 发出真实签名委托单。',
  },
  rr_ratio: {
    title: '盈亏比 (Risk / Reward Ratio)',
    desc: '计算公式：(止盈目标空间) ÷ (止损风险空间)。例如止损 1%、止盈 2.5% 时 R:R = 2.5。①开单审核会拦截低于门槛的信号。',
  },
  max_position_pct: {
    title: '单仓位资金占比上限',
    desc: '单个交易信号最多允许动用的账户总净值百分比；若策略绑定多个交易所，资金按绑定数量均摊扇出。',
  },
  max_single_loss_pct: {
    title: '单笔最大止损比例',
    desc: '策略预设止损距离超过该阈值时，⑤风险管理会在开单前直接硬性拦截，避免单笔剧烈回撤。',
  },
  daily_max_loss: {
    title: '每日最大亏损熔断线',
    desc: '当日累计已实现亏损达到该 USDT 数值时触发全局熔断，①开单审核将拒绝一切新开仓信号直到次日或人工重置。',
  },
  atr_multiplier: {
    title: 'ATR 波动缓冲倍数',
    desc: '平均真实波幅 (ATR) 乘数。数值越大，止损位越远离短期市场噪音，降低被插针扫损的概率。',
  },
  signal_sensitivity: {
    title: '信号敏感度阈值',
    desc: '策略触发开单信号的置信度门槛（0.45~0.95）。提高该值可减少假突破噪音，降低开单频率。',
  },
  fan_out: {
    title: '多交易所扇出 (Fan-Out)',
    desc: '同一个策略可同时绑定 1 个或多个交易所；信号通过审核后，②执行层将为每家已启用的绑定交易所独立生成并追踪执行子单。',
  },
  ws_connection: {
    title: 'WebSocket 稳定长连接',
    desc: 'Python 异步引擎通过 RFC 6455 TLS 长连接实时订阅交易所行情，内置定时 Ping/Pong 心跳探测与断线指数退避自动重连，确保止盈止损毫秒级响应。',
  },
  ws_ping_pong: {
    title: 'WS 心跳 (Ping / Pong) 与退避重连',
    desc: '每隔设定秒数向交易所发送心跳探测帧；若超过 Pong 超时时间未响应，即判定通道僵死并触发指数退避自动重连，防止静默断流。',
  },
  http_proxy: {
    title: 'HTTP / HTTPS 网络代理',
    desc: '当本地或服务器需要通过代理访问海外交易所或外部 LLM 接口时使用（如 http://127.0.0.1:7890）。WebSocket 客户端会通过 HTTP CONNECT 隧道穿越代理。',
  },
  passphrase: {
    title: 'Passphrase (交易密码)',
    desc: 'OKX、Bitget 等交易所特有的 API 二次安全口令，在创建 API Key 时由用户自行设定，每次请求签名均需携带。',
  },
  hyperliquid_agent: {
    title: 'API Agent 代理私钥',
    desc: 'Hyperliquid 去中心化永续交易所的授权交易私钥，仅拥有下单与撤单权限，无法转走主钱包资产。',
  },
  spot_perp: {
    title: 'Market 类型 (SPOT / PERP)',
    desc: 'SPOT 为现货买卖，PERP 为永续合约（支持双向做多 LONG 与做空 SHORT，无交割日）。',
  },
  post_trade_review: {
    title: '④ 止损复盘与参数迭代',
    desc: '每当订单触发止损 (SL_CLOSED)，系统自动将该笔交易上下文送入④复盘模块，由 LLM 分析失误根因并给出具体参数调整 Diff，支持一键应用至⑥策略组。',
  },
  thinking_level: {
    title: 'LLM 推理深度 (Thinking Level)',
    desc: '控制 Gemini 模型的思考推理深度：LOW 延迟最低适合高频审核；MEDIUM 兼顾速度与归因精度；HIGH 适合深度止损复盘。',
  },
  unrealized_pnl: {
    title: '未实现盈亏 (Unrealized PnL)',
    desc: '当前持仓按实时市场最新价估算的浮动盈亏；订单平仓后才计入已实现盈亏。',
  },
};

interface TermHintProps {
  termKey: keyof typeof TERM_GLOSSARY | string;
  label?: ReactNode;
  customTitle?: string;
  customDesc?: string;
  className?: string;
}

export function TermHint({
  termKey,
  label,
  customTitle,
  customDesc,
  className = '',
}: TermHintProps) {
  const [open, setOpen] = useState(false);
  const entry = TERM_GLOSSARY[termKey];
  const title = customTitle || entry?.title || String(termKey);
  const desc = customDesc || entry?.desc || '';

  if (!desc) {
    return <span className={className}>{label}</span>;
  }

  return (
    <span
      className={`relative inline-flex items-center gap-1 group ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      {label && (
        <span className="border-b border-dotted border-amber-700/35 cursor-help">
          {label}
        </span>
      )}
      <button
        type="button"
        aria-label={`查看术语说明：${title}`}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="inline-flex items-center justify-center w-4 h-4 rounded-full text-amber-700/65 hover:text-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 transition-colors shrink-0"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>

      {open && (
        <span
          role="tooltip"
          className="absolute left-0 bottom-full mb-2 z-50 w-64 sm:w-72 p-3 rounded-lg bg-[#FFFDF9] border border-amber-900/15 shadow-lg text-left pointer-events-none"
        >
          <span className="block text-xs font-semibold text-stone-900 mb-1">
            {title}
          </span>
          <span className="block text-[11.5px] leading-relaxed text-stone-700 font-normal whitespace-normal">
            {desc}
          </span>
        </span>
      )}
    </span>
  );
}
