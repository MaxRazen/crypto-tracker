import { Inject, Injectable } from '@nestjs/common';
import agentConfig, { AgentConfig } from './agent.config';
import { OrderRepository } from './order.repository';
import { Order } from './order.types';
import { Rule } from '../rule/rule.types';

/**
 * Server-side limits for agent-sourced orders. Called by OrderService right
 * before an order is sent, so it also covers orders that fire later from a
 * rule the agent wrote.
 */
@Injectable()
export class AgentPolicyService {
  constructor(
    @Inject(agentConfig.KEY) readonly limits: AgentConfig,
    private readonly orderRepository: OrderRepository,
  ) {}

  /** Agent orders not finished yet, without `excludeUid`. */
  async openOrders(excludeUid?: string): Promise<number> {
    const open = await this.orderRepository.findByFilters({
      source: 'agent',
      status: ['new', 'pending'],
    });
    return open.filter((o) => o.uid !== excludeUid).length;
  }

  /**
   * Why an agent rule may not switch `target` on or off, or null. Checked when
   * the rule is saved and again when it fires: the target can change between.
   */
  checkRuleSwitch(type: 'activate' | 'deactivate', target: Rule) {
    if (target.locked) {
      return `denied: ${type} target "${target.uid}" is locked by the owner`;
    }
    if (type === 'activate' && target.source !== 'agent') {
      // Otherwise an agent rule could arm a rule whose orders escape the agent limits
      return `denied: activate target "${target.uid}" is not an agent rule; take it over with update_rule or set_rule_active first`;
    }
    return null;
  }

  /** Returns why the order is refused, or null when it is within limits. */
  async checkOrder(
    order: Order,
    notional: number,
    lastPrice: number,
  ): Promise<string | null> {
    const l = this.limits;
    if (!l.enabled) return 'denied: agent is disabled (AGENT_ENABLED is off)';
    if (!l.pairs.includes(order.pair)) {
      return `denied: pair ${order.pair} is not in the allowlist (${l.pairs.join(', ') || 'empty'})`;
    }
    if (!(lastPrice > 0) || !(notional > 0)) {
      return 'denied: no market price available to check the order against';
    }
    if (order.type === 'market' && !l.allowMarketOrders) {
      return 'denied: market orders are disabled, use a limit order';
    }
    // A sell priced below the market fills at the market, so it is valued there
    if (order.side === 'sell') {
      notional *= Math.max(1, lastPrice / parseFloat(order.price));
    }
    if (notional > l.maxOrderNotional) {
      return `denied: order notional ${notional.toFixed(2)} exceeds the per-order limit of ${l.maxOrderNotional}`;
    }
    const open = await this.openOrders(order.uid);
    if (open >= l.maxOpenOrders) {
      return `denied: ${open} agent orders are already open; limit is ${l.maxOpenOrders}`;
    }
    return null;
  }
}
