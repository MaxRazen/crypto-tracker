import { IndicatorService } from '../../data-provider/indicator.service';
import { MarketQueryService } from './market-query.service';

const HOUR = 3_600_000;

describe('MarketQueryService.indicatorSeries', () => {
  // Closes 1..5 on closed candles, then one that is still forming
  const start = Math.floor(Date.now() / HOUR) * HOUR - 5 * HOUR;
  const market = {
    parseTimeframe: () => 3600,
    fetchOHLCV: async () =>
      [1, 2, 3, 4, 5, 999].map((c, i) => [start + i * HOUR, c, c, c, c, 1]),
  };
  const service = new MarketQueryService(
    { market } as any,
    new IndicatorService(),
  );

  it('aligns each indicator with its candle and leaves out the forming one', async () => {
    expect(
      await service.indicatorSeries('SOL-USDT', ['sma(2)', 'ma(4)'], '1h'),
    ).toEqual([
      [start, null, null],
      [start + HOUR, 1.5, null],
      [start + 2 * HOUR, 2.5, null],
      [start + 3 * HOUR, 3.5, 2.5],
      [start + 4 * HOUR, 4.5, 3.5],
    ]);
  });

  it('returns nulls when the period is longer than the history', async () => {
    const rows = await service.indicatorSeries('SOL-USDT', ['sma(50)'], '1h');
    expect(rows.map((r) => r[1])).toEqual([null, null, null, null, null]);
  });

  it.each(['price', 'macd(9)', 'sma', 'sma(1)', undefined])(
    'refuses %s',
    async (type) => {
      await expect(
        service.indicatorSeries('SOL-USDT', [type as string], '1h'),
      ).rejects.toThrow('name(period)');
    },
  );
});
