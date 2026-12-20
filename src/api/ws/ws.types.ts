import {
  MaCrossSignalEvent,
  MarketUpdateEvent,
  MaWatcherUpdateEvent,
  RuleTriggeredEvent,
  StrategySignalEvent,
  StrategyUpdateEvent,
} from '../../event/event.types';

export type WsOutboundMessage =
  | { type: 'market_update'; data: MarketUpdateEvent }
  | { type: 'rule_triggered'; data: RuleTriggeredEvent }
  | { type: 'strategy_update'; data: StrategyUpdateEvent }
  | { type: 'strategy_signal'; data: StrategySignalEvent }
  | { type: 'ma_watcher_update'; data: MaWatcherUpdateEvent }
  | { type: 'ma_cross_signal'; data: MaCrossSignalEvent }
  | { type: 'heartbeat'; data: { ts: number } };
