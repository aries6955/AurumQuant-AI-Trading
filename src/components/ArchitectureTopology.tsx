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
  sx: number;
  sy: number;
  ex: number;
  ey: number;
  totalLen: number;
  label: string;
  labelX: number;
  labelY: number;
  labelAlign: 'center' | 'right';
  bidirectional?: boolean;
  delay: string;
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

    // Smooth rounded trace inside the 56px gutter so label floats cleanly without touching cards or track
    const riskAuditLaneY = rk.bottom + 36;
    const cornerR = 11;

    const rawConnectors = [
      // 1. ③ Pairs -> ⑥ Strategy Group
      {
        id: 'pairs_to_strategy',
        d: `M ${p.left - 3} ${p.cy} L ${s.right + 7} ${p.cy}`,
        sx: p.left - 3,
        sy: p.cy,
        ex: s.right + 7,
        ey: p.cy,
        label: '交易对清单',
        labelX: s.right + 48,
        labelY: p.cy - 17,
        labelAlign: 'center' as const,
        delay: '-0.3s',
      },
      // 2. ⑤ Risk -> ① Audit (smooth rounded-corner trace)
      {
        id: 'risk_to_audit',
        d: `M ${rk.cx} ${rk.bottom + 3} L ${rk.cx} ${riskAuditLaneY - cornerR} Q ${rk.cx} ${riskAuditLaneY} ${rk.cx - cornerR} ${riskAuditLaneY} L ${au.cx + cornerR} ${riskAuditLaneY} Q ${au.cx} ${riskAuditLaneY} ${au.cx} ${riskAuditLaneY + cornerR} L ${au.cx} ${au.top - 7}`,
        sx: rk.cx,
        sy: rk.bottom + 3,
        ex: au.cx,
        ey: au.top - 7,
        label: '仓位 · 单笔 · 日熔断',
        labelX: (rk.cx + au.cx) / 2,
        labelY: riskAuditLaneY - 17,
        labelAlign: 'center' as const,
        delay: '-0.8s',
      },
      // 3. ⑥ Strategy Group -> ① Audit
      {
        id: 'strategy_to_audit',
        d: `M ${s.right + 3} ${au.cy} L ${au.left - 7} ${au.cy}`,
        sx: s.right + 3,
        sy: au.cy,
        ex: au.left - 7,
        ey: au.cy,
        label: '交易信号',
        labelX: s.right + 48,
        labelY: au.cy - 17,
        labelAlign: 'center' as const,
        delay: '0s',
      },
      // 4. ① Audit -> ② Execution
      {
        id: 'audit_to_exec',
        d: `M ${au.right + 3} ${au.cy} L ${ex.left - 7} ${ex.cy}`,
        sx: au.right + 3,
        sy: au.cy,
        ex: ex.left - 7,
        ey: ex.cy,
        label: '可执行信号',
        labelX: (au.right + ex.left) / 2,
        labelY: (au.cy + ex.cy) / 2 - 17,
        labelAlign: 'center' as const,
        delay: '-0.5s',
      },
      // 5. ② Execution <-> Exchanges
      {
        id: 'exec_to_exchange',
        d: `M ${ex.right + 7} ${ex.cy} L ${exh.left - 7} ${ex.cy}`,
        sx: ex.right + 7,
        sy: ex.cy,
        ex: exh.left - 7,
        ey: ex.cy,
        label: 'WS / API',
        labelX: exh.left - 48,
        labelY: ex.cy - 17,
        labelAlign: 'center' as const,
        bidirectional: true,
        delay: '-1.0s',
      },
      // 6. ② Execution -> ④ Review (vertical)
      {
        id: 'exec_to_review',
        d: `M ${ex.cx} ${ex.bottom + 3} L ${rv.cx} ${rv.top - 7}`,
        sx: ex.cx,
        sy: ex.bottom + 3,
        ex: rv.cx,
        ey: rv.top - 7,
        label: '止损单',
        labelX: ex.cx + 12,
        labelY: (ex.bottom + rv.top) / 2,
        labelAlign: 'right' as const,
        delay: '-1.4s',
      },
      // 7. ④ Review -> ⑥ Strategy Group (return loop)
      {
        id: 'review_to_strategy',
        d: `M ${rv.left - 3} ${rv.cy} L ${s.right + 7} ${rv.cy}`,
        sx: rv.left - 3,
        sy: rv.cy,
        ex: s.right + 7,
        ey: rv.cy,
        label: '复盘反馈（迭代策略）',
        labelX: (rv.left + s.right) / 2,
        labelY: rv.cy - 17,
        labelAlign: 'center' as const,
        delay: '-1.8s',
      },
    ];

    const helperPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const connectors: ComputedConnector[] = rawConnectors.map((c) => {
      helperPath.setAttribute('d', c.d);
      const totalLen = Math.max(24, helperPath.getTotalLength() || Math.hypot(c.ex - c.sx, c.ey - c.sy));
      return { ...c, totalLen };
    });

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

  const nodeCardClass = (
    key: TopologyNodeKey,
    baseTone: string,
    selectedRing: string,
  ) => {
    const isSel = selectedNode === key;
    return `amber-sheen-card amber-sheen-hover text-left rounded-xl px-3.5 py-2.5 transition-all duration-200 cursor-pointer border-[1.5px] relative z-20 ${baseTone} ${
      isSel
        ? `amber-sheen-active ring-2 ${selectedRing} shadow-sm`
        : 'hover:brightness-[0.98] shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]'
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
            <span className="inline-flex items-center gap-2">
              <svg aria-hidden="true" width="28" height="10" viewBox="0 0 28 10" className="shrink-0">
                <line x1="2" y1="5" x2="22" y2="5" stroke="#B45309" strokeOpacity="0.42" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="7" y1="5" x2="18" y2="5" stroke="#D97706" strokeWidth="2.5" strokeLinecap="round" />
                <line x1="13" y1="5" x2="18" y2="5" stroke="#FBBF24" strokeWidth="1.4" strokeLinecap="round" />
                <path d="M 20 2 L 26.5 5 L 20 8 L 21.8 5 Z" fill="#92400E" />
              </svg>
              精密金轨脉冲流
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
          {/* Precision Architectural Brass Track + Constant-Velocity Optical Pulse SVG Layer */}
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
                  <marker
                    id="arrow-amber-crisp"
                    viewBox="0 0 10 10"
                    refX="7.5"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 1.2 1.6 L 8.5 5 L 1.2 8.4 L 3.1 5 Z" fill="#92400E" />
                  </marker>
                  <marker
                    id="arrow-amber-hot"
                    viewBox="0 0 10 10"
                    refX="7.5"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                  >
                    <path d="M 1.2 1.6 L 8.5 5 L 1.2 8.4 L 3.1 5 Z" fill="#D97706" />
                  </marker>
                </defs>

                {geom.connectors.map((c) => {
                  const isHot = activePulseEdge === c.id;
                  const headLen = Math.min(34, Math.max(18, Math.round(c.totalLen * 0.36)));
                  const mainLen = Math.max(12, Math.round(headLen * 0.72));
                  const coreLen = Math.max(6, Math.round(headLen * 0.38));
                  const tipLen = 4;

                  // Keep physical speed identical across short and long paths (~145 px/s, hot ~220 px/s)
                  const cycleLen = Math.max(c.totalLen + headLen + 28, 220);
                  const speed = isHot ? 220 : 145;
                  const dur = `${(cycleLen / speed).toFixed(2)}s`;
                  const travelDist = c.totalLen + headLen;

                  const layers = [
                    { len: headLen, stroke: '#F59E0B', width: isHot ? 5.5 : 4.4, opacity: isHot ? 0.3 : 0.2 },
                    { len: mainLen, stroke: '#D97706', width: isHot ? 2.8 : 2.3, opacity: isHot ? 0.96 : 0.88 },
                    { len: coreLen, stroke: '#FBBF24', width: isHot ? 1.8 : 1.5, opacity: 1 },
                    { len: tipLen, stroke: '#FFFBEB', width: 1.3, opacity: 0.96 },
                  ];

                  return (
                    <g key={c.id}>
                      {/* Recessed Subtle Champagne Channel */}
                      <path
                        d={c.d}
                        fill="none"
                        stroke="#D97706"
                        strokeOpacity={isHot ? 0.18 : 0.1}
                        strokeWidth={isHot ? 6 : 4.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />

                      {/* Crisp Solid Bronze-Amber Guide Rail */}
                      <path
                        d={c.d}
                        fill="none"
                        stroke={isHot ? '#D97706' : '#B45309'}
                        strokeOpacity={isHot ? 0.72 : 0.42}
                        strokeWidth={isHot ? 1.8 : 1.45}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        markerEnd={isHot ? 'url(#arrow-amber-hot)' : 'url(#arrow-amber-crisp)'}
                        markerStart={
                          c.bidirectional
                            ? isHot
                              ? 'url(#arrow-amber-hot)'
                              : 'url(#arrow-amber-crisp)'
                            : undefined
                        }
                      />

                      {/* Path-Following 4-Tier Tapered Optical Energy Pulse */}
                      <g className="topology-pulse-layer">
                        {layers.map((layer, idx) => (
                          <path
                            key={idx}
                            d={c.d}
                            fill="none"
                            stroke={layer.stroke}
                            strokeOpacity={layer.opacity}
                            strokeWidth={layer.width}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeDasharray={`${layer.len} ${cycleLen - layer.len}`}
                          >
                            <animate
                              attributeName="stroke-dashoffset"
                              from={layer.len}
                              to={layer.len - travelDist}
                              dur={dur}
                              begin={c.delay}
                              repeatCount="indefinite"
                            />
                          </path>
                        ))}
                      </g>

                      {/* Precision Brass Exit Terminal Pin (layered above pulse entry) */}
                      {!c.bidirectional && (
                        <circle
                          cx={c.sx}
                          cy={c.sy}
                          r={2.5}
                          fill="#FFFDF9"
                          stroke={isHot ? '#D97706' : '#B45309'}
                          strokeWidth={1.5}
                        />
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* Offset Gutter Labels (strictly positioned above/beside tracks, never covering flow) */}
              {geom.connectors.map((c) => {
                const isHot = activePulseEdge === c.id;

                return (
                  <div
                    key={`lbl-${c.id}`}
                    style={{
                      left: `${c.labelX}px`,
                      top: `${c.labelY}px`,
                      transform:
                        c.labelAlign === 'right' ? 'translate(0, -50%)' : 'translate(-50%, -50%)',
                    }}
                    className={`hidden lg:block absolute z-30 pointer-events-none px-1.5 py-0.5 rounded bg-[#FAF8F4]/95 border border-amber-700/20 text-amber-950 text-[11px] font-medium whitespace-nowrap transition-transform ${
                      isHot ? 'scale-105 ring-2 ring-amber-500/40' : ''
                    }`}
                  >
                    {c.label}
                  </div>
                );
              })}
            </>
          )}

          {/* Compact 3-Zone Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-[206px_minmax(0,1fr)_196px] gap-4 lg:gap-x-24 items-stretch">
            {/* Left Column: ⑥ Strategy Group */}
            <div ref={strategyRef} className="flex flex-col">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setSelectedNode('strategy')}
                onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('strategy')}
                className={`${nodeCardClass(
                  'strategy',
                  'border-teal-700/55 bg-gradient-to-b from-[#E7F6F4] to-[#D9EFEA]',
                  'ring-teal-700/45 border-teal-700',
                )} flex-1 flex flex-col justify-between`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-teal-900">⑥ 策略组</span>
                    <span className="text-[11px] tabular-nums text-teal-800">
                      {activeStrategies.length}/{data.strategies.length} 启用
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {data.strategies.slice(0, 3).map((strat) => (
                      <div
                        key={strat.id}
                        className="rounded-lg border border-teal-700/15 bg-white/85 px-2.5 py-1.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-medium text-stone-900 truncate">
                            {strat.name}
                          </div>
                          <div className="text-[10.5px] text-stone-500 truncate tabular-nums">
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
                <div className="mt-2.5 pt-2 border-t border-teal-700/15 text-[11px] font-medium text-violet-800">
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

              <div className="flex flex-col gap-14">
                {/* Row 1: ③ Pairs (Cool Slate) & ⑤ Risk (Warm Amber Gold) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-x-16">
                  <div
                    ref={pairsRef}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedNode('pairs')}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('pairs')}
                    className={nodeCardClass(
                      'pairs',
                      'border-slate-500/65 bg-[#EAEFF5]',
                      'ring-slate-700/45 border-slate-700',
                    )}
                  >
                    <div className="-mx-3.5 -mt-2.5 px-3.5 py-1.5 mb-2 bg-slate-600/10 border-b border-slate-500/20 flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-900">③ 交易对</span>
                      <span className="text-[11px] tabular-nums text-slate-700">
                        {activePairs.length} 个白名单
                      </span>
                    </div>
                    <div className="text-[11.5px] font-mono tabular-nums text-slate-800 truncate">
                      {activePairs.map((p) => p.symbol).join(' · ')}
                    </div>
                  </div>

                  <div
                    ref={riskRef}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedNode('risk')}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('risk')}
                    className={nodeCardClass(
                      'risk',
                      'border-amber-600/70 bg-[#FDEFD0]',
                      'ring-amber-600/50 border-amber-700',
                    )}
                  >
                    <div className="-mx-3.5 -mt-2.5 px-3.5 py-1.5 mb-2 bg-amber-600/14 border-b border-amber-600/22 flex items-center justify-between">
                      <span className="text-xs font-semibold text-amber-950">⑤ 风险管理</span>
                      <span className="text-[11px] font-mono tabular-nums text-amber-900">
                        R:R ≥ {data.risk.min_risk_reward}
                      </span>
                    </div>
                    <div className="text-[11.5px] tabular-nums text-stone-800 truncate">
                      单仓 ≤ {data.risk.max_position_pct}% · 单笔 ≤ {data.risk.max_single_loss_pct}% · 熔断 -{data.risk.daily_max_loss_usdt}U
                    </div>
                  </div>
                </div>

                {/* Row 2: ① Signal Audit (Cerulean Blue) & ② Execution (Emerald Green) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-x-16">
                  <div
                    ref={auditRef}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedNode('audit')}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('audit')}
                    className={nodeCardClass(
                      'audit',
                      'border-blue-600/65 bg-[#DCEEFF]',
                      'ring-blue-600/50 border-blue-700',
                    )}
                  >
                    <div className="-mx-3.5 -mt-2.5 px-3.5 py-1.5 mb-2 bg-blue-600/12 border-b border-blue-600/20 flex items-center justify-between">
                      <span className="text-xs font-semibold text-blue-950">① 策略信号 · 开单审核</span>
                      <span className="text-[11px] tabular-nums text-blue-800">
                        {approvedCount} 放行 / {rejectedCount} 拦截
                      </span>
                    </div>
                    <div className="text-[11.5px] text-blue-950 font-medium truncate">
                      {data.llm.model_name} · {data.llm.enable_order_audit ? 'LLM 审核开启' : '规则审核'}
                    </div>
                  </div>

                  <div
                    ref={execRef}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedNode('execution')}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('execution')}
                    className={nodeCardClass(
                      'execution',
                      'border-emerald-600/65 bg-[#D7F4E4]',
                      'ring-emerald-600/50 border-emerald-700',
                    )}
                  >
                    <div className="-mx-3.5 -mt-2.5 px-3.5 py-1.5 mb-2 bg-emerald-600/12 border-b border-emerald-600/20 flex items-center justify-between">
                      <span className="text-xs font-semibold text-emerald-950">② 执行层</span>
                      <span className="text-[11px] tabular-nums text-emerald-800">
                        {openOrders.length} 笔持仓
                      </span>
                    </div>
                    <div className="text-[11.5px] font-medium text-emerald-950 truncate">
                      {data.settings.global_mode === 'dry_run' ? 'Dry-Run 模拟演练' : 'Live 实盘多所路由'}
                    </div>
                  </div>
                </div>

                {/* Row 3: ④ Post-Trade Review (Violet Plum) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-x-16 items-center">
                  <div className="hidden md:block" />
                  <div
                    ref={reviewRef}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedNode('review')}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedNode('review')}
                    className={nodeCardClass(
                      'review',
                      'border-violet-600/65 bg-[#EDE6FE]',
                      'ring-violet-700/50 border-violet-700',
                    )}
                  >
                    <div className="-mx-3.5 -mt-2.5 px-3.5 py-1.5 mb-2 bg-violet-600/12 border-b border-violet-600/20 flex items-center justify-between">
                      <span className="text-xs font-semibold text-violet-950">④ 止损复盘</span>
                      <span className="text-[11px] tabular-nums text-violet-800">
                        {pendingReviews.length} 条待迭代
                      </span>
                    </div>
                    <div className="text-[11.5px] text-violet-950 truncate">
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
                          className={`text-[11px] tabular-nums shrink-0 ${
                            ex.ws_status === 'WS_CONNECTED'
                              ? 'text-emerald-400 font-mono'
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
                      <span className="tabular-nums text-stone-600">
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
                        <div className="text-[11.5px] text-stone-600 tabular-nums">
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
