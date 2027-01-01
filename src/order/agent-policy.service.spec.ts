import { AgentPolicyService } from './agent-policy.service';
import { AgentConfig } from './agent.config';
import { Order } from './order.types';

const limits: AgentConfig = {
  enabled: true,
  pairs: ['SOL-USDT'],
  maxOrderNotional: 100,
  maxOpenOrders: 3,
  allowMarketOrders: true,
};

const order = (overrides: Partial<Order> = {}): Order => ({
  uid: 'agent-1',
  pair: 'SOL-USDT',
  price: '100',
  side: 'buy',
  type: 'limit',
  quantity: { type: 'fixed', value: '0.5' },
  source: 'agent',
  ...overrides,
});

function build(overrides: Partial<AgentConfig> = {}, stored: Order[] = []) {
  const repository = {
    // Same filtering the real repository does, on the fields the policy uses
    findByFilters: jest.fn(async (f: any) =>
      stored.filter((o) => !f.status || f.status.includes(o.status)),
    ),
  };
  return new AgentPolicyService({ ...limits, ...overrides }, repository as any);
}

const past = (o: Partial<Order>): Order =>
  order({ uid: `old-${Math.random()}`, ...o });

describe('AgentPolicyService', () => {
  it('allows an order within every limit', async () => {
    expect(await build().checkOrder(order(), 50, 100)).toBeNull();
  });

  it.each([
    ['kill switch', { enabled: false }, order(), 50, 'disabled'],
    ['pair allowlist', {}, order({ pair: 'BTC-USDT' }), 50, 'allowlist'],
    ['empty allowlist', { pairs: [] }, order(), 50, 'allowlist'],
    ['per-order notional', {}, order(), 100.01, 'per-order limit'],
    [
      'market orders off',
      { allowMarketOrders: false },
      order({ type: 'market' }),
      50,
      'market orders are disabled',
    ],
    ['missing price', {}, order(), NaN, 'no market price'],
  ] as [string, Partial<AgentConfig>, Order, number, string][])(
    'denies on %s',
    async (_name, cfg, o, notional, message) => {
      expect(await build(cfg).checkOrder(o, notional, 100)).toContain(message);
    },
  );

  it('values a sell below the market at the market price', async () => {
    const sell = (price: string) => order({ side: 'sell', price });

    // 2 SOL at 10 looks like 20, but would sell for about 200
    expect(await build().checkOrder(sell('10'), 20, 100)).toContain(
      'order notional 200.00 exceeds the per-order limit',
    );
    expect(await build().checkOrder(sell('200'), 90, 100)).toBeNull();
  });

  it('denies when too many agent orders are open, not counting the order itself', async () => {
    const open = [1, 2, 3].map((i) =>
      past({ uid: `open-${i}`, status: 'pending', notional: 1 }),
    );
    const policy = build({}, open);

    expect(await policy.checkOrder(order(), 10, 100)).toContain('already open');
    expect(
      await policy.checkOrder(order({ uid: 'open-1' }), 10, 100),
    ).toBeNull();
  });
});
