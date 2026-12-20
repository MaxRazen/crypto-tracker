// Mirrors src/ma-watcher/ma-watcher.types.ts on the backend.

export type MaCrossType = 'bullish' | 'strong' | 'bearish';

export type MaCellState = 'red' | 'green' | 'strong' | 'unknown';

export type MaCross = {
  type: MaCrossType;
  price: number;
  timestamp: number;
};

export type MaTimeframeState = {
  timeframe: string;
  ma: [number | null, number | null, number | null];
  state: MaCellState;
  lastCross: MaCross | null;
};

export type MaCrossSignal = {
  pair: string;
  timeframe: string;
  type: MaCrossType;
  side: 'buy' | 'sell';
  price: number;
  actionable: boolean;
  ruleUid: string | null;
  activated: boolean;
  timestamp: number;
};

export type MaWatcherSnapshot = {
  pair: string;
  enabled: boolean;
  periods: [number, number, number];
  timeframes: string[];
  actionTimeframe: string;
  buyRuleUid: string | null;
  strongBuyRuleUid: string | null;
  sellRuleUid: string | null;
  price: number | null;
  states: MaTimeframeState[];
  signals: MaCrossSignal[];
  updatedAt: number;
};

export type CreateMaWatcherPayload = {
  pair: string;
  periods?: [number, number, number];
  timeframes?: string[];
  actionTimeframe?: string;
  buyRuleUid?: string | null;
  strongBuyRuleUid?: string | null;
  sellRuleUid?: string | null;
};

export type UpdateMaWatcherPayload = {
  enabled?: boolean;
  periods?: [number, number, number];
  timeframes?: string[];
  actionTimeframe?: string;
  buyRuleUid?: string | null;
  strongBuyRuleUid?: string | null;
  sellRuleUid?: string | null;
};
