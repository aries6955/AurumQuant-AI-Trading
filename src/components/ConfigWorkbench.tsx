import {
  Activity,
  Bot,
  Globe,
  Plus,
  RefreshCw,
  Save,
  Search,
  Shield,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ExchangeConfig, ExchangeSchema, SnapshotData } from '../types';
import { TermHint } from './TermHint';

const PRIMARY_EXCHANGE_CODES = new Set([
  'binance',
  'okx',
  'bybit',
  'bitget',
  'gate',
  'hyperliquid',
  'custom',
]);

export type ConfigSubTab = 'exchanges' | 'llm' | 'gateway' | 'pairs_risk';

interface ConfigWorkbenchProps {
  data: SnapshotData;
  initialSubTab?: ConfigSubTab;
  onSaveExchange: (payload: Record<string, unknown>, id?: string) => Promise<void>;
  onDeleteExchange: (id: string) => Promise<void>;
  onTestExchange: (id: string) => Promise<Record<string, unknown>>;
  onReconnectExchange: (id: string) => Promise<void>;
  onSaveLlm: (payload: Record<string, unknown>) => Promise<void>;
  onTestLlm: () => Promise<Record<string, unknown>>;
  onSaveGateway: (payload: Record<string, unknown>) => Promise<void>;
  onSaveRisk: (payload: Record<string, unknown>) => Promise<void>;
  onSavePair: (payload: Record<string, unknown>, id?: string) => Promise<void>;
  onDeletePair: (id: string) => Promise<void>;
}

