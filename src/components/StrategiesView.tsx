import { Edit3, History, Plus, Power, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { SnapshotData, Strategy, StrategyParams } from '../types';
import { TermHint } from './TermHint';

interface StrategiesViewProps {
  data: SnapshotData;
  onSaveStrategy: (payload: Record<string, unknown>, id?: string) => Promise<void>;
  onDeleteStrategy: (id: string) => Promise<void>;
}

const STRATEGY_TYPES = [
  { value: 'EMA_MOMENTUM', label: '双均线趋势动量 (EMA Momentum)' },
  { value: 'VOLATILITY_BREAKOUT', label: '波动率突破共振 (Volatility Breakout)' },
  { value: 'BOLL_REVERSION', label: '布林均值回归 (Bollinger Reversion)' },
  { value: 'AI_SENTIMENT_RESONANCE', label: 'AI 量价情绪共振 (AI Resonance)' },
];

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'];

const DEFAULT_PARAMS: StrategyParams = {
  stop_loss_pct: 1.2,
  take_profit_pct: 2.8,
  position_pct: 10.0,
  atr_multiplier: 1.6,
  signal_sensitivity: 0.72,
};

export function StrategiesView({
  data,
  onSaveStrategy,
  onDeleteStrategy,
}: StrategiesViewProps) {
  const [editing, setEditing] = useState<Strategy | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [name, setName] = useState('');
  const [strategyType, setStrategyType] = useState('EMA_MOMENTUM');
  const [timeframe, setTimeframe] = useState('15m');
  const [logicRules, setLogicRules] = useState('');
  const [selectedPairs, setSelectedPairs] = useState<string[]>([]);
  const [selectedExchanges, setSelectedExchanges] = useState<string[]>([]);
  const [params, setParams] = useState<StrategyParams>(DEFAULT_PARAMS);
  const [isActive, setIsActive] = useState(true);

  const exchangeMap = new Map(data.exchanges.map((ex) => [ex.id, ex]));

  const openCreate = () => {
    setEditing(null);
    setIsCreating(true);
    setFormError('');
    setName('');
    setStrategyType('EMA_MOMENTUM');
    setTimeframe('15m');
    setLogicRules('当短期动量突破且成交量放大时顺势入场，严格遵守止损与盈亏比门槛。');
    setSelectedPairs(data.pairs.filter((p) => p.is_active).slice(0, 2).map((p) => p.symbol));
    setSelectedExchanges(data.exchanges.filter((e) => e.is_enabled).slice(0, 2).map((e) => e.id));
    setParams({ ...DEFAULT_PARAMS });
    setIsActive(true);
  };

  const openEdit = (strat: Strategy) => {
    setIsCreating(false);
    setEditing(strat);
    setFormError('');
    setName(strat.name);
    setStrategyType(strat.strategy_type);
    setTimeframe(strat.timeframe);
    setLogicRules(strat.logic_rules || '');
    setSelectedPairs([...strat.pairs]);
    setSelectedExchanges([...strat.exchange_ids]);
    setParams({ ...DEFAULT_PARAMS, ...strat.params });
    setIsActive(strat.is_active);
  };

  const closeDrawer = () => {
    setIsCreating(false);
    setEditing(null);
    setFormError('');
  };

  const toggleItem = (list: string[], val: string, setter: (v: string[]) => void) => {
    setter(list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  };

  const expectedRr =
    params.stop_loss_pct > 0 ? (params.take_profit_pct / params.stop_loss_pct).toFixed(2) : '0.00';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('请输入策略名称。');
      return;
    }
    if (selectedPairs.length === 0) {
      setFormError('请至少选择一个目标交易对（来自 ③ 交易对清单）。');
      return;
    }
    if (selectedExchanges.length === 0) {
      setFormError('请至少绑定一个交易所。');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      await onSaveStrategy(
        {
          name: name.trim(),
          strategy_type: strategyType,
          timeframe,
          logic_rules: logicRules.trim(),
          pairs: selectedPairs,
          exchange_ids: selectedExchanges,
          params,
          is_active: isActive,
        },
        editing?.id,
      );
      closeDrawer();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-stone-900">⑥ 策略组管理与多交易所绑定</h2>
          <p className="text-xs text-stone-500 mt-0.5">
            新增、编辑或删除量化策略；每个策略可同时绑定{' '}
            <TermHint termKey="fan_out" label="1 个或多个交易所" />，并可接收 ④ 复盘的 LLM 自动迭代更新。
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" /> 新增策略
        </button>
      </div>

      {/* Strategy Cards Grid */}
      {data.strategies.length === 0 ? (
        <div className="rounded-2xl bg-white border border-amber-900/15 p-10 text-center space-y-3">
          <p className="text-sm text-stone-600">当前策略组为空，点击下方按钮创建第一条多交易所策略。</p>
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 transition-colors cursor-pointer"
          >
            创建第一条策略
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {data.strategies.map((strat) => {
            const rr =
              strat.params.stop_loss_pct > 0
                ? (strat.params.take_profit_pct / strat.params.stop_loss_pct).toFixed(2)
                : '-';
            const boundNames = strat.exchange_ids
              .map((eid) => exchangeMap.get(eid)?.name || eid)
              .join(' + ');

            return (
              <div
                key={strat.id}
                className="amber-sheen-card amber-sheen-hover rounded-2xl amber-card-elevated p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-stone-900 truncate">{strat.name}</h3>
                      <div className="text-[11px] text-stone-500 mt-0.5">
                        {STRATEGY_TYPES.find((t) => t.value === strat.strategy_type)?.label || strat.strategy_type} · {strat.timeframe} · v{strat.version}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSaveStrategy({ is_active: !strat.is_active }, strat.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        strat.is_active
                          ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'bg-stone-100 text-stone-500 hover:bg-stone-200'
                      }`}
                    >
                      <Power className="w-3 h-3" />
                      {strat.is_active ? '运行中' : '已停用'}
                    </button>
                  </div>

                  {strat.logic_rules && (
                    <div className="rounded-lg bg-[#FAF8F4] border border-amber-900/10 px-3 py-2 text-[11px] text-stone-600 leading-relaxed">
                      {strat.logic_rules}
                    </div>
                  )}

                  {strat.last_iteration_note && (
                    <div className="text-[11px] text-violet-700">
                      最近迭代：{strat.last_iteration_note}
                    </div>
                  )}

                  <div className="text-xs text-stone-600 space-y-1.5 pt-2 border-t border-amber-900/10">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-stone-500">目标交易对 (③)</span>
                      <span className={strat.pairs.length > 0 ? 'font-mono text-stone-800' : 'text-stone-500'}>
                        {strat.pairs.join(', ') || '未指定'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-stone-500">绑定交易所 ({strat.exchange_ids.length})</span>
                      <span className="text-stone-800 truncate max-w-[190px]" title={boundNames}>
                        {boundNames || '未绑定'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-stone-500">止损 / 止盈 / 预估 R:R</span>
                      <span className="font-mono tabular-nums text-stone-800">
                        {strat.params.stop_loss_pct}% / {strat.params.take_profit_pct}% ({rr})
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-amber-900/10">
                  <div className="text-xs tabular-nums">
                    <span className={strat.total_pnl >= 0 ? 'font-mono text-emerald-700 font-semibold' : 'font-mono text-red-700 font-semibold'}>
                      {strat.total_pnl >= 0 ? '+' : ''}
                      {strat.total_pnl.toFixed(2)} U
                    </span>
                    <span className="text-stone-500 ml-2">
                      {strat.win_count}胜 {strat.loss_count}负
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEdit(strat)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-stone-700 hover:bg-[#F4EFE6] transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> 编辑
                    </button>
                    {confirmDeleteId === strat.id ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteStrategy(strat.id);
                          setConfirmDeleteId(null);
                        }}
                        className="px-2.5 py-1 rounded-md text-xs font-medium bg-red-600 text-white hover:bg-red-700 transition-colors cursor-pointer"
                      >
                        确认删除
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`删除策略 ${strat.name}`}
                        onClick={() => setConfirmDeleteId(strat.id)}
                        className="p-1.5 rounded-md text-stone-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ④ -> ⑥ LLM Strategy Iteration History */}
      {data.iterations.length > 0 && (
        <div className="rounded-2xl amber-card-elevated p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <History className="w-4 h-4 text-violet-800" />
            <span>④→⑥ 策略 LLM 迭代演进记录</span>
          </div>
          <div className="divide-y divide-amber-900/10">
            {data.iterations.slice(0, 6).map((it) => {
              const strat = data.strategies.find((s) => s.id === it.strategy_id);
              return (
                <div key={it.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-medium text-stone-900">
                      {strat?.name || it.strategy_id} · v{it.version_from} → v{it.version_to}
                      <span className="text-violet-800 ml-2">{it.change_summary}</span>
                    </div>
                    {it.user_instruction && (
                      <div className="text-[11.5px] text-stone-600">用户指令：{it.user_instruction}</div>
                    )}
                  </div>
                  <span className="text-[11.5px] font-mono tabular-nums text-stone-500 shrink-0">
                    {it.model_used} · {it.created_at.slice(11, 19)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Create / Edit Slide-Over Drawer */}
      {(isCreating || editing) && (
        <div className="fixed inset-0 z-50 flex justify-end bg-stone-950/35 backdrop-blur-[2px]">
          <div className="w-full max-w-xl bg-[#FFFDF9] h-full overflow-y-auto border-l border-amber-900/15 p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-amber-900/10">
              <div>
                <h3 className="text-base font-semibold text-stone-900">
                  {editing ? `编辑策略：${editing.name}` : '新增量化策略'}
                </h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  配置策略信号算法、执行规则、目标交易对与多交易所路由绑定
                </p>
              </div>
              <button
                type="button"
                onClick={closeDrawer}
                className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5 mt-5">
              {formError && (
                <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">策略名称</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：策略 4 · 多所共振突破"
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">策略核心逻辑</label>
                  <select
                    value={strategyType}
                    onChange={(e) => setStrategyType(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                  >
                    {STRATEGY_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">K 线周期</label>
                  <select
                    value={timeframe}
                    onChange={(e) => setTimeframe(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                  >
                    {TIMEFRAMES.map((tf) => (
                      <option key={tf} value={tf}>
                        {tf}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    策略进出场与过滤规则（供 ① 审核与 ④ LLM 迭代参考）
                  </label>
                  <textarea
                    rows={2}
                    value={logicRules}
                    onChange={(e) => setLogicRules(e.target.value)}
                    placeholder="描述触发进场、量价过滤与离场条件..."
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-800"
                  />
                </div>
              </div>

              {/* Bound Pairs (from ③) */}
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-2">
                  目标交易对（受 ③ 交易对清单约束）
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {data.pairs.map((p) => {
                    const checked = selectedPairs.includes(p.symbol);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleItem(selectedPairs, p.symbol, setSelectedPairs)}
                        className={`px-3 py-2 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                          checked
                            ? 'border-amber-600 bg-amber-50/70 text-amber-950 font-medium'
                            : 'border-amber-900/15 bg-white text-stone-600 hover:border-amber-700/35'
                        }`}
                      >
                        <div>{p.symbol}</div>
                        <div className="text-[10px] text-stone-500">{p.market_type}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Multi-Exchange Binding */}
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-2">
                  <TermHint termKey="fan_out" label="绑定交易所（支持多选，扇出执行）" />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {data.exchanges.map((ex) => {
                    const checked = selectedExchanges.includes(ex.id);
                    return (
                      <button
                        key={ex.id}
                        type="button"
                        onClick={() => toggleItem(selectedExchanges, ex.id, setSelectedExchanges)}
                        className={`px-3 py-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                          checked
                            ? 'border-amber-600 bg-amber-50/75 text-stone-900'
                            : 'border-amber-900/15 bg-white text-stone-600 hover:border-amber-700/35'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium truncate">{ex.name}</span>
                          <span className="text-[10px] font-mono text-amber-800 shrink-0">
                            {ex.mode === 'dry_run' ? 'Dry-Run' : 'Live'}
                          </span>
                        </div>
                        <div className="text-[11px] text-stone-500 mt-0.5">
                          {ex.preset_code.toUpperCase()} · {ex.ws_status}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Strategy Parameters */}
              <div className="rounded-xl bg-[#FAF8F4] border border-amber-900/10 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-800">风控与信号参数</span>
                  <span className="text-xs font-mono tabular-nums text-amber-800">
                    <TermHint termKey="rr_ratio" label={`预估 R:R ${expectedRr}`} />
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-stone-600 mb-1">止损比例 (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.2"
                      max="15"
                      value={params.stop_loss_pct}
                      onChange={(e) => setParams({ ...params, stop_loss_pct: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-stone-600 mb-1">止盈比例 (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.5"
                      max="50"
                      value={params.take_profit_pct}
                      onChange={(e) => setParams({ ...params, take_profit_pct: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-stone-600 mb-1">
                      <TermHint termKey="max_position_pct" label="单信号仓位 (%)" />
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="1"
                      max="50"
                      value={params.position_pct}
                      onChange={(e) => setParams({ ...params, position_pct: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-stone-600 mb-1">
                      <TermHint termKey="atr_multiplier" label="ATR 缓冲倍数" />
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.5"
                      max="5"
                      value={params.atr_multiplier}
                      onChange={(e) => setParams({ ...params, atr_multiplier: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] text-stone-600 mb-1">
                      <TermHint termKey="signal_sensitivity" label="信号触发敏感度 (0.45 ~ 0.95)" />
                    </label>
                    <input
                      type="number"
                      step="0.02"
                      min="0.45"
                      max="0.95"
                      value={params.signal_sensitivity}
                      onChange={(e) => setParams({ ...params, signal_sensitivity: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="rounded border-amber-900/30 text-amber-600 focus:ring-amber-500"
                />
                保存后立即启用并纳入自动策略周期调度
              </label>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-amber-900/10">
                <button
                  type="button"
                  onClick={closeDrawer}
                  className="px-4 py-2 rounded-lg border border-amber-900/15 text-xs font-medium text-stone-700 hover:bg-stone-100 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? '保存中...' : editing ? '保存修改' : '创建策略'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
