import { ArrowRight, Sparkles } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { PipelineEvent, SnapshotData } from '../types';
import { TermHint } from './TermHint';

export type TopologyNodeKey =
  | 'strategy'
  | 'pairs'
  | 'risk'
  | 'audit'
  | 'execution'
  | 'review'
  | 'exchanges';

interface ArchitectureTopologyProps {
  data: SnapshotData;
  activePulseEdge: string | null;
  recentEvents: PipelineEvent[];
  onNavigateTab: (tab: 'monitor' | 'strategies' | 'config', subTab?: string) => void;
  onTriggerCycle: () => void;
  triggerLoading: boolean;
}

interface ComputedConnector {
  id: string;
  d: string;
  label: string;
  labelX: number;
  labelY: number;
  labelAlign: 'center' | 'right';
  kind: 'flow' | 'constraint';
  bidirectional?: boolean;
  dur: string;
}

interface CanvasGeometry {
  width: number;
  height: number;
  connectors: ComputedConnector[];
}

export function ArchitectureTopology({
  data,
  activePulseEdge,
  recentEvents,
  onNavigateTab,
  onTriggerCycle,
  triggerLoading,
}: ArchitectureTopologyProps) {
  const [selectedNode, setSelectedNode] = useState<TopologyNodeKey>('audit');

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const strategyRef = useRef<HTMLDivElement | null>(null);
  const pairsRef = useRef<HTMLDivElement | null>(null);
  const riskRef = useRef<HTMLDivElement | null>(null);
  const auditRef = useRef<HTMLDivElement | null>(null);
  const execRef = useRef<HTMLDivElement | null>(null);
  const reviewRef = useRef<HTMLDivElement | null>(null);
  const exchangesRef = useRef<HTMLDivElement | null>(null);

  const [geom, setGeom] = useState<CanvasGeometry | null>(null);

  const measureGeometry = useCallback(() => {
    const root = canvasRef.current;
    if (!root || window.innerWidth < 1024) {
      setGeom(null);
      return;
    }
    const refs = {
      strategy: strategyRef.current,
      pairs: pairsRef.current,
      risk: riskRef.current,
      audit: auditRef.current,
      exec: execRef.current,
      review: reviewRef.current,
      exchanges: exchangesRef.current,
    };
    if (Object.values(refs).some((el) => !el)) return;

    const rootRect = root.getBoundingClientRect();
    const box = (el: HTMLDivElement) => {
      const r = el.getBoundingClientRect();
      return {
        left: r.left - rootRect.left,
        right: r.right - rootRect.left,
        top: r.top - rootRect.top,
        bottom: r.bottom - rootRect.top,
        cx: r.left - rootRect.left + r.width / 2,
        cy: r.top - rootRect.top + r.height / 2,
      };
    };

    const s = box(refs.strategy!);
    const p = box(refs.pairs!);
    const rk = box(refs.risk!);
    const au = box(refs.audit!);
    const ex = box(refs.exec!);
    const rv = box(refs.review!);
    const exh = box(refs.exchanges!);

    // Route risk->audit horizontal lane slightly lower in the 48px gutter so label floats cleanly above without touching cards or beam
    const riskAuditLaneY = rk.bottom + 30;

    const connectors: ComputedConnector[] = [
      // 1. ③ Pairs -> ⑥ Strategy Group (constraint)
      {
        id: 'pairs_to_strategy',
        d: `M ${p.left - 3} ${p.cy} L ${s.right + 6} ${p.cy}`,
        label: '交易对清单',
        labelX: (p.left + s.right) / 2,
        labelY: p.cy - 14,
        labelAlign: 'center',
        kind: 'constraint',
        dur: '3.2s',
      },
      // 2. ⑤ Risk -> ① Audit (constraint)
      {
        id: 'risk_to_audit',
        d: `M ${rk.cx} ${rk.bottom + 3} L ${rk.cx} ${riskAuditLaneY} L ${au.cx} ${riskAuditLaneY} L ${au.cx} ${au.top - 6}`,
        label: '仓位 · 单笔 · 日熔断',
        labelX: (rk.cx + au.cx) / 2,
        labelY: riskAuditLaneY - 14,
        labelAlign: 'center',
        kind: 'constraint',
        dur: '3.2s',
      },
      // 3. ⑥ Strategy Group -> ① Audit (unified amber flow)
      {
        id: 'strategy_to_audit',
        d: `M ${s.right + 3} ${au.cy} L ${au.left - 6} ${au.cy}`,
        label: '交易信号',
        labelX: (s.right + au.left) / 2,
        labelY: au.cy - 14,
        labelAlign: 'center',
        kind: 'flow',
        dur: '1.8s',
      },
      // 4. ① Audit -> ② Execution (unified amber flow)
      {
        id: 'audit_to_exec',
        d: `M ${au.right + 3} ${au.cy} L ${ex.left - 6} ${ex.cy}`,
        label: '可执行信号',
        labelX: (au.right + ex.left) / 2,
        labelY: (au.cy + ex.cy) / 2 - 14,
        labelAlign: 'center',
        kind: 'flow',
        dur: '1.8s',
      },
      // 5. ② Execution <-> Exchanges (unified amber flow)
      {
        id: 'exec_to_exchange',
        d: `M ${ex.right + 6} ${ex.cy} L ${exh.left - 6} ${ex.cy}`,
        label: 'WS / API',
        labelX: (ex.right + exh.left) / 2,
        labelY: ex.cy - 14,
        labelAlign: 'center',
        kind: 'flow',
        bidirectional: true,
        dur: '1.8s',
      },
      // 6. ② Execution -> ④ Review (unified amber flow, vertical)
      {
        id: 'exec_to_review',
        d: `M ${ex.cx} ${ex.bottom + 3} L ${rv.cx} ${rv.top - 6}`,
        label: '止损单',
        labelX: ex.cx + 12,
        labelY: (ex.bottom + rv.top) / 2,
        labelAlign: 'right',
        kind: 'flow',
        dur: '1.6s',
      },
      // 7. ④ Review -> ⑥ Strategy Group (unified amber flow, return loop)
      {
        id: 'review_to_strategy',
        d: `M ${rv.left - 3} ${rv.cy} L ${s.right + 6} ${rv.cy}`,
        label: '复盘反馈（迭代策略）',
        labelX: (rv.left + s.right) / 2,
        labelY: rv.cy - 14,
        labelAlign: 'center',
        kind: 'flow',
        dur: '2.8s',
      },
    ];

    setGeom({
      width: rootRect.width,
      height: rootRect.height,
      connectors,
    });
  }, []);

  useLayoutEffect(() => {
    measureGeometry();
    const ro = new ResizeObserver(() => measureGeometry());
    if (canvasRef.current) ro.observe(canvasRef.current);
    window.addEventListener('resize', measureGeometry);
    let cancelled = false;
    document.fonts?.ready?.then(() => {
      if (!cancelled) measureGeometry();
    });
    return () => {
      cancelled = true;
      ro.disconnect();
      window.removeEventListener('resize', measureGeometry);
    };
  }, [measureGeometry, data.strategies.length, data.exchanges.length]);

  const activeStrategies = data.strategies.filter((s) => s.is_active);
  const activePairs = data.pairs.filter((p) => p.is_active);
  const openOrders = data.orders.filter((o) => o.status === 'OPEN');
  const pendingReviews = data.reviews.filter((r) => r.status === 'PENDING');
  const approvedCount = data.signals.filter((s) => s.audit_status === 'APPROVED').length;
  const rejectedCount = data.signals.filter((s) => s.audit_status === 'REJECTED').length;
  const enabledExchanges = data.exchanges.filter((e) => e.is_enabled);
  const wsConnectedCount = enabledExchanges.filter((e) => e.ws_status === 'WS_CONNECTED').length;

  const nodeCardClass = (key: TopologyNodeKey, accent: string) => {
    const isSel = selectedNode === key;
    return `amber-sheen-card amber-sheen-hover text-left rounded-xl px-3.5 py-2.5 transition-all duration-200 cursor-pointer border bg-[#FFFDF9] relative z-20 ${
      isSel
        ? `amber-sheen-active ring-2 ${accent} shadow-sm`
        : 'border-amber-900/15 hover:border-amber-700/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
    }`;
  };

  return (
    <section className="space-y-4">
      <div className="relative rounded-2xl amber-card-elevated px-5 py-4 overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 left-1/3 w-96 h-40 rounded-full bg-amber-400/10 blur-3xl"
        />

        {/* Compact Header Bar */}
        <div className="relative flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-amber-900/10">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <h2 className="text-base font-semibold text-stone-900 tracking-tight">
              AI Trading 闭环流光架构图
            </h2>
            <p className="text-xs text-stone-600">
              点击任意节点查看详情 · 策略出信号 → 审核执行 → 止损复盘直接迭代策略
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-stone-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-amber-600 inline-block rounded" />
              闭环流光通道
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 border-t-2 border-dashed border-stone-500 inline-block" />
              规则约束
            </span>
            <button
              type="button"
              onClick={onTriggerCycle}
              disabled={triggerLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {triggerLoading ? '执行中...' : '触发一轮闭环'}
            </button>
          </div>
        </div>

        {/* Measured Port-to-Port Compact Topology Container */}
        <div ref={canvasRef} className="relative">
          {/* Unified Financial Amber Flowing-Light SVG Layer */}
          {geom && (
            <>
              <svg
                aria-hidden="true"
                width={geom.width}
                height={geom.height}
                viewBox={`0 0 ${geom.width} ${geom.height}`}
                className="hidden lg:block absolute inset-0 pointer-events-none z-10 overflow-visible"
              >
                <defs>
                  <linearGradient
                    id="beam-amber-unified"
                    gradientUnits="userSpaceOnUse"
                    x1="0"
                    y1="0"
                    x2={geom.width}
                    y2={geom.height * 0.4}
                  >
                    <stop offset="0%" stopColor="#B45309" stopOpacity="0.88" />
                    <stop offset="50%" stopColor="#D97706" stopOpacity="0.96" />
                    <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.92" />
                  </linearGradient>
                  <filter
                    id="soft-amber-glow"
                    filterUnits="userSpaceOnUse"
                    x="-60"
                    y="-60"
                    width={geom.width + 120}
                    height={geom.height + 120}
                  >
                    <feGaussianBlur stdDeviation="2.8" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                  <marker id="arrow-amber-unified" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#D97706" />
                  </marker>
                  <marker id="arrow-constraint-unified" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#78716C" />
                  </marker>
                </defs>

                {geom.connectors.map((c) => {
                  const isHot = activePulseEdge === c.id;
                  const isConstraint = c.kind === 'constraint';

                  if (isConstraint) {
                    return (
                      <g key={c.id}>
                        <path
                          d={c.d}
                          fill="none"
                          stroke="#78716C"
                          strokeWidth={1.6}
                          strokeOpacity={0.72}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          markerEnd="url(#arrow-constraint-unified)"
                          className="amber-flow-line-constraint"
                        />
                      </g>
                    );
                  }

                  return (
                    <g key={c.id}>
                      {/* Unified Ambient Amber Halo */}
                      <path
                        d={c.d}
                        fill="none"
                        stroke="#F59E0B"
                        strokeOpacity={isHot ? 0.36 : 0.14}
                        strokeWidth={isHot ? 9 : 5.5}
                        strokeLinecap="round"
                        filter="url(#soft-amber-glow)"
                      />

                      {/* Unified Molten Amber Core Track */}
                      <path
                        d={c.d}
                        fill="none"
                        stroke="url(#beam-amber-unified)"
                        strokeWidth={isHot ? 3.2 : 2.3}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        markerEnd="url(#arrow-amber-unified)"
                        markerStart={c.bidirectional ? 'url(#arrow-amber-unified)' : undefined}
                      />

                      {/* Unified Inner Luminous Champagne Stream */}
                      <path
                        d={c.d}
                        fill="none"
                        stroke="#FEF3C7"
                        strokeOpacity={isHot ? 0.96 : 0.72}
                        strokeWidth={isHot ? 2.0 : 1.3}
                        strokeLinecap="round"
                        className={isHot ? 'amber-flow-line-fast' : 'amber-flow-line-calm'}
                      />

                      {/* Unified Gliding Golden Orb */}
                      <g>
                        <circle r={isHot ? 6.5 : 4.8} fill="#F59E0B" fillOpacity={isHot ? 0.38 : 0.22}>
                          <animateMotion dur={c.dur} repeatCount="indefinite" path={c.d} />
                        </circle>
                        <circle r={isHot ? 3.6 : 2.7} fill="#D97706">
                          <animateMotion dur={c.dur} repeatCount="indefinite" path={c.d} />
                        </circle>
                        <circle r={isHot ? 1.8 : 1.3} fill="#FFFBEB">
                          <animateMotion dur={c.dur} repeatCount="indefinite" path={c.d} />
                        </circle>
                      </g>
                    </g>
                  );
                })}
              </svg>

              {/* Offset Gutter Labels (strictly positioned above/beside beams, never covering flow) */}
              {geom.connectors.map((c) => {
                const isHot = activePulseEdge === c.id;
                const isConstraint = c.kind === 'constraint';

                return (
                  <div
                    key={`lbl-${c.id}`}
                    style={{
                      left: `${c.labelX}px`,
                      top: `${c.labelY}px`,
                      transform:
                        c.labelAlign === 'right' ? 'translate(0, -50%)' : 'translate(-50%, -50%)',
                    }}
                    className={`hidden lg:block absolute z-30 pointer-events-none px-1.5 py-0.5 rounded bg-[#FAF8F4]/95 border text-[11px] font-medium whitespace-nowrap transition-transform ${
                      isConstraint
                        ? 'text-stone-600 border-stone-400/30'
                        : 'text-amber-900 border-amber-700/25'
                    } ${isHot ? 'scale-105 ring-2 ring-amber-400/45' : ''}`}
                  >
                    {c.label}
                  </div>
                );
              })}
            </>
          )}

          {/* Compact 3-Zone Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-[206px_minmax(0,1fr)_196px] gap-4 lg:gap-x-20 items-stretch">
            {/* Left Column: ⑥ Strategy Group */}
            <div ref={strategyRef} className="flex flex-col">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setSelectedNode('strategy')}
                onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('strategy')}
                className={`${nodeCardClass('strategy', 'ring-amber-600/45 border-amber-600')} flex-1 flex flex-col justify-between bg-gradient-to-b from-[#FFFDF9] to-[#F7F1E6]`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-stone-900">⑥ 策略组</span>
                    <span className="text-[11px] font-mono tabular-nums text-amber-800">
                      {activeStrategies.length}/{data.strategies.length} 启用
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {data.strategies.slice(0, 3).map((strat) => (
                      <div
                        key={strat.id}
                        className="rounded-lg border border-amber-900/10 bg-[#FAF8F4] px-2.5 py-1.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-medium text-stone-900 truncate">
                            {strat.name}
                          </div>
                          <div className="text-[10.5px] text-stone-500 truncate font-mono tabular-nums">
                            {strat.timeframe} · v{strat.version}
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-mono tabular-nums shrink-0 ${
                            strat.total_pnl >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {strat.total_pnl >= 0 ? '+' : ''}
                          {strat.total_pnl.toFixed(1)}
                        </span>
                      </div>
                    ))}
                    {data.strategies.length > 3 && (
                      <div className="text-[11px] text-stone-500 px-1">
                        +{data.strategies.length - 3} 个策略已纳入调度
                      </div>
                    )}
                  </div>
                </div>
                <div className="mt-2.5 pt-2 border-t border-amber-900/10 text-[11px] font-medium text-amber-800">
                  接收 ④ 复盘自动迭代
                </div>
              </div>
            </div>

            {/* Center Decision Layer (③ ⑤ ① ② ④) */}
            <div className="relative z-0 rounded-xl border border-amber-900/15 bg-[#F5EFE4]/55 px-4 py-3.5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between text-[11.5px] text-stone-600">
                <span className="font-semibold text-stone-800">决策层</span>
                <span>审核 · 执行 · 风控 · 交易对 · 复盘</span>
              </div>

              <div className="flex flex-col gap-12">
                {/* Row 1: ③ Pairs & ⑤ Risk */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-x-16">
                  <div
                    ref={pairsRef}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedNode('pairs')}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('pairs')}
                    className={nodeCardClass('pairs', 'ring-stone-600/35 border-stone-500')}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-semibold text-stone-900">③ 交易对</span>
                      <span className="text-[11px] font-mono tabular-nums text-stone-600">
                        {activePairs.length} 个白名单
                      </span>
                    </div>
                    <div className="text-[11.5px] font-mono tabular-nums text-stone-700 truncate">
                      {activePairs.map((p) => p.symbol).join(' · ')}
                    </div>
                  </div>

                  <div
                    ref={riskRef}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedNode('risk')}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('risk')}
                    className={nodeCardClass('risk', 'ring-amber-600/45 border-amber-600')}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-semibold text-amber-900">⑤ 风险管理</span>
                      <span className="text-[11px] font-mono tabular-nums text-amber-800">
                        R:R ≥ {data.risk.min_risk_reward}
                      </span>
                    </div>
                    <div className="text-[11.5px] font-mono tabular-nums text-stone-700 truncate">
                      单仓≤{data.risk.max_position_pct}% · 单笔≤{data.risk.max_single_loss_pct}% · 熔断-{data.risk.daily_max_loss_usdt}U
                    </div>
                  </div>
                </div>

                {/* Row 2: ① Signal Audit & ② Execution */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-x-16">
                  <div
                    ref={auditRef}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedNode('audit')}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('audit')}
                    className={nodeCardClass('audit', 'ring-amber-600/45 border-amber-600')}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-semibold text-stone-900">① 策略信号 · 开单审核</span>
                      <span className="text-[11px] font-mono tabular-nums text-stone-600">
                        {approvedCount} 放行 / {rejectedCount} 拦截
                      </span>
                    </div>
                    <div className="text-[11.5px] text-amber-900 font-medium truncate">
                      {data.llm.model_name} · {data.llm.enable_order_audit ? 'LLM 审核开启' : '规则审核'}
                    </div>
                  </div>

                  <div
                    ref={execRef}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedNode('execution')}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('execution')}
                    className={nodeCardClass('execution', 'ring-emerald-700/40 border-emerald-700')}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-semibold text-emerald-900">② 执行层</span>
                      <span className="text-[11px] font-mono tabular-nums text-emerald-700">
                        {openOrders.length} 笔持仓
                      </span>
                    </div>
                    <div className="text-[11.5px] font-medium text-stone-700 truncate">
                      {data.settings.global_mode === 'dry_run' ? 'Dry-Run 模拟演练' : 'Live 实盘多所路由'}
                    </div>
                  </div>
                </div>

                {/* Row 3: ④ Post-Trade Review (right-aligned under ②, clean open lane on left for ④ -> ⑥ loop) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-x-16 items-center">
                  <div className="hidden md:block" />
                  <div
                    ref={reviewRef}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedNode('review')}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('review')}
                    className={nodeCardClass('review', 'ring-amber-600/45 border-amber-600')}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-semibold text-stone-900">④ 止损复盘</span>
                      <span className="text-[11px] font-mono tabular-nums text-amber-800">
                        {pendingReviews.length} 条待迭代
                      </span>
                    </div>
                    <div className="text-[11.5px] text-stone-600 truncate">
                      LLM 结合修改意见直接改写 ⑥ 策略
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Exchanges Vault */}
            <div ref={exchangesRef} className="flex flex-col">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setSelectedNode('exchanges')}
                onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('exchanges')}
                className={`amber-sheen-card amber-sheen-hover flex-1 rounded-xl px-3.5 py-2.5 cursor-pointer transition-all border relative z-20 bg-[#1C1917] text-stone-100 flex flex-col justify-between ${
                  selectedNode === 'exchanges'
                    ? 'amber-sheen-active ring-2 ring-amber-400 border-amber-400'
                    : 'border-stone-800 hover:border-amber-600/60'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-amber-300">交易所</span>
                    <span className="text-[11px] font-mono tabular-nums text-stone-300">
                      WS {wsConnectedCount}/{enabledExchanges.length}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {data.exchanges.slice(0, 3).map((ex) => (
                      <div
                        key={ex.id}
                        className="rounded-lg bg-stone-900/90 border border-stone-800 px-2.5 py-1.5 flex items-center justify-between gap-1.5"
                      >
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-medium text-stone-100 truncate">
                            {ex.name}
                          </div>
                          <div className="text-[10.5px] text-stone-400">
                            {ex.mode === 'dry_run' ? 'Dry-Run' : 'Live'}
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-mono tabular-nums shrink-0 ${
                            ex.ws_status === 'WS_CONNECTED'
                              ? 'text-emerald-400'
                              : ex.ws_status === 'RECONNECTING'
                              ? 'text-amber-400'
                              : 'text-stone-400'
                          }`}
                        >
                          {ex.ws_status === 'WS_CONNECTED'
                            ? `${ex.ws_latency_ms}ms`
                            : ex.ws_status === 'RECONNECTING'
                            ? '重连中'
                            : '停用'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="mt-2.5 pt-2 border-t border-stone-800 text-[11px] text-stone-300">
                  代理：{data.settings.proxy_enabled ? '已启用 Proxy' : '直连模式'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Focused Inspector + Live Event Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 rounded-2xl amber-card-elevated p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4 mb-3">
              <h3 className="text-sm font-semibold text-stone-900">
                节点焦点：{NODE_TITLES[selectedNode]}
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (selectedNode === 'strategy') onNavigateTab('strategies');
                  else if (selectedNode === 'exchanges') onNavigateTab('config', 'exchanges');
                  else if (selectedNode === 'pairs' || selectedNode === 'risk') onNavigateTab('config', 'pairs_risk');
                  else if (selectedNode === 'audit') onNavigateTab('config', 'llm');
                  else onNavigateTab('monitor');
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 hover:text-amber-950 whitespace-nowrap cursor-pointer"
              >
                前往配置 / 详情
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {selectedNode === 'strategy' && (
              <div className="space-y-2 text-xs text-stone-600">
                <p>当前共有 {data.strategies.length} 个策略，支持单策略绑定多交易所，并可由 ④ 复盘直接升级规则与参数。</p>
                <div className="divide-y divide-amber-900/10">
                  {data.strategies.map((s) => (
                    <div key={s.id} className="py-2 flex items-center justify-between gap-3">
                      <span className="font-medium text-stone-900">{s.name} (v{s.version})</span>
                      <span className="font-mono tabular-nums text-stone-600">
                        胜 {s.win_count} / 负 {s.loss_count} · 绑定 {s.exchange_ids.length} 所
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedNode === 'pairs' && (
              <div className="space-y-2 text-xs text-stone-600">
                <p>策略组仅允许在下方已启用的白名单交易对内产出信号：</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                  {data.pairs.map((p) => (
                    <div key={p.id} className="rounded-lg bg-[#FAF8F4] border border-amber-900/12 px-3 py-2">
                      <div className="font-medium text-stone-900">{p.symbol}</div>
                      <div className="font-mono tabular-nums text-stone-700 mt-0.5">
                        ${(data.prices[p.symbol] ?? p.reference_price).toLocaleString()}
                      </div>
                      <div className="text-[11.5px] text-stone-600">{p.market_type}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedNode === 'risk' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-lg bg-[#FAF8F4] border border-amber-900/12 p-3">
                  <div className="text-stone-600 mb-1">
                    <TermHint termKey="max_position_pct" label="单仓上限" />
                  </div>
                  <div className="text-base font-mono tabular-nums font-semibold text-stone-900">
                    {data.risk.max_position_pct}%
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F4] border border-amber-900/12 p-3">
                  <div className="text-stone-600 mb-1">
                    <TermHint termKey="max_single_loss_pct" label="单笔最大亏损" />
                  </div>
                  <div className="text-base font-mono tabular-nums font-semibold text-stone-900">
                    {data.risk.max_single_loss_pct}%
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F4] border border-amber-900/12 p-3">
                  <div className="text-stone-600 mb-1">
                    <TermHint termKey="daily_max_loss" label="日亏损熔断" />
                  </div>
                  <div className="text-base font-mono tabular-nums font-semibold text-red-700">
                    -{data.risk.daily_max_loss_usdt} USDT
                  </div>
                </div>
              </div>
            )}

            {selectedNode === 'audit' && (
              <div className="space-y-2 text-xs">
                <p className="text-stone-600">最近开单审核记录（结合 ⑤ 风控与 LLM 盈亏比诊断）：</p>
                {data.signals.slice(0, 3).map((sig) => (
                  <div key={sig.id} className="rounded-lg bg-[#FAF8F4] border border-amber-900/12 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-stone-900 tabular-nums">
                        {sig.symbol} · {sig.side} · R:R {sig.risk_reward_ratio}
                      </span>
                      <span
                        className={`font-medium ${
                          sig.audit_status === 'APPROVED' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {sig.audit_status === 'APPROVED' ? '审核放行' : '风控拦截'}
                      </span>
                    </div>
                    <p className="text-stone-600 mt-1 leading-relaxed">{sig.audit_reason}</p>
                  </div>
                ))}
              </div>
            )}

            {selectedNode === 'execution' && (
              <div className="space-y-2 text-xs">
                <p className="text-stone-600">当前活跃持仓与执行模式：</p>
                {openOrders.length === 0 ? (
                  <p className="text-stone-600 py-3">暂无活跃持仓，可点击上方「触发一轮闭环」生成演练订单。</p>
                ) : (
                  openOrders.slice(0, 3).map((o) => (
                    <div key={o.id} className="rounded-lg bg-[#FAF8F4] border border-amber-900/12 px-3 py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-medium text-stone-900">
                          {o.symbol} {o.side} @ {o.exchange_name}
                        </span>
                        <div className="text-[11.5px] text-stone-600 font-mono tabular-nums">
                          {o.mode === 'dry_run' ? 'Dry-Run' : 'Live'} · 入场 {o.entry_price} · 止损 {o.stop_loss_price}
                        </div>
                      </div>
                      <span
                        className={`font-mono tabular-nums font-medium ${
                          o.unrealized_pnl >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {o.unrealized_pnl >= 0 ? '+' : ''}
                        {o.unrealized_pnl.toFixed(2)} U
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}

            {selectedNode === 'review' && (
              <div className="space-y-2 text-xs">
                <p className="text-stone-600">④ 止损复盘归因队列（可前往「交易与止损复盘」输入修改意见让 LLM 直接迭代策略）：</p>
                {data.reviews.slice(0, 2).map((rev) => (
                  <div key={rev.id} className="rounded-lg bg-[#FAF8F4] border border-amber-900/12 px-3 py-2">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-stone-900">
                        {rev.strategy_name} · {rev.symbol}
                      </span>
                      <span className="text-violet-800 font-medium">
                        {rev.status === 'PENDING' ? '待确认迭代' : rev.status === 'APPLIED' ? '已采纳应用' : '已忽略'}
                      </span>
                    </div>
                    <p className="text-stone-600 mt-1">{rev.llm_analysis}</p>
                  </div>
                ))}
              </div>
            )}

            {selectedNode === 'exchanges' && (
              <div className="space-y-2 text-xs">
                <p className="text-stone-600">WebSocket 长连接保活与通道状态：</p>
                <div className="divide-y divide-amber-900/10">
                  {data.exchanges.map((ex) => (
                    <div key={ex.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-medium text-stone-900">{ex.name}</span>
                        <span className="text-stone-600 ml-2">
                          {ex.preset_code.toUpperCase()} · 重连 {ex.ws_reconnect_count} 次
                        </span>
                      </div>
                      <span
                        className={`font-mono tabular-nums ${
                          ex.ws_status === 'WS_CONNECTED' ? 'text-emerald-700' : 'text-amber-800'
                        }`}
                      >
                        {ex.ws_status} {ex.ws_latency_ms > 0 ? `(${ex.ws_latency_ms}ms)` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Real-time Closed-Loop Activity Log */}
        <div className="lg:col-span-5 rounded-2xl amber-card-elevated p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-stone-900">闭环实时流转轨迹</h3>
            <span className="text-xs text-stone-600">Python 异步事件流</span>
          </div>
          <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
            {recentEvents.slice(0, 8).map((evt) => (
              <div key={evt.id} className="flex items-start justify-between gap-3 pb-2.5 border-b border-amber-900/8 last:border-0">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-stone-900">{evt.title}</div>
                  <div className="text-[11.5px] text-stone-600 mt-0.5 leading-snug">{evt.detail}</div>
                </div>
                <span className="text-[11.5px] font-mono tabular-nums text-stone-500 shrink-0">
                  {evt.created_at.slice(11, 19)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

const NODE_TITLES: Record<TopologyNodeKey, string> = {
  strategy: '⑥ 策略组（信号产生与迭代）',
  pairs: '③ 交易对清单（市场范围约束）',
  risk: '⑤ 风险管理（仓位与亏损熔断）',
  audit: '① 策略信号 · 开单审核（LLM + R:R）',
  execution: '② 执行层（Dry-Run / Live 扇出）',
  review: '④ 止损复盘（归因与反馈闭环）',
  exchanges: '交易所网关（WS 长连接与凭证）',
};
