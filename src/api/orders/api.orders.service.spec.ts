import { ApiOrdersService } from './api.orders.service';

const order = (o: Record<string, unknown>) => ({
  status: 'closed',
  price: 100,
  amount: 1,
  filled: 1,
  remaining: 0,
  cost: 100,
  // What ccxt returns for Binance order history
  fee: undefined,
  fees: [],
  ...o,
});
const buy = order({ side: 'buy' });
const sell = order({ side: 'sell', price: 110, cost: 110 });

const performance = async (...orders: unknown[]) => {
  const exchange = { getOrders: async () => orders };
  const service = new ApiOrdersService(exchange as any, null, null);
  const result = await service.listExchangeOrders({
    pair: 'SOL-USDT',
    computePerformance: true,
  });
  return result.performance;
};

describe('exchange order performance', () => {
  it('takes 0.1% off each side', async () => {
    // 110 × 0.999 − 100 × 1.001
    expect(await performance(buy, sell)).toMatchObject({
      fees: 0.21,
      profit: 9.79,
      profitPercent: 9.78,
      anticipatedProfit: 9.79,
    });
  });

  it('charges the buy fee to profit only for what was sold', async () => {
    expect(await performance(buy, buy, sell)).toMatchObject({
      fees: 0.31,
      profit: 9.79,
    });
  });

  it('does not count a sell without a buy as profit', async () => {
    expect(await performance(sell)).toMatchObject({ profit: 0, fees: 0.11 });
    expect(await performance(buy, sell, sell)).toMatchObject({ profit: 9.79 });
  });

  it('counts the filled part of a cancelled order, not the rest', async () => {
    const partial = { filled: 0.4, remaining: 0.6, cost: 44 };
    expect(
      await performance(buy, { ...sell, ...partial, status: 'canceled' }),
    ).toMatchObject({
      cancelledOrders: 1,
      fees: 0.144,
      profit: 3.92,
      anticipatedProfit: 3.92,
    });
  });

  it('anticipates open orders, but not rejected ones', async () => {
    const unfilled = { filled: 0, remaining: 1, cost: 0 };
    expect(
      await performance(buy, { ...sell, ...unfilled, status: 'open' }),
    ).toMatchObject({ profit: 0, anticipatedProfit: 9.79 });
    expect(
      await performance(buy, { ...sell, ...unfilled, status: 'rejected' }),
    ).toMatchObject({ profit: 0, anticipatedProfit: 0 });
  });
});
