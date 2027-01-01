import { registerAs } from '@nestjs/config';

const num = (v: string | undefined, fallback: number) =>
  Number.isFinite(parseFloat(v)) ? parseFloat(v) : fallback;

export type AgentConfig = {
  /** Kill switch: off refuses every agent write and every agent-sourced order */
  enabled: boolean;
  pairs: string[];
  maxOrderNotional: number;
  maxOpenOrders: number;
  allowMarketOrders: boolean;
};

// shortcut: limits are env-only (restart to change), move to a settings table when the WebUI needs to edit them
export default registerAs(
  'agent',
  (): AgentConfig => ({
    enabled: process.env.AGENT_ENABLED === 'true',
    // Set but empty means no pairs
    pairs: (
      process.env.AGENT_PAIRS ?? 'SOL-USDT,XRP-USDT,ETH-USDT,GRAM-USDT,BTC-USDT'
    )
      .split(',')
      .map((p) => p.trim().toUpperCase())
      .filter(Boolean),
    maxOrderNotional: num(process.env.AGENT_MAX_ORDER_NOTIONAL, 100),
    maxOpenOrders: num(process.env.AGENT_MAX_OPEN_ORDERS, 3),
    allowMarketOrders: process.env.AGENT_ALLOW_MARKET_ORDERS !== 'false',
  }),
);
