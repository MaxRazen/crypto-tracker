import { validateRule } from './rule.validator';

const valid = () => ({
  uid: 'r1',
  pair: 'SOL-USDT',
  activators: [
    { type: 'price', side: 'lte' as const, value: '90', timeframe: '1h' },
    {
      type: 'rsi(14)',
      side: 'gte' as const,
      value: 30,
      timeframe: '4h',
    } as any,
  ],
  actions: [
    {
      type: 'buy',
      context: { type: 'market', quantity: { type: 'percent', value: '50' } },
    },
    {
      type: 'sell',
      context: {
        type: 'limit',
        price: '120',
        quantity: { type: 'fixed', value: 1 },
      },
    },
    { type: 'activate', context: { ruleUid: 'r2' } },
    { type: 'notification', context: { channel: 'telegram' } },
    { type: 'run_agent', context: {} },
  ] as any,
});

describe('validateRule', () => {
  it('accepts a well-formed rule', () => {
    expect(validateRule(valid())).toEqual([]);
  });

  it.each([
    [
      'missing timeframe',
      (r) => delete r.activators[0].timeframe,
      'activators[0].timeframe',
    ],
    [
      'unsupported timeframe',
      (r) => (r.activators[0].timeframe = '12m'),
      'activators[0].timeframe',
    ],
    [
      'unknown indicator',
      (r) => (r.activators[1].type = 'macd(12)'),
      'activators[1].type',
    ],
    [
      'indicator without period',
      (r) => (r.activators[1].type = 'rsi'),
      'activators[1].type',
    ],
    [
      'non-numeric value',
      (r) => (r.activators[0].value = ''),
      'activators[0].value',
    ],
    ['bad side', (r) => (r.activators[0].side = 'lt'), 'activators[0].side'],
    ['no activators', (r) => (r.activators = []), 'at least one activator'],
    ['bad pair', (r) => (r.pair = 'SOLUSDT'), 'pair must look like'],
    [
      'limit without price',
      (r) => delete r.actions[1].context.price,
      'actions[1].context.price',
    ],
    [
      'percent over 100',
      (r) => (r.actions[0].context.quantity.value = '150'),
      'actions[0].context.quantity.value',
    ],
    [
      'zero quantity',
      (r) => (r.actions[1].context.quantity.value = 0),
      'actions[1].context.quantity.value',
    ],
    [
      'unknown action',
      (r) => (r.actions[3].type = 'withdraw'),
      'actions[3].type',
    ],
    [
      'activate without target',
      (r) => (r.actions[2].context = {}),
      'actions[2].context.ruleUid',
    ],
    ['null action', (r) => (r.actions[3] = null), 'actions[3].type'],
  ] as [string, (r: any) => void, string][])(
    'rejects %s',
    (_name, breakIt, message) => {
      const rule = valid();
      breakIt(rule);
      expect(validateRule(rule).join('\n')).toContain(message);
    },
  );
});
