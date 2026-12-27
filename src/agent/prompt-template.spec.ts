import { renderPrompt, unknownPlaceholders } from './prompt-template';

const values = {
  now: new Date('2026-01-01T07:30:00Z'),
  lastRunAt: Date.parse('2025-12-31T08:00:00Z'),
  stake: 1000,
  balances: [{ asset: 'USDT', free: 12.5 }],
};

describe('prompt template', () => {
  it.each([
    ['{{now}}', '2026-01-01T07:30:00.000Z'],
    ['{{lastRun}}', '2025-12-31T08:00:00.000Z'],
    ['{{stake}} USDT', '1000 USDT'],
    ['{{balance:USDT}} / {{ balance:usdt }}', '12.5 / 12.5'],
    ['{{balance:SOL}}', '0'],
    ['{{other}} {"a": {"b": 1}}', '{{other}} {"a": {"b": 1}}'],
  ])('renders %s', (prompt, expected) => {
    expect(renderPrompt(prompt, values)).toBe(expected);
  });

  it('says when there was no run before', () => {
    expect(renderPrompt('{{lastRun}}', { ...values, lastRunAt: null })).toBe(
      'never',
    );
  });

  it('does not show an unknown balance as zero', () => {
    expect(
      renderPrompt('{{balance:USDT}}', { ...values, balances: null }),
    ).toBe('unavailable');
  });

  it('finds placeholders it cannot fill in', () => {
    expect(
      unknownPlaceholders('{{now}} {{blance:USDT}} {{balance}} {{}}'),
    ).toEqual(['{{blance:USDT}}', '{{balance}}', '{{}}']);
  });
});
