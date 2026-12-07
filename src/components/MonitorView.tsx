import { Check, Search, ShieldAlert, Sparkles, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  OrderRecord,
  PostTradeReview,
  SignalRecord,
  SnapshotData,
  Strategy,
  StrategyParams,
} from '../types';
import { TermHint } from './TermHint';

export interface IterationProposal {
  strategy_type: string;
  timeframe: string;
  logic_rules: string;
  suggested_params: StrategyParams;
  change_summary: string;
  model_used: string;
  source: string;
}

interface MonitorViewProps {
  data: SnapshotData;
  onCloseOrder: (orderId: string) => Promise<void>;
  onSimulateSl: (orderId: string) => Promise<void>;
  onPreviewIteration: (
    reviewId: string,
    userInstruction: string,
  ) => Promise<{ proposal: IterationProposal; strategy: Strategy }>;
  onApplyReview: (reviewId: string, payload: Record<string, unknown>) => Promise<void>;
  onDismissReview: (reviewId: string) => Promise<void>;
  onTriggerCycle: () => Promise<void>;
}

const QUICK_INSTRUCTIONS = [
  '放宽止损并提升 ATR 缓冲，避免短期插针扫损',
  '把周期调整为更稳健的 15m，增加顺势成交量过滤条件',
  '降低单笔仓位比例至 6%，并将止盈/止损比提高到 2.5 以上',
  '改为回调企稳后再入场，提高信号触发敏感度门槛',
];

