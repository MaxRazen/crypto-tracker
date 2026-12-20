import { registerAs } from '@nestjs/config';

const num = (v: string | undefined, fallback: number) =>
  Number.isFinite(parseFloat(v)) ? parseFloat(v) : fallback;

export type AgentConfig = {
  /** Kill switch: off refuses every agent write and every agent-sourced order */
  enabled: boolean;
  pairs: string[];
  maxOrderNotional: number;
  maxDailyNotional: number;
  maxOpenOrders: number;
  maxActiveRules: number;
  priceBandPct: number;
  allowMarketOrders: boolean;
};

// shortcut: limits are env-only (restart to change), move to a settings table when the WebUI needs to edit them
export default registerAs(
  'agent',
  (): AgentConfig => ({
    enabled: process.env.AGENT_ENABLED === 'true',
    pairs: (process.env.AGENT_PAIRS || '')
      .split(',')
      .map((p) => p.trim().toUpperCase())
      .filter(Boolean),
    maxOrderNotional: num(process.env.AGENT_MAX_ORDER_NOTIONAL, 100),
    maxDailyNotional: num(process.env.AGENT_MAX_DAILY_NOTIONAL, 300),
    maxOpenOrders: num(process.env.AGENT_MAX_OPEN_ORDERS, 3),
    maxActiveRules: num(process.env.AGENT_MAX_ACTIVE_RULES, 10),
    priceBandPct: num(process.env.AGENT_PRICE_BAND_PCT, 5),
    allowMarketOrders: process.env.AGENT_ALLOW_MARKET_ORDERS !== 'false',
  }),
);
