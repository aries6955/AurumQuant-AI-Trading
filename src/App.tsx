import {
  Activity,
  GitBranch,
  Layers,
  Pause,
  Play,
  Settings,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ArchitectureTopology } from './components/ArchitectureTopology';
import { ConfigWorkbench, type ConfigSubTab } from './components/ConfigWorkbench';
import { MonitorView, type IterationProposal } from './components/MonitorView';
import { StrategiesView } from './components/StrategiesView';
import { TermHint } from './components/TermHint';
import type { PipelineEvent, SnapshotData, Strategy } from './types';

type MainTab = 'topology' | 'monitor' | 'strategies' | 'config';

async function apiJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const data = await res.json();
  if (res.status === 401) {
    window.location.assign('/gate');
    throw new Error('需要先输入访问密码');
  }
  if (!res.ok) {
    throw new Error(data?.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<MainTab>('topology');
  const [configSubTab, setConfigSubTab] = useState<ConfigSubTab>('exchanges');
  const [data, setData] = useState<SnapshotData | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [sseConnected, setSseConnected] = useState(false);
  const [activePulseEdge, setActivePulseEdge] = useState<string | null>(null);
  const [triggerLoading, setTriggerLoading] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  const showToast = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ text, tone });
    setTimeout(() => {
      setToast((cur) => (cur?.text === text ? null : cur));
    }, 3400);
  }, []);

  const fetchSnapshot = useCallback(async () => {
    try {
      const snap = await apiJson<SnapshotData>('/api/snapshot');
      setData(snap);
      setErrorMsg('');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : '无法连接 Python 后端');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSnapshot();
  }, [fetchSnapshot]);

  // Real-time SSE subscription to Python asyncio engine
  useEffect(() => {
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      es = new EventSource('/api/stream');
      es.onopen = () => setSseConnected(true);
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'prices_batch' && msg.data?.prices) {
            setData((prev) =>
              prev ? { ...prev, prices: { ...prev.prices, ...msg.data.prices } } : prev,
            );
          } else if (msg.type === 'price_tick' && msg.data?.symbol) {
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    prices: { ...prev.prices, [msg.data.symbol]: msg.data.price },
                  }
                : prev,
            );
          } else if (msg.type === 'ws_status' && msg.data?.exchange_id) {
            setData((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                exchanges: prev.exchanges.map((ex) =>
                  ex.id === msg.data.exchange_id ? { ...ex, ...msg.data } : ex,
                ),
              };
            });
          } else if (msg.type === 'flow_pulse') {
            if (msg.data?.edge) {
              setActivePulseEdge(msg.data.edge);
              setTimeout(() => setActivePulseEdge(null), 1800);
            }
            if (msg.data?.event) {
              const newEvt = msg.data.event as PipelineEvent;
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      events: [newEvt, ...prev.events.filter((e) => e.id !== newEvt.id)].slice(0, 25),
                    }
                  : prev,
              );
            }
          } else if (msg.type === 'state_changed') {
            fetchSnapshot();
          }
        } catch {
          // ignore malformed keepalive
        }
      };
      es.onerror = () => {
        setSseConnected(false);
        es?.close();
        // 会话过期时 SSE 会一直重连,探测一次门禁状态,确认了就跳登录页
        fetch('/api/gate')
          .then((r) => {
            if (r.status === 401) window.location.assign('/gate');
          })
          .catch(() => undefined);
        retryTimer = setTimeout(connect, 3000);
      };
    };

    connect();
    return () => {
      es?.close();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [fetchSnapshot]);

  // ---------- Action Handlers ----------
  const handleToggleEngine = async (patch: Record<string, unknown>) => {
    try {
      await apiJson('/api/engine/toggle', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      await fetchSnapshot();
      showToast('运行态设置已更新');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : '操作失败', 'err');
    }
  };

  const handleTriggerCycle = async () => {
    setTriggerLoading(true);
    try {
      const res = await apiJson<{ ok: boolean; message?: string; signal?: { symbol: string; audit_status: string } }>(
        '/api/engine/trigger',
        { method: 'POST', body: JSON.stringify({}) },
      );
      await fetchSnapshot();
      if (!res.ok) {
        showToast(res.message || '周期未生成信号', 'err');
      } else if (res.signal) {
        showToast(
          `${res.signal.symbol} 信号已由 LLM 审核：${
            res.signal.audit_status === 'APPROVED' ? '放行并执行' : '已拦截'
          }`,
        );
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : '触发失败', 'err');
    } finally {
      setTriggerLoading(false);
    }
  };

  const handleNavigate = (tab: 'monitor' | 'strategies' | 'config', subTab?: string) => {
    setActiveTab(tab);
    if (tab === 'config' && subTab) {
      setConfigSubTab(subTab as ConfigSubTab);
    }
  };

  const navItems: Array<{ id: MainTab; label: string; icon: typeof GitBranch }> = [
    { id: 'topology', label: '全景流光拓扑', icon: GitBranch },
    { id: 'monitor', label: '交易与止损复盘', icon: Activity },
    { id: 'strategies', label: '⑥ 策略组管理', icon: Layers },
    { id: 'config', label: '连接与系统配置', icon: Settings },
  ];

  const pageTitleMap: Record<MainTab, string> = {
    topology: '全景架构拓扑',
    monitor: '实时交易监控与复盘',
    strategies: '⑥ 策略组管理',
    config: '交易所 · LLM · Proxy 配置',
  };

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-stone-900 flex flex-col lg:flex-row">
      {/* Left Workspace Sidebar (240px desktop) */}
      <aside className="w-full lg:w-60 lg:min-h-screen shrink-0 bg-[#F6F1E7] border-b lg:border-b-0 lg:border-r border-amber-900/15 px-4 py-4 lg:py-6 flex flex-col justify-between">
        <div className="space-y-6">
          <div className="px-2">
            <div className="font-display text-lg font-bold tracking-tight text-stone-900 whitespace-nowrap">
              AurumQuant
            </div>
            <div className="text-[11.5px] text-amber-800 mt-0.5 font-medium">
              AI Trading 闭环控制台
            </div>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#FFFDF9] text-amber-900 font-semibold border border-amber-900/15 shadow-xs'
                      : 'text-stone-700 hover:text-stone-950 hover:bg-[#EFE7DA]/70'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${active ? 'text-amber-700' : 'text-stone-500'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Python Engine & WS Summary (Minimal, real live state only) */}
        {data && (
          <div className="hidden lg:block rounded-xl bg-[#FFFDF9]/85 border border-amber-900/12 p-3.5 space-y-2 text-[11.5px]">
            <div className="flex items-center justify-between text-stone-800 font-medium">
              <span>Python 异步引擎</span>
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                {sseConnected && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                )}
                {sseConnected ? 'SSE 实时流' : '重连中'}
              </span>
            </div>
            <div className="text-stone-600 flex items-center justify-between">
              <TermHint termKey="ws_connection" label="WS 通道" />
              <span className="tabular-nums text-stone-900">
                <span className="font-mono">
                  {data.exchanges.filter((e) => e.ws_status === 'WS_CONNECTED').length}/
                  {data.exchanges.filter((e) => e.is_enabled).length}
                </span>{' '}
                在线
              </span>
            </div>
            <div className="text-stone-600 flex items-center justify-between">
              <TermHint termKey="http_proxy" label="网络代理" />
              <span className="text-stone-900">
                {data.settings.proxy_enabled ? '已开启 Proxy' : '直连'}
              </span>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="h-16 px-5 lg:px-8 bg-[#FFFDF9]/92 backdrop-blur-sm border-b border-amber-900/12 flex items-center justify-between gap-6 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-sm sm:text-base font-semibold text-stone-900 truncate">
              {pageTitleMap[activeTab]}
            </h1>
            {data && (
              <div className="hidden sm:flex items-center gap-1 p-0.5 rounded-lg bg-[#F2EBE0] border border-amber-900/10">
                <button
                  type="button"
                  onClick={() => handleToggleEngine({ global_mode: 'dry_run' })}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    data.settings.global_mode === 'dry_run'
                      ? 'bg-[#FFFDF9] text-amber-900 shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Dry-Run 模拟
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleEngine({ global_mode: 'live' })}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    data.settings.global_mode === 'live'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Live 实盘
                </button>
              </div>
            )}
          </div>

          {data && (
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  handleToggleEngine({ engine_running: !data.settings.engine_running })
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  data.settings.engine_running
                    ? 'border-amber-900/15 bg-white text-stone-800 hover:bg-[#FAF8F4]'
                    : 'border-amber-600 bg-amber-50 text-amber-900'
                }`}
              >
                {data.settings.engine_running ? (
                  <>
                    <Pause className="w-3.5 h-3.5 text-amber-700" /> 暂停调度
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 text-emerald-700" /> 启动调度
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleTriggerCycle}
                disabled={triggerLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {triggerLoading ? '执行中...' : '运行 1 轮'}
              </button>
            </div>
          )}
        </header>

        {/* Viewport Body */}
        <main className="flex-1 p-5 lg:p-8 max-w-[1360px] w-full mx-auto space-y-6">
          {loading ? (
            <div className="space-y-4">
              <div className="h-80 rounded-2xl bg-white/70 border border-amber-900/10 animate-pulse" />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="h-44 rounded-2xl bg-white/70 border border-amber-900/10 animate-pulse" />
                <div className="h-44 rounded-2xl bg-white/70 border border-amber-900/10 animate-pulse" />
              </div>
            </div>
          ) : errorMsg || !data ? (
            <div className="rounded-2xl bg-white border border-red-200 p-8 text-center space-y-3">
              <p className="text-sm text-red-700">{errorMsg || '初始化数据加载失败'}</p>
              <button
                type="button"
                onClick={fetchSnapshot}
                className="px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 cursor-pointer"
              >
                重新连接后端
              </button>
            </div>
          ) : (
            <>
              {activeTab === 'topology' && (
                <ArchitectureTopology
                  data={data}
                  activePulseEdge={activePulseEdge}
                  recentEvents={data.events}
                  onNavigateTab={handleNavigate}
                  onTriggerCycle={handleTriggerCycle}
                  triggerLoading={triggerLoading}
                />
              )}

              {activeTab === 'monitor' && (
                <MonitorView
                  data={data}
                  onCloseOrder={async (orderId) => {
                    await apiJson(`/api/orders/${orderId}/close`, { method: 'POST', body: '{}' });
                    await fetchSnapshot();
                    showToast('持仓已手动平仓');
                  }}
                  onSimulateSl={async (orderId) => {
                    await apiJson(`/api/orders/${orderId}/simulate-sl`, { method: 'POST', body: '{}' });
                    await fetchSnapshot();
                    showToast('已模拟触发止损并生成 ④ 复盘报告');
                  }}
                  onPreviewIteration={async (reviewId, userInstruction) => {
                    return apiJson<{ proposal: IterationProposal; strategy: Strategy }>(
                      `/api/reviews/${reviewId}/iterate-preview`,
                      {
                        method: 'POST',
                        body: JSON.stringify({ user_instruction: userInstruction }),
                      },
                    );
                  }}
                  onApplyReview={async (reviewId, payload) => {
                    await apiJson(`/api/reviews/${reviewId}/apply`, {
                      method: 'POST',
                      body: JSON.stringify(payload),
                    });
                    await fetchSnapshot();
                    showToast('策略已按 LLM 方案直接改写并升级版本');
                  }}
                  onDismissReview={async (reviewId) => {
                    await apiJson(`/api/reviews/${reviewId}/dismiss`, { method: 'POST', body: '{}' });
                    await fetchSnapshot();
                    showToast('已忽略该条复盘建议');
                  }}
                  onTriggerCycle={handleTriggerCycle}
                />
              )}

              {activeTab === 'strategies' && (
                <StrategiesView
                  data={data}
                  onSaveStrategy={async (payload, id) => {
                    if (id) {
                      await apiJson(`/api/strategies/${id}`, {
                        method: 'PUT',
                        body: JSON.stringify(payload),
                      });
                      showToast('策略已更新');
                    } else {
                      await apiJson('/api/strategies', {
                        method: 'POST',
                        body: JSON.stringify(payload),
                      });
                      showToast('新策略已创建并启用');
                    }
                    await fetchSnapshot();
                  }}
                  onDeleteStrategy={async (id) => {
                    await apiJson(`/api/strategies/${id}`, { method: 'DELETE' });
                    await fetchSnapshot();
                    showToast('策略已删除');
                  }}
                />
              )}

              {activeTab === 'config' && (
                <ConfigWorkbench
                  data={data}
                  initialSubTab={configSubTab}
                  onSaveExchange={async (payload, id) => {
                    try {
                      if (id) {
                        await apiJson(`/api/exchanges/${id}`, {
                          method: 'PUT',
                          body: JSON.stringify(payload),
                        });
                        showToast('交易所配置已保存并热重连 WS');
                      } else {
                        await apiJson('/api/exchanges', {
                          method: 'POST',
                          body: JSON.stringify(payload),
                        });
                        showToast('新交易所已添加并启动 WS 连接');
                      }
                      await fetchSnapshot();
                    } catch (err: unknown) {
                      showToast(err instanceof Error ? err.message : '保存失败', 'err');
                      throw err;
                    }
                  }}
                  onDeleteExchange={async (id) => {
                    await apiJson(`/api/exchanges/${id}`, { method: 'DELETE' });
                    await fetchSnapshot();
                    showToast('交易所已删除');
                  }}
                  onTestExchange={async (id) => {
                    const res = await apiJson<Record<string, unknown>>(
                      `/api/exchanges/${id}/test`,
                      { method: 'POST', body: '{}' },
                    );
                    await fetchSnapshot();
                    return res;
                  }}
                  onReconnectExchange={async (id) => {
                    await apiJson(`/api/exchanges/${id}/reconnect`, {
                      method: 'POST',
                      body: '{}',
                    });
                    showToast('已向 Python WS 引擎发送重连指令');
                  }}
                  onSaveLlm={async (payload) => {
                    try {
                      await apiJson('/api/llm', {
                        method: 'PUT',
                        body: JSON.stringify(payload),
                      });
                      await fetchSnapshot();
                      showToast('LLM 配置已保存');
                    } catch (err: unknown) {
                      showToast(err instanceof Error ? err.message : '保存 LLM 配置失败', 'err');
                    }
                  }}
                  onTestLlm={async () => {
                    return apiJson<Record<string, unknown>>('/api/llm/test', {
                      method: 'POST',
                      body: '{}',
                    });
                  }}
                  onSaveGateway={async (payload) => {
                    try {
                      await apiJson('/api/settings/gateway', {
                        method: 'PUT',
                        body: JSON.stringify(payload),
                      });
                      await fetchSnapshot();
                      showToast('网关与 Proxy 参数已保存并热生效');
                    } catch (err: unknown) {
                      showToast(err instanceof Error ? err.message : '保存失败', 'err');
                    }
                  }}
                  onSaveRisk={async (payload) => {
                    try {
                      await apiJson('/api/settings/risk', {
                        method: 'PUT',
                        body: JSON.stringify(payload),
                      });
                      await fetchSnapshot();
                      showToast('⑤ 风险管理约束已更新');
                    } catch (err: unknown) {
                      showToast(err instanceof Error ? err.message : '保存失败', 'err');
                    }
                  }}
                  onSavePair={async (payload, id) => {
                    try {
                      if (id) {
                        await apiJson(`/api/pairs/${id}`, {
                          method: 'PUT',
                          body: JSON.stringify(payload),
                        });
                      } else {
                        await apiJson('/api/pairs', {
                          method: 'POST',
                          body: JSON.stringify(payload),
                        });
                      }
                      await fetchSnapshot();
                      showToast('③ 交易对清单已更新');
                    } catch (err: unknown) {
                      showToast(err instanceof Error ? err.message : '保存交易对失败', 'err');
                    }
                  }}
                  onDeletePair={async (id) => {
                    await apiJson(`/api/pairs/${id}`, { method: 'DELETE' });
                    await fetchSnapshot();
                    showToast('交易对已移出清单');
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Non-blocking Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl border shadow-lg text-xs font-medium ${
            toast.tone === 'err'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-[#FFFDF9] border-amber-900/20 text-stone-900'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
