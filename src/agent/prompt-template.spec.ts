import { renderPrompt, unknownPlaceholders } from './prompt-template';

const values = {
  now: new Date('2026-01-01T07:30:00Z'),
  lastRunAt: Date.parse('2025-12-31T08:00:00Z'),
  stake: 1000,
  balances: [{ asset: 'USDT', free: 12.5 }],
  notes: [
    {
      createdAt: Date.parse('2026-01-01T07:00:00Z'),
      actor: 'user' as const,
      note: 'sell {{now}}',
    },
    {
      createdAt: Date.parse('2026-01-01T06:00:00Z'),
      actor: 'agent' as const,
      note: 'waiting',
    },
  ],
  events: [
    {
      at: Date.parse('2026-01-01T07:00:00Z'),
      kind: 'rule_edit' as const,
      actor: 'web',
      ref: 'r1',
      data: { op: 'delete', before: { uid: 'r1' } },
    },
  ],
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

  it('lists the latest notes and events inside their tags', () => {
    expect(renderPrompt('{{activity:1}}', values)).toBe(
      '<activity>\n2026-01-01T07:00:00.000Z user: sell {{now}}\n</activity>',
    );
    expect(renderPrompt('{{activity:10}}', values).split('\n')).toHaveLength(4);
    expect(renderPrompt('{{event_log:10}}', values)).toBe(
      '<event_log>\n2026-01-01T07:00:00.000Z rule_edit by web on r1 {"op":"delete"}\n</event_log>',
    );
    expect(renderPrompt('{{activity:5}}', { ...values, notes: [] })).toBe(
      '<activity>\n(empty)\n</activity>',
    );
  });

  it('accepts 1 to 100 entries', () => {
    expect(
      unknownPlaceholders(
        '{{activity:1}} {{event_log:100}} {{activity}} {{activity:0}} {{event_log:101}}',
      ),
    ).toEqual(['{{activity}}', '{{activity:0}}', '{{event_log:101}}']);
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