export function ConfigWorkbench({
  data,
  initialSubTab = 'exchanges',
  onSaveExchange,
  onDeleteExchange,
  onTestExchange,
  onReconnectExchange,
  onSaveLlm,
  onTestLlm,
  onSaveGateway,
  onSaveRisk,
  onSavePair,
  onDeletePair,
}: ConfigWorkbenchProps) {
  const [subTab, setSubTab] = useState<ConfigSubTab>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  // ---------- Access Gate States ----------
  const [gateOn, setGateOn] = useState(false);
  const [gateHasPassword, setGateHasPassword] = useState(false);
  const [gatePassword, setGatePassword] = useState('');
  const [gateSaving, setGateSaving] = useState(false);
  const [gateMsg, setGateMsg] = useState('');

  useEffect(() => {
    fetch('/api/gate')
      .then((r) => r.json())
      .then((d) => {
        setGateOn(Boolean(d.enabled));
        setGateHasPassword(Boolean(d.has_password));
      })
      .catch(() => undefined);
  }, []);

  const handleSaveGate = async (nextEnabled: boolean) => {
    setGateSaving(true);
    setGateMsg('');
    try {
      const res = await fetch('/api/gate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled, password: gatePassword }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error || '保存失败');
      setGateOn(Boolean(d.enabled));
      setGateHasPassword(Boolean(d.has_password));
      setGatePassword('');
      setGateMsg(nextEnabled ? '已开启，访问页面需输入密码' : '已关闭，访问不再需要密码');
    } catch (err) {
      setGateMsg(err instanceof Error ? err.message : '保存失败');
    } finally {
      setGateSaving(false);
    }
  };

  // ---------- Exchange Drawer States ----------
  const [exDrawerOpen, setExDrawerOpen] = useState(false);
  const [editingEx, setEditingEx] = useState<ExchangeConfig | null>(null);
  const [exName, setExName] = useState('');
  const [exPreset, setExPreset] = useState('binance');
  const [exCreds, setExCreds] = useState<Record<string, string | boolean>>({});
  const [exRestUrl, setExRestUrl] = useState('');
  const [exWsUrl, setExWsUrl] = useState('');
  const [exUseGlobalProxy, setExUseGlobalProxy] = useState(true);
  const [exCustomProxy, setExCustomProxy] = useState('');
  const [exWsEnabled, setExWsEnabled] = useState(true);
  const [exMode, setExMode] = useState<'dry_run' | 'live'>('dry_run');
  const [exEnabled, setExEnabled] = useState(true);
  const [exSaving, setExSaving] = useState(false);
  const [exTestResult, setExTestResult] = useState<Record<string, string>>({});
  const [confirmDelExId, setConfirmDelExId] = useState<string | null>(null);
  const [ccxtPickerOpen, setCcxtPickerOpen] = useState(false);
  const [ccxtSearch, setCcxtSearch] = useState('');
  const [ccxtCategory, setCcxtCategory] = useState<'ALL' | 'PRIMARY' | 'DERIV' | 'DEX' | 'SPOT'>('ALL');

  const schemaMap = useMemo(
    () => new Map<string, ExchangeSchema>(data.exchange_schemas.map((s) => [s.code, s])),
    [data.exchange_schemas],
  );
  const currentSchema = schemaMap.get(exPreset) || data.exchange_schemas[0];

  const dropdownSchemas = useMemo(() => {
    const list = data.exchange_schemas.filter((s) => PRIMARY_EXCHANGE_CODES.has(s.code));
    if (!PRIMARY_EXCHANGE_CODES.has(exPreset)) {
      const selected = schemaMap.get(exPreset);
      if (selected) {
        const idx = list.findIndex((s) => s.code === 'custom');
        if (idx >= 0) {
          list.splice(idx, 0, selected);
        } else {
          list.push(selected);
        }
      }
    }
    return list;
  }, [data.exchange_schemas, exPreset, schemaMap]);

  const filteredCcxtCatalog = useMemo(() => {
    const q = ccxtSearch.trim().toLowerCase();
    return data.ccxt_catalog.filter((item) => {
      if (ccxtCategory === 'PRIMARY' && !item.is_primary) return false;
      if (
        ccxtCategory === 'DERIV' &&
        !/永续|合约|衍生|期权/.test(item.category)
      ) {
        return false;
      }
      if (ccxtCategory === 'DEX' && !/DEX|Starknet|链上/.test(item.category)) {
        return false;
      }
      if (ccxtCategory === 'SPOT' && !/现货/.test(item.category)) {
        return false;
      }
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.ccxt_id.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [data.ccxt_catalog, ccxtSearch, ccxtCategory]);

  const openNewExchange = () => {
    const defaultCode = 'okx';
    const sc = schemaMap.get(defaultCode) || data.exchange_schemas[0];
    setEditingEx(null);
    setExPreset(sc.code);
    setExName(sc.label.split(' ')[0]);
    const initCreds: Record<string, string | boolean> = {};
    for (const f of sc.fields) {
      initCreds[f.key] = f.default !== undefined ? f.default : '';
    }
    setExCreds(initCreds);
    setExRestUrl(sc.default_rest_url);
    setExWsUrl(sc.default_ws_url);
    setExUseGlobalProxy(true);
    setExCustomProxy('');
    setExWsEnabled(true);
    setExMode('dry_run');
    setExEnabled(true);
    setExDrawerOpen(true);
  };

  const openEditExchange = (ex: ExchangeConfig) => {
    setEditingEx(ex);
    setExPreset(ex.preset_code);
    setExName(ex.name);
    setExCreds({ ...ex.credentials });
    setExRestUrl(ex.rest_url);
    setExWsUrl(ex.ws_url);
    setExUseGlobalProxy(ex.use_global_proxy);
    setExCustomProxy(ex.custom_proxy_url);
    setExWsEnabled(ex.ws_enabled);
    setExMode(ex.mode);
    setExEnabled(ex.is_enabled);
    setExDrawerOpen(true);
  };

  const handlePresetChange = (nextCode: string) => {
    setExPreset(nextCode);
    const sc = schemaMap.get(nextCode);
    if (!sc) return;
    const nextCreds: Record<string, string | boolean> = {};
    for (const f of sc.fields) {
      nextCreds[f.key] = f.default !== undefined ? f.default : '';
    }
    setExCreds(nextCreds);
    setExRestUrl(sc.default_rest_url);
    setExWsUrl(sc.default_ws_url);
    if (!editingEx) {
      setExName(sc.label.split(' ')[0]);
    }
  };

  const handleExchangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setExSaving(true);
    try {
      await onSaveExchange(
        {
          name: exName.trim() || currentSchema.label,
          preset_code: exPreset,
          credentials: exCreds,
          rest_url: exRestUrl.trim(),
          ws_url: exWsUrl.trim(),
          use_global_proxy: exUseGlobalProxy,
          custom_proxy_url: exCustomProxy.trim(),
          ws_enabled: exWsEnabled,
          mode: exMode,
          is_enabled: exEnabled,
        },
        editingEx?.id,
      );
      setExDrawerOpen(false);
    } finally {
      setExSaving(false);
    }
  };

  // ---------- LLM States ----------
  const [llmForm, setLlmForm] = useState(data.llm);
  const [llmTestOutput, setLlmTestOutput] = useState<string>('');
  const [llmTesting, setLlmTesting] = useState(false);

  useEffect(() => {
    setLlmForm(data.llm);
  }, [data.llm]);

  // ---------- Gateway / Proxy States ----------
  const [gwForm, setGwForm] = useState(data.settings);
  useEffect(() => {
    setGwForm(data.settings);
  }, [data.settings]);

  // ---------- Risk & Pairs States ----------
  const [riskForm, setRiskForm] = useState(data.risk);
  useEffect(() => {
    setRiskForm(data.risk);
  }, [data.risk]);

  const [newPairSymbol, setNewPairSymbol] = useState('');
  const [newPairMarket, setNewPairMarket] = useState<'PERP' | 'SPOT'>('PERP');
  const [newPairPrice, setNewPairPrice] = useState('100');

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-stone-900">连接与系统配置中心</h2>
          <p className="text-xs text-stone-500 mt-0.5">
            动态配置各交易所密钥与 WebSocket 长连接、LLM 决策模型、全局网络 Proxy 代理、交易对与风控规则
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#F2EBE0]">
          <button
            type="button"
            onClick={() => setSubTab('exchanges')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'exchanges' ? 'bg-[#FFFDF9] text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Wifi className="w-3.5 h-3.5" /> 交易所与 WS
          </button>
          <button
            type="button"
            onClick={() => setSubTab('llm')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'llm' ? 'bg-[#FFFDF9] text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Bot className="w-3.5 h-3.5" /> LLM 模型配置
          </button>
          <button
            type="button"
            onClick={() => setSubTab('gateway')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'gateway' ? 'bg-[#FFFDF9] text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Globe className="w-3.5 h-3.5" /> 网关与 Proxy
          </button>
          <button
            type="button"
            onClick={() => setSubTab('pairs_risk')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'pairs_risk' ? 'bg-[#FFFDF9] text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Shield className="w-3.5 h-3.5" /> ③ 交易对 & ⑤ 风控
          </button>
        </div>
      </div>

      {/* TAB 1: EXCHANGES & WS */}
      {subTab === 'exchanges' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl amber-card-elevated px-5 py-3.5">
            <div className="text-xs text-stone-600">
              <TermHint termKey="ws_connection" label="Python 异步 WebSocket 长连接池" /> 已托管全部启用交易所，断线自动按指数退避重连。
            </div>
            <button
              type="button"
              onClick={openNewExchange}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> 新增交易所
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {data.exchanges.map((ex) => {
              const sc = schemaMap.get(ex.preset_code);
              const configuredKeys = Object.entries(ex.credentials_configured || {})
                .filter(([, ok]) => ok)
                .map(([k]) => k);

              return (
                <div
                  key={ex.id}
                  className="rounded-2xl amber-card-elevated p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-stone-900">{ex.name}</h3>
                        <div className="text-[11px] text-stone-500 mt-0.5">
                          {sc?.label || ex.preset_code.toUpperCase()} ·{' '}
                          <span className={ex.mode === 'dry_run' ? 'text-amber-700 font-medium' : 'text-emerald-700 font-medium'}>
                            {ex.mode === 'dry_run' ? 'Dry-Run 模拟' : 'Live 实盘'}
                          </span>
                          {' · '}
                          {ex.use_global_proxy
                            ? data.settings.proxy_enabled
                              ? '跟随全局 Proxy'
                              : '直连'
                            : ex.custom_proxy_url
                            ? '独立 Proxy'
                            : '直连'}
                        </div>
                      </div>

                      <div className="text-right tabular-nums text-[11.5px]">
                        <div
                          className={`font-medium ${
                            ex.ws_status === 'WS_CONNECTED'
                              ? 'text-emerald-700'
                              : ex.ws_status === 'RECONNECTING'
                              ? 'text-amber-700'
                              : 'text-stone-400'
                          }`}
                        >
                          {ex.ws_status === 'WS_CONNECTED'
                            ? `WS 已连接 · ${ex.ws_latency_ms}ms`
                            : ex.ws_status === 'RECONNECTING'
                            ? `自动重连中 (#${ex.ws_reconnect_count})`
                            : 'WS 已停用'}
                        </div>
                        <div className="text-stone-400 mt-0.5">
                          {ex.is_enabled ? '已启用' : '已禁用'}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg bg-[#FAF8F4] border border-amber-900/10 p-3 text-[11.5px] space-y-1 text-stone-600">
                      <div className="truncate font-mono">REST: {ex.rest_url}</div>
                      <div className="truncate font-mono">WS: {ex.ws_url}</div>
                      <div className="text-stone-600">
                        已配置字段：{configuredKeys.length > 0 ? configuredKeys.join(', ') : '尚未填写 API 密钥（Dry-Run 可正常演练）'}
                      </div>
                    </div>

                    {ex.ws_last_error && ex.ws_status !== 'WS_CONNECTED' && (
                      <div className="text-[11px] text-amber-800 bg-amber-50/70 rounded-md px-2.5 py-1.5">
                        最近重连提示：{ex.ws_last_error}
                      </div>
                    )}

                    {exTestResult[ex.id] && (
                      <div className="text-[11px] text-stone-700 bg-[#F4EFE6] rounded-md px-2.5 py-1.5">
                        {exTestResult[ex.id]}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-amber-900/10">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          setExTestResult((prev) => ({ ...prev, [ex.id]: '正在测试 REST 与 WS 握手...' }));
                          const res = await onTestExchange(ex.id);
                          setExTestResult((prev) => ({
                            ...prev,
                            [ex.id]: String(res.message || '测试完成'),
                          }));
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-amber-900/15 text-xs font-medium text-stone-700 hover:bg-[#FAF8F4] cursor-pointer"
                      >
                        <Activity className="w-3.5 h-3.5" /> 测试 REST & WS
                      </button>
                      <button
                        type="button"
                        onClick={() => onReconnectExchange(ex.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-amber-900/15 text-xs font-medium text-stone-700 hover:bg-[#FAF8F4] cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> 重连 WS
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditExchange(ex)}
                        className="px-2.5 py-1.5 rounded-md text-xs font-medium text-amber-800 hover:bg-amber-50 cursor-pointer"
                      >
                        编辑配置
                      </button>
                      {confirmDelExId === ex.id ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteExchange(ex.id);
                            setConfirmDelExId(null);
                          }}
                          className="px-2.5 py-1.5 rounded-md bg-red-600 text-white text-xs font-medium cursor-pointer"
                        >
                          确认删除
                        </button>
                      ) : (
                        <button
                          type="button"
                          aria-label={`删除交易所 ${ex.name}`}
                          onClick={() => setConfirmDelExId(ex.id)}
                          className="p-1.5 rounded-md text-stone-400 hover:text-red-600 cursor-pointer"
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
        </div>
      )}

      {/* TAB 2: LLM CONFIGURATION */}
      {subTab === 'llm' && (
        <div className="rounded-2xl amber-card-elevated p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1.5">LLM 服务提供方</label>
              <select
                value={llmForm.provider}
                onChange={(e) =>
                  setLlmForm({
                    ...llmForm,
                    provider: e.target.value as 'gemini' | 'openai_compatible',
                    model_name:
                      e.target.value === 'gemini' ? 'gemini-4-hydrogen' : 'gpt-4o-mini',
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-900"
              >
                <option value="gemini">内置 Gemini 引擎（服务端自动挂载）</option>
                <option value="openai_compatible">自定义 OpenAI 兼容接口</option>
              </select>
              {llmForm.provider === 'gemini' && (
                <p className="text-[11px] text-stone-500 mt-1.5">
                  环境变量状态：
                  {data.llm.has_server_gemini_key
                    ? '服务端已检测到 GEMINI_API_KEY，可直接发起推理'
                    : '未检测到 GEMINI_API_KEY（可在运行环境的 Secrets 面板配置，当前将启用量化规则兜底）'}
                </p>
              )}
            </div>

            {llmForm.provider === 'gemini' ? (
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">Gemini 模型选择</label>
                <select
                  value={llmForm.model_name}
                  onChange={(e) => setLlmForm({ ...llmForm, model_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-900"
                >
                  <option value="gemini-4-hydrogen">gemini-4-hydrogen（高速均衡，推荐）</option>
                  <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite（超低延迟）</option>
                  <option value="gemini-4-neon">gemini-4-neon（复杂推理）</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">自定义模型名称</label>
                <input
                  type="text"
                  value={llmForm.model_name}
                  onChange={(e) => setLlmForm({ ...llmForm, model_name: e.target.value })}
                  placeholder="例如 deepseek-chat / gpt-4o / qwen-max"
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono"
                />
              </div>
            )}

            {llmForm.provider === 'gemini' ? (
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  <TermHint termKey="thinking_level" label="推理深度 (Thinking Level)" />
                </label>
                <select
                  value={llmForm.thinking_level}
                  onChange={(e) =>
                    setLlmForm({
                      ...llmForm,
                      thinking_level: e.target.value as 'LOW' | 'MEDIUM' | 'HIGH',
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-900"
                >
                  <option value="LOW">LOW（低延迟优先）</option>
                  <option value="MEDIUM">MEDIUM（速度与归因均衡）</option>
                  <option value="HIGH">HIGH（深度思考推理）</option>
                </select>
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">OpenAI 兼容 Base URL</label>
                  <input
                    type="url"
                    value={llmForm.endpoint_url}
                    onChange={(e) => setLlmForm({ ...llmForm, endpoint_url: e.target.value })}
                    placeholder="https://api.openai.com/v1"
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">自定义服务端 Bearer Token</label>
                  <input
                    type="password"
                    value={llmForm.custom_api_key}
                    onChange={(e) => setLlmForm({ ...llmForm, custom_api_key: e.target.value })}
                    placeholder="输入自定义模型接口令牌（服务端脱敏存储）"
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono"
                  />
                </div>
              </>
            )}
          </div>

          {/* 3-Stage Empowerment Toggles */}
          <div className="rounded-xl bg-[#FAF8F4] border border-amber-900/10 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={llmForm.enable_order_audit}
                onChange={(e) => setLlmForm({ ...llmForm, enable_order_audit: e.target.checked })}
                className="rounded text-amber-600"
              />
              <span>赋能 ① 开单风控审核</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={llmForm.enable_post_review}
                onChange={(e) => setLlmForm({ ...llmForm, enable_post_review: e.target.checked })}
                className="rounded text-amber-600"
              />
              <span>赋能 ④ 止损归因复盘</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={llmForm.enable_strategy_iter}
                onChange={(e) => setLlmForm({ ...llmForm, enable_strategy_iter: e.target.checked })}
                className="rounded text-amber-600"
              />
              <span>生成 ⑥ 策略参数迭代建议</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1.5">① 开单审核系统提示词</label>
              <textarea
                rows={3}
                value={llmForm.audit_prompt}
                onChange={(e) => setLlmForm({ ...llmForm, audit_prompt: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-800 leading-relaxed"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1.5">④ 止损复盘系统提示词</label>
              <textarea
                rows={3}
                value={llmForm.review_prompt}
                onChange={(e) => setLlmForm({ ...llmForm, review_prompt: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-800 leading-relaxed"
              />
            </div>
          </div>

          {llmTestOutput && (
            <div className="rounded-lg bg-[#FAF8F4] border border-amber-900/15 px-3.5 py-2.5 text-xs text-stone-700 tabular-nums">
              {llmTestOutput}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-3 border-t border-amber-900/10">
            <button
              type="button"
              disabled={llmTesting}
              onClick={async () => {
                setLlmTesting(true);
                setLlmTestOutput('正在发送 LLM 探针测试...');
                try {
                  await onSaveLlm(llmForm as unknown as Record<string, unknown>);
                  const res = await onTestLlm();
                  setLlmTestOutput(
                    res.ok
                      ? `测试通过 (${res.latency_ms}ms · ${res.model_name})：${res.response_preview}`
                      : `测试提示 (${res.latency_ms}ms)：${res.error}`,
                  );
                } finally {
                  setLlmTesting(false);
                }
              }}
              className="px-4 py-2 rounded-lg border border-amber-900/15 text-xs font-medium text-stone-700 hover:bg-[#FAF8F4] cursor-pointer"
            >
              {llmTesting ? '测试中...' : '保存并测试 LLM 连通性'}
            </button>
            <button
              type="button"
              onClick={() => onSaveLlm(llmForm as unknown as Record<string, unknown>)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> 保存 LLM 配置
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: GATEWAY & NETWORK PROXY */}
      {subTab === 'gateway' && (
        <div className="rounded-2xl amber-card-elevated p-6 space-y-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-amber-900/10 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-stone-900">
                  <TermHint termKey="http_proxy" label="全局网络代理 (HTTP / HTTPS Proxy)" />
                </h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  用于 Python 异步引擎访问交易所 REST、建立 WebSocket CONNECT 隧道及请求自定义外部大模型
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gwForm.proxy_enabled}
                  onChange={(e) => setGwForm({ ...gwForm, proxy_enabled: e.target.checked })}
                  className="rounded text-amber-600"
                />
                启用全局代理
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">Proxy 代理地址</label>
                <input
                  type="text"
                  value={gwForm.proxy_url}
                  onChange={(e) => setGwForm({ ...gwForm, proxy_url: e.target.value })}
                  placeholder="http://127.0.0.1:7890"
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">绕过代理主机 (Bypass)</label>
                <input
                  type="text"
                  value={gwForm.proxy_bypass}
                  onChange={(e) => setGwForm({ ...gwForm, proxy_bypass: e.target.value })}
                  placeholder="localhost,127.0.0.1"
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono"
                />
              </div>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <div className="border-b border-amber-900/10 pb-3">
              <h3 className="text-sm font-semibold text-stone-900">访问密码</h3>
              <p className="text-xs text-stone-500 mt-0.5">
                开启后打开页面需先输入密码；密码只存本机 .access.json（PBKDF2 哈希），忘记可删除该文件重置
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[220px]">
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  {gateHasPassword ? '修改密码（留空则保持不变）' : '设置密码（至少 4 位）'}
                </label>
                <input
                  type="password"
                  value={gatePassword}
                  onChange={(e) => setGatePassword(e.target.value)}
                  placeholder="••••••"
                  autoComplete="new-password"
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs"
                />
              </div>
              <button
                type="button"
                disabled={gateSaving}
                onClick={() => handleSaveGate(true)}
                className="px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
              >
                {gateSaving ? '保存中...' : gateOn ? '更新密码' : '开启密码保护'}
              </button>
              <button
                type="button"
                disabled={gateSaving || !gateOn}
                onClick={() => handleSaveGate(false)}
                className="px-4 py-2 rounded-lg border border-amber-900/20 text-stone-700 text-xs font-medium hover:bg-[#EFE7DA] disabled:opacity-40 cursor-pointer"
              >
                关闭密码保护
              </button>
              <span className={`text-xs ${gateOn ? 'text-emerald-700' : 'text-stone-500'}`}>
                {gateOn ? '当前：已开启' : '当前：未开启'}
              </span>
            </div>
            {gateMsg && <p className="text-xs text-amber-800">{gateMsg}</p>}
          </div>

          <div className="space-y-4 pt-2">
            <div className="border-b border-amber-900/10 pb-3">
              <h3 className="text-sm font-semibold text-stone-900">
                <TermHint termKey="ws_ping_pong" label="WebSocket 稳定性与网关调度参数" />
              </h3>
              <p className="text-xs text-stone-500 mt-0.5">
                保存后 Python 异步引擎立即热重载全部活跃交易所 WS 心跳与重连策略
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">WS Ping 心跳间隔 (秒)</label>
                <input
                  type="number"
                  min={5}
                  max={120}
                  value={gwForm.ws_ping_interval_sec}
                  onChange={(e) => setGwForm({ ...gwForm, ws_ping_interval_sec: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">WS Pong 超时判定 (秒)</label>
                <input
                  type="number"
                  min={3}
                  max={60}
                  value={gwForm.ws_pong_timeout_sec}
                  onChange={(e) => setGwForm({ ...gwForm, ws_pong_timeout_sec: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">断线最大退避重连延迟 (秒)</label>
                <input
                  type="number"
                  min={5}
                  max={180}
                  value={gwForm.ws_reconnect_max_delay_sec}
                  onChange={(e) => setGwForm({ ...gwForm, ws_reconnect_max_delay_sec: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">HTTP 请求超时 (秒)</label>
                <input
                  type="number"
                  min={3}
                  max={60}
                  value={gwForm.http_timeout_sec}
                  onChange={(e) => setGwForm({ ...gwForm, http_timeout_sec: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">策略周期扫描间隔 (秒)</label>
                <input
                  type="number"
                  min={4}
                  max={300}
                  value={gwForm.strategy_tick_interval_sec}
                  onChange={(e) => setGwForm({ ...gwForm, strategy_tick_interval_sec: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">网关最大异步并发数</label>
                <input
                  type="number"
                  min={1}
                  max={64}
                  value={gwForm.gateway_max_concurrency}
                  onChange={(e) => setGwForm({ ...gwForm, gateway_max_concurrency: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-amber-900/10">
            <button
              type="button"
              onClick={() => onSaveGateway(gwForm as unknown as Record<string, unknown>)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> 保存并应用网关与代理参数
            </button>
          </div>
        </div>
      )}

      {/* TAB 4: ③ PAIRS & ⑤ RISK */}
      {subTab === 'pairs_risk' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* ③ Trading Pairs */}
          <div className="lg:col-span-6 rounded-2xl amber-card-elevated p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-stone-900">③ 交易对清单管理</h3>
              <p className="text-xs text-stone-500 mt-0.5">
                管理常用交易对及{' '}
                <TermHint termKey="spot_perp" label="Market (SPOT/PERP)" />，⑥策略组只对启用中的标的出策略
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newPairSymbol}
                onChange={(e) => setNewPairSymbol(e.target.value)}
                placeholder="如 AVAX/USDT"
                className="flex-1 min-w-[120px] px-3 py-1.5 rounded-lg border border-amber-900/20 text-xs font-mono uppercase"
              />
              <select
                value={newPairMarket}
                onChange={(e) => setNewPairMarket(e.target.value as 'PERP' | 'SPOT')}
                className="px-2.5 py-1.5 rounded-lg border border-amber-900/20 text-xs bg-white"
              >
                <option value="PERP">PERP 永续</option>
                <option value="SPOT">SPOT 现货</option>
              </select>
              <input
                type="number"
                step="0.01"
                value={newPairPrice}
                onChange={(e) => setNewPairPrice(e.target.value)}
                placeholder="参考价"
                className="w-24 px-2.5 py-1.5 rounded-lg border border-amber-900/20 text-xs font-mono"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!newPairSymbol.includes('/')) return;
                  await onSavePair({
                    symbol: newPairSymbol,
                    market_type: newPairMarket,
                    reference_price: Number(newPairPrice || 100),
                    price_precision: 2,
                    is_active: true,
                  });
                  setNewPairSymbol('');
                }}
                className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 cursor-pointer"
              >
                添加
              </button>
            </div>

            <div className="divide-y divide-amber-900/10">
              {data.pairs.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="font-semibold text-stone-900">{p.symbol}</span>
                    <span className="text-stone-500 ml-2">{p.market_type}</span>
                    <span className="font-mono tabular-nums text-stone-600 ml-3">
                      ${(data.prices[p.symbol] ?? p.reference_price).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSavePair({ ...p, is_active: !p.is_active }, p.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                        p.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'
                      }`}
                    >
                      {p.is_active ? '白名单启用' : '已停用'}
                    </button>
                    <button
                      type="button"
                      aria-label={`删除交易对 ${p.symbol}`}
                      onClick={() => onDeletePair(p.id)}
                      className="p-1 text-stone-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* ⑤ Risk Management */}
          <div className="lg:col-span-6 rounded-2xl amber-card-elevated p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-stone-900">⑤ 风险管理全局约束</h3>
              <p className="text-xs text-stone-500 mt-0.5">
                直接约束 ① 开单审核环节，未达标的策略信号将被硬性拦截
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  <TermHint termKey="max_position_pct" label="最大单仓位占比 (%)" />
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={riskForm.max_position_pct}
                  onChange={(e) => setRiskForm({ ...riskForm, max_position_pct: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  <TermHint termKey="max_single_loss_pct" label="单笔最大亏损 (%)" />
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={riskForm.max_single_loss_pct}
                  onChange={(e) => setRiskForm({ ...riskForm, max_single_loss_pct: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  <TermHint termKey="daily_max_loss" label="每日最大亏损熔断 (USDT)" />
                </label>
                <input
                  type="number"
                  step="10"
                  value={riskForm.daily_max_loss_usdt}
                  onChange={(e) => setRiskForm({ ...riskForm, daily_max_loss_usdt: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  <TermHint termKey="rr_ratio" label="最低盈亏比门槛 (R:R)" />
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={riskForm.min_risk_reward}
                  onChange={(e) => setRiskForm({ ...riskForm, min_risk_reward: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 text-xs font-mono tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-700 mb-1.5">最大同时持仓订单数</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={riskForm.max_open_orders}
                  onChange={(e) => setRiskForm({ ...riskForm, max_open_orders: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-amber-900/20 text-xs font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-amber-900/10">
              <button
                type="button"
                onClick={() => onSaveRisk(riskForm as unknown as Record<string, unknown>)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" /> 更新风控约束
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Schema-Driven Exchange Slide-Over Form */}
      {exDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-stone-950/35 backdrop-blur-[2px]">
          <div className="w-full max-w-xl bg-[#FFFDF9] h-full overflow-y-auto border-l border-amber-900/15 p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-amber-900/10">
              <div>
                <h3 className="text-base font-semibold text-stone-900">
                  {editingEx ? `编辑交易所：${editingEx.name}` : '新增交易所连接'}
                </h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  选择交易所类型后，表单将自动切换为该平台所需的鉴权字段与默认 WS/REST 端点
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExDrawerOpen(false)}
                className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleExchangeSubmit} className="space-y-4 mt-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-stone-700">选择交易所</label>
                    <button
                      type="button"
                      onClick={() => setCcxtPickerOpen(true)}
                      className="text-[11px] font-medium text-amber-700 hover:text-amber-900 underline underline-offset-2 cursor-pointer"
                    >
                      更多 CCXT 交易所 ({data.ccxt_catalog.length})
                    </button>
                  </div>
                  <select
                    value={exPreset}
                    onChange={(e) => {
                      if (e.target.value === '__more_ccxt__') {
                        setCcxtPickerOpen(true);
                        return;
                      }
                      handlePresetChange(e.target.value);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs text-stone-900"
                  >
                    {dropdownSchemas.map((sc) => (
                      <option key={sc.code} value={sc.code}>
                        {sc.is_ccxt_extended ? `[CCXT] ${sc.label}` : sc.label}
                      </option>
                    ))}
                    <option value="__more_ccxt__">
                      ＋ 更多交易所（打开 CCXT 支持列表 {data.ccxt_catalog.length} 家...）
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">自定义显示名称</label>
                  <input
                    type="text"
                    value={exName}
                    onChange={(e) => setExName(e.target.value)}
                    placeholder="例如 OKX 永续主账号"
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs"
                  />
                </div>
              </div>

              <div className="rounded-lg bg-[#FAF8F4] border border-amber-900/10 px-3.5 py-2.5 text-[11px] text-stone-600 space-y-1">
                <div>{currentSchema.description}</div>
                <div className="text-[11px] text-stone-500">
                  CCXT Schema ID: <span className="font-mono">{currentSchema.ccxt_id || currentSchema.code}</span> · 底层采用 Python 异步原生 REST/WS 客户端对接
                </div>
              </div>

              {/* Dynamic Per-Exchange Credential Fields */}
              <div className="rounded-xl bg-[#FAF8F4] border border-amber-900/10 p-4 space-y-3.5">
                <div className="text-xs font-semibold text-stone-800">
                  {currentSchema.label} 专属凭证参数
                </div>

                {currentSchema.fields.map((field) => {
                  const val = exCreds[field.key];
                  const isConfigured = editingEx?.credentials_configured?.[field.key];

                  return (
                    <div key={field.key}>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-medium text-stone-700">
                          <TermHint
                            termKey={field.key === 'passphrase' ? 'passphrase' : field.key === 'agent_private_key' ? 'hyperliquid_agent' : field.key}
                            customTitle={field.label}
                            customDesc={field.hint}
                            label={
                              <span>
                                {field.label}
                                {field.required && <span className="text-amber-700 ml-0.5">*</span>}
                              </span>
                            }
                          />
                        </label>
                        {field.secret && isConfigured && (
                          <span className="text-[10px] text-emerald-700">服务端已加密保存（留空保持不变）</span>
                        )}
                      </div>

                      {field.type === 'boolean' ? (
                        <label className="inline-flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(val)}
                            onChange={(e) =>
                              setExCreds({ ...exCreds, [field.key]: e.target.checked })
                            }
                            className="rounded text-amber-600"
                          />
                          <span>{field.hint || '开启'}</span>
                        </label>
                      ) : field.type === 'select' ? (
                        <select
                          value={String(val ?? field.default ?? '')}
                          onChange={(e) =>
                            setExCreds({ ...exCreds, [field.key]: e.target.value })
                          }
                          className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs"
                        >
                          {(field.options || []).map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={field.type === 'password' ? 'password' : 'text'}
                          value={String(val ?? '')}
                          onChange={(e) =>
                            setExCreds({ ...exCreds, [field.key]: e.target.value })
                          }
                          placeholder={field.placeholder}
                          className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono"
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Network, WS & Execution Mode */}
              <div className="grid grid-cols-1 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">REST API 地址</label>
                  <input
                    type="url"
                    value={exRestUrl}
                    onChange={(e) => setExRestUrl(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    <TermHint termKey="ws_connection" label="WebSocket 行情长连接地址" />
                  </label>
                  <input
                    type="url"
                    value={exWsUrl}
                    onChange={(e) => setExWsUrl(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    <TermHint termKey="dry_run" label="单所执行模式" />
                  </label>
                  <select
                    value={exMode}
                    onChange={(e) => setExMode(e.target.value as 'dry_run' | 'live')}
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs"
                  >
                    <option value="dry_run">Dry-Run 模拟（不向交易所下单）</option>
                    <option value="live">Live 实盘（受全局开关保护）</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">网络代理路由</label>
                  <select
                    value={exUseGlobalProxy ? 'global' : 'custom'}
                    onChange={(e) => setExUseGlobalProxy(e.target.value === 'global')}
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs"
                  >
                    <option value="global">跟随全局 Proxy 设置</option>
                    <option value="custom">独立指定 Proxy / 直连</option>
                  </select>
                </div>
              </div>

              {!exUseGlobalProxy && (
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">独立代理 URL（留空代表直连）</label>
                  <input
                    type="text"
                    value={exCustomProxy}
                    onChange={(e) => setExCustomProxy(e.target.value)}
                    placeholder="http://127.0.0.1:7890"
                    className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-xs font-mono"
                  />
                </div>
              )}

              <div className="flex flex-wrap gap-5 pt-1 text-xs text-stone-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exWsEnabled}
                    onChange={(e) => setExWsEnabled(e.target.checked)}
                    className="rounded text-amber-600"
                  />
                  维持 WebSocket 稳定长连接
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exEnabled}
                    onChange={(e) => setExEnabled(e.target.checked)}
                    className="rounded text-amber-600"
                  />
                  启用该交易所
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-amber-900/10">
                <button
                  type="button"
                  onClick={() => setExDrawerOpen(false)}
                  className="px-4 py-2 rounded-lg border border-amber-900/15 text-xs font-medium text-stone-700 hover:bg-stone-100 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={exSaving}
                  className="px-5 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
                >
                  {exSaving ? '保存中...' : '保存交易所配置'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Searchable CCXT Exchange Directory Modal */}
      {ccxtPickerOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-stone-950/45 backdrop-blur-[2px]">
          <div className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl bg-[#FFFDF9] border border-amber-900/20 shadow-2xl overflow-hidden">
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-amber-900/10">
              <div>
                <h3 className="text-base font-semibold text-stone-900">
                  CCXT 支持交易所扩展目录 ({data.ccxt_catalog.length} 家)
                </h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  遵循 CCXT 标准鉴权规范（apiKey / secret / password / uid / 链上私钥），选中后自动切换对应表单字段与默认节点
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCcxtPickerOpen(false)}
                className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-3.5 bg-[#FAF8F4] border-b border-amber-900/10 flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[210px]">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={ccxtSearch}
                  onChange={(e) => setCcxtSearch(e.target.value)}
                  placeholder="搜索交易所名称、ccxt_id（如 kucoin、deribit、dydx）..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-amber-900/15 bg-white text-xs text-stone-800 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#F4EFE6]">
                {(
                  [
                    ['ALL', '全部'],
                    ['PRIMARY', '主流推荐'],
                    ['DERIV', '永续/衍生品'],
                    ['DEX', '链上 DEX'],
                    ['SPOT', '现货/合规'],
                  ] as const
                ).map(([cat, label]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCcxtCategory(cat)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                      ccxtCategory === cat
                        ? 'bg-white text-stone-900 shadow-sm'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {filteredCcxtCatalog.length === 0 ? (
                <div className="py-12 text-center text-xs text-stone-500">
                  未找到匹配的 CCXT 交易所，请尝试更换关键词或选择「自定义交易所 / 私有柜台」。
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {filteredCcxtCatalog.map((item) => {
                    const selected = exPreset === item.code;
                    const authBadge = item.requires_wallet
                      ? '钱包 + 私钥'
                      : item.requires_passphrase
                      ? 'Key + Secret + Passphrase'
                      : item.requires_uid
                      ? 'Key + Secret + UID'
                      : 'Key + Secret';
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => {
                          handlePresetChange(item.code);
                          setCcxtPickerOpen(false);
                        }}
                        className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                          selected
                            ? 'border-amber-600 bg-amber-50/70 shadow-sm'
                            : 'border-amber-900/15 bg-white hover:border-amber-500/60 hover:bg-[#FAF8F4]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-semibold text-stone-900 truncate">
                            {item.label}
                          </div>
                          <span className="text-[10px] font-mono text-amber-800 bg-amber-100/70 px-1.5 py-0.5 rounded shrink-0">
                            {item.ccxt_id}
                          </span>
                        </div>
                        <div className="text-[11px] text-stone-500 mt-1.5 flex items-center justify-between gap-2">
                          <span>{item.category}</span>
                          <span className="text-[10px] text-stone-400 truncate">{authBadge}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
