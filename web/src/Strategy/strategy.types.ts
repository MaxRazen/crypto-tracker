// Mirrors src/strategy/strategy.types.ts on the backend.

export type StrategyMode = 'signal' | 'auto';

export type StrategyParams = {
  regimeTimeframe: string;
  entryTimeframe: string;
  emaRegimeFast: number;
  emaRegimeSlow: number;
  adxPeriod: number;
  adxEntryMin: number;
  adxExitMin: number;
  rsiPeriod: number;
  emaFast: number;
  emaSlow: number;
  atrPeriod: number;
  atrStopMultiplier: number;
  minStopDistancePct: number;
  supertrendPeriod: number;
  supertrendMultiplier: number;
  riskPerTradePct: number;
  maxPositionQuote: number;
  partialTakeProfitR: number;
  partialTakeProfitPct: number;
  timeStopCandles: number;
  timeStopMinR: number;
};

export type StrategyPosition = {
  entryPrice: number;
  quantity: number;
  initialQuantity: number;
  initialStop: number;
  stop: number;
  riskPerUnit: number;
  partialDone: boolean;
  entryTimestamp: number;
  entryCandleTimestamp: number;
  virtual: boolean;
};

export type StrategyState = {
  status: 'flat' | 'long';
  position: StrategyPosition | null;
};

export type StrategySignalType =
  | 'entry'
  | 'exit_stop'
  | 'partial_take_profit'
  | 'exit_regime'
  | 'exit_time';

export type StrategySignal = {
  pair: string;
  type: StrategySignalType;
  side: 'buy' | 'sell';
  price: number;
  quantity: number;
  reason: string;
  mode: StrategyMode;
  executed: boolean;
  timestamp: number;
};

export type RegimeSnapshot = {
  emaFast: number | null;
  emaSlow: number | null;
  adx: number | null;
  rsi: number | null;
  trendUp: boolean;
  trending: boolean;
  momentumOk: boolean;
  ok: boolean;
};

export type EntrySnapshot = {
  emaFast: number | null;
  emaSlow: number | null;
  rsi: number | null;
  atr: number | null;
  supertrend: number | null;
  supertrendDirection: 'up' | 'down' | null;
  stopDistancePct: number | null;
  volatilityOk: boolean;
  crossedUp: boolean;
};

export type StrategySnapshot = {
  pair: string;
  enabled: boolean;
  mode: StrategyMode;
  params: StrategyParams;
  price: number | null;
  regime: RegimeSnapshot | null;
  entry: EntrySnapshot | null;
  state: StrategyState;
  unrealizedR: number | null;
  unrealizedPnlPct: number | null;
  signals: StrategySignal[];
  updatedAt: number;
};

export type CreateStrategyPayload = {
  pair: string;
  mode?: StrategyMode;
  params?: Partial<StrategyParams>;
};

export type UpdateStrategyPayload = {
  enabled?: boolean;
  mode?: StrategyMode;
  params?: Partial<StrategyParams>;
};
