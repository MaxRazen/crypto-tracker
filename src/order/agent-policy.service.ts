import { Inject, Injectable } from '@nestjs/common';
import agentConfig, { AgentConfig } from './agent.config';
import { OrderRepository } from './order.repository';
import { Order } from './order.types';
import { Rule } from '../rule/rule.types';

const DAY_MS = 24 * 60 * 60 * 1000;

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

  // shortcut: notional is summed in each pair's quote currency, convert to one currency if the allowlist ever mixes quotes
  async usage(excludeUid?: string) {
    const [recent, open] = await Promise.all([
      this.orderRepository.findByFilters({
        source: 'agent',
        since: Date.now() - DAY_MS,
      }),
      this.orderRepository.findByFilters({
        source: 'agent',
        status: ['new', 'pending'],
      }),
    ]);
    const spent24h = recent
      .filter((o) => o.uid !== excludeUid && o.status !== 'failed')
      .reduce(
        (sum, o) =>
          sum +
          (o.status === 'cancelled'
            ? (o.filledQuantity ?? 0) * parseFloat(o.price) // only what filled
            : (o.notional ?? 0)),
        0,
      );
    return {
      spent24h,
      remaining24h: Math.max(0, this.limits.maxDailyNotional - spent24h),
      openOrders: open.filter((o) => o.uid !== excludeUid).length,
    };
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

  /** Why one more agent rule may not be armed, or null. `except`: uids not to count. */
  checkActiveRules(rules: Rule[], except: string[]): string | null {
    const active = rules.filter(
      (r) => r.active && r.source === 'agent' && !except.includes(r.uid),
    ).length;
    return active >= this.limits.maxActiveRules
      ? `denied: ${active} agent rules are already active; limit is ${this.limits.maxActiveRules}`
      : null;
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
    if (order.type === 'limit') {
      const deviation = Math.abs(parseFloat(order.price) / lastPrice - 1) * 100;
      if (!(deviation <= l.priceBandPct)) {
        return `denied: limit price ${order.price} is ${deviation.toFixed(1)}% away from last price ${lastPrice}; allowed band is ±${l.priceBandPct}%`;
      }
    }
    if (notional > l.maxOrderNotional) {
      return `denied: order notional ${notional.toFixed(2)} exceeds the per-order limit of ${l.maxOrderNotional}`;
    }
    const usage = await this.usage(order.uid);
    if (usage.openOrders >= l.maxOpenOrders) {
      return `denied: ${usage.openOrders} agent orders are already open; limit is ${l.maxOpenOrders}`;
    }
    if (usage.spent24h + notional > l.maxDailyNotional) {
      return `denied: 24h notional would be ${(usage.spent24h + notional).toFixed(2)} of ${l.maxDailyNotional}; ${usage.remaining24h.toFixed(2)} remaining`;
    }
    return null;
  }
}
