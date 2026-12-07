export interface SystemSettings {
  id: number;
  proxy_enabled: boolean;
  proxy_url: string;
  proxy_bypass: string;
  http_timeout_sec: number;
  ws_ping_interval_sec: number;
  ws_pong_timeout_sec: number;
  ws_reconnect_max_delay_sec: number;
  strategy_tick_interval_sec: number;
  gateway_max_concurrency: number;
  engine_running: boolean;
  global_mode: 'dry_run' | 'live';
  updated_at: string;
}

export interface RiskConfig {
  id: number;
  max_position_pct: number;
  max_single_loss_pct: number;
  daily_max_loss_usdt: number;
  min_risk_reward: number;
  initial_equity_usdt: number;
  current_equity_usdt: number;
  daily_realized_pnl: number;
  max_open_orders: number;
  updated_at: string;
}

export interface LlmConfig {
  id: number;
  provider: 'gemini' | 'openai_compatible';
  model_name: string;
  endpoint_url: string;
  custom_api_key: string;
  thinking_level: 'LOW' | 'MEDIUM' | 'HIGH';
  audit_prompt: string;
  review_prompt: string;
  enable_order_audit: boolean;
  enable_post_review: boolean;
  enable_strategy_iter: boolean;
  has_custom_api_key: boolean;
  has_server_gemini_key: boolean;
  updated_at: string;
}

export interface ExchangeFieldSchema {
  key: string;
  label: string;
  type: 'text' | 'password' | 'boolean' | 'select';
  required: boolean;
  secret: boolean;
  placeholder?: string;
  hint?: string;
  default?: string | boolean;
  options?: Array<{ value: string; label: string }>;
}

export interface ExchangeSchema {
  code: string;
  ccxt_id?: string;
  label: string;
  category?: string;
  is_ccxt_extended?: boolean;
  description: string;
  default_rest_url: string;
  default_ws_url: string;
  testnet_rest_url?: string;
  testnet_ws_url?: string;
  fields: ExchangeFieldSchema[];
}

export interface CcxtCatalogItem {
  code: string;
  ccxt_id: string;
  label: string;
  category: string;
  is_primary: boolean;
  requires_passphrase: boolean;
  requires_uid: boolean;
  requires_wallet: boolean;
}

export interface ExchangeConfig {
  id: string;
  name: string;
  preset_code: string;
  credentials: Record<string, string | boolean>;
  credentials_configured?: Record<string, boolean>;
  rest_url: string;
  ws_url: string;
  use_global_proxy: boolean;
  custom_proxy_url: string;
  ws_enabled: boolean;
  mode: 'dry_run' | 'live';
  is_enabled: boolean;
  ws_status: 'WS_CONNECTED' | 'RECONNECTING' | 'DISABLED' | 'DISCONNECTED';
  ws_latency_ms: number;
  ws_reconnect_count: number;
  ws_last_error: string;
  last_heartbeat_at: string;
  created_at: string;
}

export interface TradingPair {
  id: string;
  symbol: string;
  market_type: 'SPOT' | 'PERP';
  base_asset: string;
  quote_asset: string;
  reference_price: number;
  price_precision: number;
  is_active: boolean;
  created_at: string;
}

export interface StrategyParams {
  stop_loss_pct: number;
  take_profit_pct: number;
  position_pct: number;
  atr_multiplier: number;
  signal_sensitivity: number;
}

export interface Strategy {
  id: string;
  name: string;
  strategy_type: string;
  timeframe: string;
  pairs: string[];
  params: StrategyParams;
  logic_rules: string;
  last_iteration_note: string;
  exchange_ids: string[];
  version: number;
  is_active: boolean;
  win_count: number;
  loss_count: number;
  total_pnl: number;
  created_at: string;
  updated_at: string;
}

export interface StrategyIteration {
  id: string;
  strategy_id: string;
  review_id: string;
  version_from: number;
  version_to: number;
  user_instruction: string;
  change_summary: string;
  diff: {
    before?: {
      strategy_type?: string;
      timeframe?: string;
      logic_rules?: string;
      params?: Partial<StrategyParams>;
    };
    after?: {
      strategy_type?: string;
      timeframe?: string;
      logic_rules?: string;
      params?: Partial<StrategyParams>;
    };
  };
  model_used: string;
  created_at: string;
}

export interface SignalRecord {
  id: string;
  strategy_id: string;
  strategy_name: string;
  symbol: string;
  market_type: string;
  side: 'LONG' | 'SHORT';
  entry_price: number;
  stop_loss_price: number;
  take_profit_price: number;
  risk_reward_ratio: number;
  confidence: number;
  audit_status: 'PENDING' | 'APPROVED' | 'REJECTED';
  audit_reason: string;
  llm_model_used: string;
  risk_check_detail: string;
  created_at: string;
}

export interface OrderRecord {
  id: string;
  signal_id: string;
  strategy_id: string;
  strategy_name: string;
  exchange_id: string;
  exchange_name: string;
  symbol: string;
  market_type: string;
  side: 'LONG' | 'SHORT';
  mode: 'dry_run' | 'live';
  quantity: number;
  notional_usdt: number;
  entry_price: number;
  current_price: number;
  stop_loss_price: number;
  take_profit_price: number;
  realized_pnl: number;
  unrealized_pnl: number;
  status: 'OPEN' | 'TP_CLOSED' | 'SL_CLOSED' | 'MANUAL_CLOSED';
  close_reason: string;
  opened_at: string;
  closed_at: string;
}

export interface PostTradeReview {
  id: string;
  order_id: string;
  strategy_id: string;
  strategy_name: string;
  exchange_name: string;
  symbol: string;
  side: string;
  realized_pnl: number;
  root_cause: string;
  llm_analysis: string;
  suggested_params: Partial<StrategyParams>;
  status: 'PENDING' | 'APPLIED' | 'DISMISSED';
  created_at: string;
  applied_at: string;
}

export interface PipelineEvent {
  id: string;
  stage: string;
  title: string;
  detail: string;
  tone: string;
  created_at: string;
}

export interface SnapshotData {
  settings: SystemSettings;
  risk: RiskConfig;
  llm: LlmConfig;
  exchange_schemas: ExchangeSchema[];
  ccxt_catalog: CcxtCatalogItem[];
  exchanges: ExchangeConfig[];
  pairs: TradingPair[];
  strategies: Strategy[];
  iterations: StrategyIteration[];
  signals: SignalRecord[];
  orders: OrderRecord[];
  reviews: PostTradeReview[];
  events: PipelineEvent[];
  prices: Record<string, number>;
}
