import {
  MarketUpdateEvent,
  RuleTriggeredEvent,
  StrategySignalEvent,
  StrategyUpdateEvent,
} from '../../event/event.types';

export type WsOutboundMessage =
  | { type: 'market_update'; data: MarketUpdateEvent }
  | { type: 'rule_triggered'; data: RuleTriggeredEvent }
  | { type: 'strategy_update'; data: StrategyUpdateEvent }
  | { type: 'strategy_signal'; data: StrategySignalEvent };