export function MonitorView({
  data,
  onCloseOrder,
  onSimulateSl,
  onPreviewIteration,
  onApplyReview,
  onDismissReview,
  onTriggerCycle,
}: MonitorViewProps) {
  const [subTab, setSubTab] = useState<'orders' | 'signals' | 'reviews'>('orders');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // LLM Strategy Iteration Modal States
  const [iterReview, setIterReview] = useState<PostTradeReview | null>(null);
  const [userInstruction, setUserInstruction] = useState('');
  const [proposal, setProposal] = useState<IterationProposal | null>(null);
  const [generatingProposal, setGeneratingProposal] = useState(false);
  const [applyingIter, setApplyingIter] = useState(false);
  const [iterError, setIterError] = useState('');

  const openOrders = data.orders.filter((o) => o.status === 'OPEN');
  const totalUnrealized = openOrders.reduce((acc, o) => acc + Number(o.unrealized_pnl || 0), 0);
  const approvedSignals = data.signals.filter((s) => s.audit_status === 'APPROVED').length;
  const approvalRate = data.signals.length > 0 ? Math.round((approvedSignals / data.signals.length) * 100) : 0;
  const pendingReviews = data.reviews.filter((r) => r.status === 'PENDING');

  const q = query.trim().toLowerCase();

  const filteredOrders = useMemo<OrderRecord[]>(() => {
    if (!q) return data.orders;
    return data.orders.filter(
      (o) =>
        o.symbol.toLowerCase().includes(q) ||
        o.strategy_name.toLowerCase().includes(q) ||
        o.exchange_name.toLowerCase().includes(q),
    );
  }, [data.orders, q]);

  const filteredSignals = useMemo<SignalRecord[]>(() => {
    if (!q) return data.signals;
    return data.signals.filter(
      (s) =>
        s.symbol.toLowerCase().includes(q) ||
        s.strategy_name.toLowerCase().includes(q) ||
        s.audit_reason.toLowerCase().includes(q),
    );
  }, [data.signals, q]);

  const filteredReviews = useMemo<PostTradeReview[]>(() => {
    if (!q) return data.reviews;
    return data.reviews.filter(
      (r) =>
        r.symbol.toLowerCase().includes(q) ||
        r.strategy_name.toLowerCase().includes(q) ||
        r.root_cause.toLowerCase().includes(q),
    );
  }, [data.reviews, q]);

  const strategyMap = useMemo(
    () => new Map(data.strategies.map((s) => [s.id, s])),
    [data.strategies],
  );

  const runAction = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  const openIterationModal = (rev: PostTradeReview) => {
    const strat = strategyMap.get(rev.strategy_id);
    setIterReview(rev);
    setUserInstruction('');
    setIterError('');
    setProposal({
      strategy_type: strat?.strategy_type || 'EMA_MOMENTUM',
      timeframe: strat?.timeframe || '15m',
      logic_rules: strat?.logic_rules || '',
      suggested_params: {
        stop_loss_pct: rev.suggested_params.stop_loss_pct ?? strat?.params.stop_loss_pct ?? 1.2,
        take_profit_pct: rev.suggested_params.take_profit_pct ?? strat?.params.take_profit_pct ?? 2.8,
        position_pct: rev.suggested_params.position_pct ?? strat?.params.position_pct ?? 10.0,
        atr_multiplier: rev.suggested_params.atr_multiplier ?? strat?.params.atr_multiplier ?? 1.6,
        signal_sensitivity: rev.suggested_params.signal_sensitivity ?? strat?.params.signal_sensitivity ?? 0.72,
      },
      change_summary: '基于 ④ 止损复盘默认参数建议（可输入修改意见让 LLM 重新定制）',
      model_used: data.llm.model_name,
      source: 'review_default',
    });
  };

  const handleGenerateWithLlm = async () => {
    if (!iterReview) return;
    setGeneratingProposal(true);
    setIterError('');
    try {
      const res = await onPreviewIteration(iterReview.id, userInstruction);
      setProposal(res.proposal);
    } catch (err: unknown) {
      setIterError(err instanceof Error ? err.message : 'LLM 生成修改方案失败');
    } finally {
      setGeneratingProposal(false);
    }
  };

  const handleConfirmApply = async () => {
    if (!iterReview || !proposal) return;
    setApplyingIter(true);
    setIterError('');
    try {
      await onApplyReview(iterReview.id, {
        strategy_type: proposal.strategy_type,
        timeframe: proposal.timeframe,
        logic_rules: proposal.logic_rules,
        suggested_params: proposal.suggested_params,
        user_instruction: userInstruction,
        change_summary: proposal.change_summary,
        model_used: proposal.model_used,
      });
      setIterReview(null);
      setProposal(null);
    } catch (err: unknown) {
      setIterError(err instanceof Error ? err.message : '应用策略修改失败');
    } finally {
      setApplyingIter(false);
    }
  };

  const currentIterStrat = iterReview ? strategyMap.get(iterReview.strategy_id) : undefined;

  return (
    <section className="space-y-6">
      {/* Top 4-column Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl amber-card-elevated p-4">
          <div className="text-xs text-stone-600 mb-1.5">账户模拟/实盘净值</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-stone-900">
            ${data.risk.current_equity_usdt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-xs text-stone-600 font-mono tabular-nums mt-1">
            初始资金 ${data.risk.initial_equity_usdt.toLocaleString()}
          </div>
        </div>

        <div className="rounded-xl amber-card-elevated p-4">
          <div className="text-xs text-stone-600 mb-1.5">
            <TermHint termKey="unrealized_pnl" label="持仓浮动盈亏 / 当日已实现" />
          </div>
          <div className="flex items-baseline gap-2.5">
            <span
              className={`text-2xl font-semibold font-mono tabular-nums ${
                totalUnrealized >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {totalUnrealized >= 0 ? '+' : ''}
              {totalUnrealized.toFixed(2)}
            </span>
            <span
              className={`text-xs font-mono tabular-nums ${
                data.risk.daily_realized_pnl >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              日结 {data.risk.daily_realized_pnl >= 0 ? '+' : ''}
              {data.risk.daily_realized_pnl.toFixed(2)} U
            </span>
          </div>
          <div className="text-xs text-stone-600 font-mono tabular-nums mt-1">
            活跃持仓 {openOrders.length} / {data.risk.max_open_orders} 上限
          </div>
        </div>

        <div className="rounded-xl amber-card-elevated p-4">
          <div className="text-xs text-stone-600 mb-1.5">
            <TermHint termKey="rr_ratio" label="① 开单审核通过率" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-stone-900">
            {approvalRate}%
          </div>
          <div className="text-xs text-stone-600 tabular-nums mt-1">
            共 {data.signals.length} 条信号 · 通过 {approvedSignals} 条
          </div>
        </div>

        <div className="rounded-xl amber-card-elevated p-4">
          <div className="text-xs text-stone-600 mb-1.5">
            <TermHint termKey="post_trade_review" label="④ 止损复盘待处理" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-violet-800">
            {pendingReviews.length}
          </div>
          <div className="text-xs text-stone-600 tabular-nums mt-1">
            累计复盘报告 {data.reviews.length} 份
          </div>
        </div>
      </div>

      {/* Filter & Segmented Tab Bar */}
      <div className="rounded-2xl amber-card-elevated p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F2EBE0]">
            <button
              type="button"
              onClick={() => setSubTab('orders')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                subTab === 'orders'
                  ? 'bg-[#FFFDF9] text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              持仓与订单 ({data.orders.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('signals')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                subTab === 'signals'
                  ? 'bg-white text-stone-900 shadow-sm'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              ① 开单审核流水 ({data.signals.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('reviews')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                subTab === 'reviews'
                  ? 'bg-white text-stone-900 shadow-sm'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              ④ 止损复盘 ({pendingReviews.length} 待处理)
            </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索交易对、策略或交易所..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-amber-900/15 bg-[#FAF8F4] text-stone-800 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
            />
          </div>
        </div>

        {/* Orders Table */}
        {subTab === 'orders' && (
          <div className="overflow-x-auto">
            {filteredOrders.length === 0 ? (
              <div className="py-10 text-center space-y-3">
                <p className="text-sm text-stone-500">暂无匹配的订单记录。</p>
                <button
                  type="button"
                  onClick={onTriggerCycle}
                  className="px-4 py-2 rounded-lg text-xs font-medium bg-amber-600 text-white hover:bg-amber-700 transition-colors cursor-pointer"
                >
                  运行一轮策略演练生成订单
                </button>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-amber-900/10 text-[11px] font-medium text-stone-500">
                    <th className="py-2.5 pr-3">交易对 / 方向</th>
                    <th className="py-2.5 px-3">策略与绑定交易所</th>
                    <th className="py-2.5 px-3">
                      <TermHint termKey="dry_run" label="模式" />
                    </th>
                    <th className="py-2.5 px-3 text-right">入场 / 现价</th>
                    <th className="py-2.5 px-3 text-right">止损 / 止盈</th>
                    <th className="py-2.5 px-3 text-right">盈亏 (USDT)</th>
                    <th className="py-2.5 pl-3 text-right">状态 / 操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-900/8 text-xs">
                  {filteredOrders.map((o) => {
                    const pnl = o.status === 'OPEN' ? o.unrealized_pnl : o.realized_pnl;
                    return (
                      <tr key={o.id} className="hover:bg-[#FAF8F4]/70 transition-colors">
                        <td className="py-3 pr-3">
                          <div className="font-medium text-stone-900">{o.symbol}</div>
                          <div
                            className={`text-[11px] font-medium ${
                              o.side === 'LONG' ? 'text-emerald-700' : 'text-red-600'
                            }`}
                          >
                            {o.side} · {o.market_type}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="text-stone-800 truncate max-w-[200px]">{o.strategy_name}</div>
                          <div className="text-[11px] text-stone-500">
                            {o.exchange_name} · ${o.notional_usdt.toFixed(0)}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`text-[11px] font-medium ${
                              o.mode === 'dry_run' ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {o.mode === 'dry_run' ? 'Dry-Run' : 'Live 实盘'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          <div className="text-stone-800">{o.entry_price}</div>
                          <div className="text-[11px] text-stone-500">{o.current_price}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          <div className="text-red-600">SL {o.stop_loss_price}</div>
                          <div className="text-emerald-700 text-[11px]">TP {o.take_profit_price}</div>
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono tabular-nums font-medium ${
                            pnl >= 0 ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {pnl >= 0 ? '+' : ''}
                          {pnl.toFixed(2)}
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          {o.status === 'OPEN' ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyId === o.id}
                                onClick={() => runAction(o.id, () => onCloseOrder(o.id))}
                                className="px-2.5 py-1 rounded-md border border-amber-900/15 text-[11px] font-medium text-stone-700 hover:bg-stone-100 transition-colors cursor-pointer"
                              >
                                平仓
                              </button>
                              {o.mode === 'dry_run' && (
                                <button
                                  type="button"
                                  disabled={busyId === o.id}
                                  onClick={() => runAction(o.id, () => onSimulateSl(o.id))}
                                  className="px-2.5 py-1 rounded-md border border-violet-600/30 text-[11px] font-medium text-violet-700 hover:bg-violet-50 transition-colors cursor-pointer"
                                >
                                  模拟止损→复盘
                                </button>
                              )}
                            </div>
                          ) : (
                            <span
                              className={`text-[11px] font-medium ${
                                o.status === 'TP_CLOSED'
                                  ? 'text-emerald-700'
                                  : o.status === 'SL_CLOSED'
                                  ? 'text-red-600'
                                  : 'text-stone-500'
                              }`}
                            >
                              {o.status === 'TP_CLOSED'
                                ? '止盈平仓'
                                : o.status === 'SL_CLOSED'
                                ? '止损平仓'
                                : '手动平仓'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Signals Audit Log */}
        {subTab === 'signals' && (
          <div className="divide-y divide-amber-900/10">
            {filteredSignals.map((sig) => (
              <div key={sig.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-stone-900">
                      {sig.symbol} · {sig.side}
                    </span>
                    <span className="text-stone-400">·</span>
                    <span className="text-stone-700">{sig.strategy_name}</span>
                    <span className="text-stone-400">·</span>
                    <span className="font-mono tabular-nums text-amber-800">
                      R:R {sig.risk_reward_ratio}
                    </span>
                    <span className="text-stone-400">·</span>
                    <span className="font-mono tabular-nums text-stone-500">
                      入场 {sig.entry_price} / 止损 {sig.stop_loss_price} / 止盈 {sig.take_profit_price}
                    </span>
                  </div>
                  <p className="text-xs text-stone-600 leading-relaxed">{sig.audit_reason}</p>
                  <div className="text-[11.5px] text-stone-500 font-mono tabular-nums">
                    {sig.risk_check_detail} · 审核模型：{sig.llm_model_used} · {sig.created_at.slice(11, 19)}
                  </div>
                </div>
                <div className="shrink-0">
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-medium ${
                      sig.audit_status === 'APPROVED' ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {sig.audit_status === 'APPROVED' ? (
                      <>
                        <Check className="w-3.5 h-3.5" /> 审核放行
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="w-3.5 h-3.5" /> 审核拦截
                      </>
                    )}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ④ Post-Trade Reviews */}
        {subTab === 'reviews' && (
          <div className="space-y-3">
            {filteredReviews.length === 0 ? (
              <p className="py-8 text-center text-xs text-stone-500">
                暂无止损复盘记录。可在「持仓与订单」中点击任意 Dry-Run 持仓的「模拟止损→复盘」体验完整闭环。
              </p>
            ) : (
              filteredReviews.map((rev) => (
                <div
                  key={rev.id}
                  className="rounded-xl border border-amber-900/15 bg-[#FAF8F4]/75 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-medium text-stone-900">
                      {rev.strategy_name} · {rev.symbol} {rev.side} @ {rev.exchange_name}
                      <span className="ml-2 font-mono tabular-nums text-red-600">
                        ({rev.realized_pnl.toFixed(2)} USDT)
                      </span>
                    </div>
                    <span
                      className={`text-xs font-medium ${
                        rev.status === 'PENDING'
                          ? 'text-violet-700'
                          : rev.status === 'APPLIED'
                          ? 'text-emerald-700'
                          : 'text-stone-400'
                      }`}
                    >
                      {rev.status === 'PENDING'
                        ? '待确认迭代'
                        : rev.status === 'APPLIED'
                        ? '已采纳并迭代策略'
                        : '已忽略'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="text-[11px] font-medium text-stone-500 mb-1">止损根因归因</div>
                      <p className="text-stone-700 leading-relaxed">{rev.root_cause}</p>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-stone-500 mb-1">LLM 策略优化建议</div>
                      <p className="text-stone-700 leading-relaxed">{rev.llm_analysis}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-amber-900/10">
                    <div className="text-[11px] font-mono tabular-nums text-stone-600">
                      建议参数：{JSON.stringify(rev.suggested_params)}
                    </div>
                    {rev.status === 'PENDING' && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === rev.id}
                          onClick={() => runAction(rev.id, () => onDismissReview(rev.id))}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-900/15 text-xs font-medium text-stone-600 hover:bg-white transition-colors cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" /> 忽略
                        </button>
                        <button
                          type="button"
                          onClick={() => openIterationModal(rev)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-violet-700 text-white text-xs font-medium hover:bg-violet-800 transition-colors cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> 采纳并迭代策略
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* ④ -> ⑥ Interactive LLM Strategy Iteration Modal */}
      {iterReview && proposal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/45 backdrop-blur-[2px]">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-[#FFFDF9] border border-amber-900/20 p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-4 pb-3 border-b border-amber-900/10">
              <div>
                <h3 className="text-base font-semibold text-stone-900">
                  ④→⑥ LLM 策略迭代工作台 · {iterReview.strategy_name}
                </h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  输入您的策略修改意见，让 LLM 直接改写策略规则、周期与风控参数并升级版本
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIterReview(null)}
                className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {iterError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {iterError}
              </div>
            )}

            {/* Review Context */}
            <div className="rounded-xl bg-[#FAF8F4] border border-amber-900/10 p-3.5 text-xs space-y-1.5">
              <div className="font-medium text-stone-800">
                止损上下文：{iterReview.symbol} {iterReview.side} ({iterReview.realized_pnl.toFixed(2)} U)
              </div>
              <p className="text-stone-600 leading-relaxed">{iterReview.root_cause}</p>
            </div>

            {/* User Modification Instruction Input */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-stone-800">
                您的修改意见（LLM 将优先按您的指令直接修改策略）
              </label>
              <textarea
                rows={3}
                value={userInstruction}
                onChange={(e) => setUserInstruction(e.target.value)}
                placeholder="例如：把周期从 5m 调整为 15m，增加成交量突破确认规则，并把止损放宽至 1.4% 避免插针..."
                className="w-full px-3 py-2 rounded-xl border border-amber-900/20 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-violet-500/40"
              />
              <div className="flex flex-wrap gap-1.5">
                {QUICK_INSTRUCTIONS.map((hint) => (
                  <button
                    key={hint}
                    type="button"
                    onClick={() => setUserInstruction(hint)}
                    className="px-2.5 py-1 rounded-md border border-amber-900/15 bg-[#FAF8F4] text-[11px] text-stone-600 hover:border-violet-500/40 hover:text-violet-800 transition-colors cursor-pointer"
                  >
                    {hint}
                  </button>
                ))}
              </div>
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={generatingProposal}
                  onClick={handleGenerateWithLlm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {generatingProposal ? 'LLM 正在生成策略修改方案...' : '让 LLM 生成策略修改方案'}
                </button>
              </div>
            </div>

            {/* Before vs After Strategy Diff Preview */}
            <div className="rounded-xl border border-violet-600/25 bg-violet-50/30 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-violet-900">
                  策略迭代预览（v{currentIterStrat?.version ?? 1} → v{(currentIterStrat?.version ?? 1) + 1}）
                </span>
                <span className="text-[11px] text-stone-500">
                  来源：{proposal.model_used}
                </span>
              </div>

              <div className="text-xs text-stone-700 bg-white rounded-lg border border-amber-900/10 px-3 py-2">
                <span className="font-medium text-stone-900">本次改动摘要：</span>
                {proposal.change_summary}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] text-stone-500 mb-1">
                    策略核心类型（原：{currentIterStrat?.strategy_type}）
                  </label>
                  <select
                    value={proposal.strategy_type}
                    onChange={(e) => setProposal({ ...proposal, strategy_type: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-amber-900/20 bg-white text-xs"
                  >
                    <option value="EMA_MOMENTUM">EMA_MOMENTUM（均线趋势动量）</option>
                    <option value="VOLATILITY_BREAKOUT">VOLATILITY_BREAKOUT（波动率突破）</option>
                    <option value="BOLL_REVERSION">BOLL_REVERSION（布林均值回归）</option>
                    <option value="AI_SENTIMENT_RESONANCE">AI_SENTIMENT_RESONANCE（AI 量价共振）</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-stone-500 mb-1">
                    K 线周期（原：{currentIterStrat?.timeframe}）
                  </label>
                  <select
                    value={proposal.timeframe}
                    onChange={(e) => setProposal({ ...proposal, timeframe: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-amber-900/20 bg-white text-xs"
                  >
                    {['1m', '5m', '15m', '1h', '4h', '1d'].map((tf) => (
                      <option key={tf} value={tf}>
                        {tf}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-stone-500 mb-1">
                  修改后策略交易规则（可直接微调）
                </label>
                <textarea
                  rows={2}
                  value={proposal.logic_rules}
                  onChange={(e) => setProposal({ ...proposal, logic_rules: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-800"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                {(
                  [
                    ['stop_loss_pct', '止损 %'],
                    ['take_profit_pct', '止盈 %'],
                    ['position_pct', '仓位 %'],
                    ['atr_multiplier', 'ATR 倍数'],
                    ['signal_sensitivity', '敏感度'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-[10px] text-stone-500 mb-0.5">
                      {label} (原 {currentIterStrat?.params[key] ?? '-'})
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      value={proposal.suggested_params[key] ?? 0}
                      onChange={(e) =>
                        setProposal({
                          ...proposal,
                          suggested_params: {
                            ...proposal.suggested_params,
                            [key]: Number(e.target.value),
                          },
                        })
                      }
                      className="w-full px-2 py-1 rounded border border-amber-900/20 bg-white font-mono tabular-nums text-xs"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-amber-900/10">
              <button
                type="button"
                onClick={() => setIterReview(null)}
                className="px-4 py-2 rounded-lg border border-amber-900/15 text-xs font-medium text-stone-700 hover:bg-stone-100 cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={applyingIter}
                onClick={handleConfirmApply}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-violet-700 text-white text-xs font-medium hover:bg-violet-800 disabled:opacity-60 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                {applyingIter ? '正在写入策略...' : '确认写入策略并升级版本'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
